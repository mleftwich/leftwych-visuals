/* analysis.js
   Turns FFT frames (as given by a Web Audio AnalyserNode) into slow, self-scaling
   features a visualiser can use. No DOM, so it runs in the browser and in node tests.

   Output per update():
     level          0..1  overall loudness, self-scaled
     bands[0..3]    0..1  low, low-mid, mid, high energy, self-scaled and smoothed
     onset          bool  true on the frame a new note or pluck is detected
     onsetStrength  0..1
     pulse          0..1  jumps on an onset, then decays (about 0.35 s)
     bright         0..1  slow spectral brightness (dark to bright), changes over seconds
     gate           0..1  0 when the room is effectively silent
     rmsDb          raw level in dBFS, for the meter
     spec[0..31]    0..1  log-spaced spectrum bars (60 Hz to 14 kHz), fast attack, slow fall
     peaks[0..31]   0..1  peak-hold caps that hang then fall, for classic analyser displays
     wave[0..255]   -1..1 triggered, auto-gained waveform for an oscilloscope
*/
(function (root) {
  "use strict";

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smoothstep = (x) => x * x * (3 - 2 * x);
  const coef = (dt, tau) => 1 - Math.exp(-dt / tau);

  /* Keeps a rolling floor and peak (in dB) so any input level maps to 0..1.
     The floor snaps down quickly and creeps up slowly, but never above peak - minSpan,
     so a long steady drone reads as present instead of fading to black. */
  class Normaliser {
    constructor(o = {}) {
      this.minSpan = o.minSpan ?? 15;     // dB. Stops tiny wobbles being stretched to full scale.
      this.floorRise = o.floorRise ?? 60; // seconds for the floor to creep upward
      this.peakFall = o.peakFall ?? 1.5;  // dB per second the peak relaxes downward
      this.floor = null;
      this.peak = null;
    }
    update(db, dt) {
      if (this.floor === null) { this.floor = db; this.peak = db + this.minSpan; }
      if (db > this.peak) this.peak += (db - this.peak) * coef(dt, 0.05);
      else this.peak -= this.peakFall * dt;
      if (db < this.floor) this.floor += (db - this.floor) * coef(dt, 0.4);
      else this.floor += (db - this.floor) * coef(dt, this.floorRise);
      if (this.floor > this.peak - this.minSpan) this.floor = this.peak - this.minSpan;
      return clamp((db - this.floor) / (this.peak - this.floor), 0, 1);
    }
  }

  /* 32 log-spaced bars with peak-hold caps, as on a classic analyser. Self-scaling like the
     rest: the loudest bar sets the top, with a fixed 50 dB span below it. */
  class SpectrumBars {
    constructor(sampleRate, fftSize, n = 32) {
      this.n = n;
      const hz = sampleRate / fftSize, nb = fftSize / 2;
      const bin = (f) => clamp(Math.round(f / hz), 1, nb - 1);
      this.bins = [];
      for (let i = 0; i < n; i++) {
        const a = bin(60 * Math.pow(14000 / 60, i / n));
        this.bins.push([a, Math.max(a + 1, bin(60 * Math.pow(14000 / 60, (i + 1) / n)))]);
      }
      this.bars = new Float32Array(n);
      this.peaks = new Float32Array(n);
      this.hold = new Float32Array(n);
      this.ref = -60;
      this.span = 50;
    }
    update(freqDb, gate, dt) {
      const n = this.n, db = this._db || (this._db = new Float32Array(n));
      let top = -200;
      for (let i = 0; i < n; i++) {
        const [a, z] = this.bins[i];
        let p = 0;
        for (let k = a; k < z; k++) p += Math.pow(10, Math.max(freqDb[k], -140) / 10);
        db[i] = 10 * Math.log10(p / (z - a) + 1e-14);
        if (db[i] > top) top = db[i];
      }
      if (top > this.ref) this.ref = top; else this.ref = Math.max(top, this.ref - 2 * dt, -100);
      const up = coef(dt, 0.03), down = coef(dt, 0.2);
      for (let i = 0; i < n; i++) {
        const x = Math.pow(clamp((db[i] - (this.ref - this.span)) / this.span, 0, 1), 1.25) * gate;
        this.bars[i] += (x - this.bars[i]) * (x > this.bars[i] ? up : down);
        if (this.bars[i] >= this.peaks[i]) { this.peaks[i] = this.bars[i]; this.hold[i] = 0.5; }
        else if ((this.hold[i] -= dt) <= 0) this.peaks[i] = Math.max(this.bars[i], this.peaks[i] - 0.7 * dt);
      }
    }
  }

  /* 256-point waveform, started at a rising zero crossing so a steady tone holds still on
     screen, then auto-gained (capped, and scaled by the gate so room noise stays flat). */
  class Scope {
    constructor() { this.out = new Float32Array(256); this.amp = 0.05; }
    update(td, gate, dt) {
      const n = td.length, span = Math.min(1024, n >> 1);
      let start = 0;
      for (let i = 1; i < n - span; i++) { if (td[i - 1] < 0 && td[i] >= 0) { start = i; break; } }
      let pk = 0;
      for (let i = 0; i < n; i++) { const v = Math.abs(td[i]); if (v > pk) pk = v; }
      if (pk > this.amp) this.amp = pk; else this.amp = Math.max(pk, this.amp * Math.exp(-dt * 0.7), 0.003);
      const g = Math.min(0.9 / this.amp, 100) * gate, step = span / 256;
      for (let i = 0; i < 256; i++) {
        let s = 0; const a = start + Math.floor(i * step), m = Math.max(1, Math.floor(step));
        for (let k = 0; k < m; k++) s += td[a + k];
        this.out[i] = clamp((s / m) * g, -1, 1);
      }
    }
  }

  class Analyzer {
    constructor(sampleRate = 48000, fftSize = 2048) {
      this.sr = sampleRate;
      this.n = fftSize;
      this.nb = fftSize / 2;
      this.hz = sampleRate / fftSize;
      this.gateDb = -75;                   // below this the input counts as silence
      const bin = (f) => clamp(Math.round(f / this.hz), 1, this.nb - 1);

      const E = [40, 150, 500, 2000, 8000];
      this.bandBins = [0, 1, 2, 3].map((i) => {
        const a = bin(E[i]);
        return [a, Math.max(a + 1, bin(E[i + 1]))];
      });
      this.bandNorm = [0, 1, 2, 3].map(() => new Normaliser());
      this.levelNorm = new Normaliser();

      // log-spaced bands used only for onset detection (averaging tames noise)
      const K = 24, lo = 80, hi = 9000;
      this.fluxBins = [];
      for (let k = 0; k < K; k++) {
        const a = bin(lo * Math.pow(hi / lo, k / K));
        const b = Math.max(a + 1, bin(lo * Math.pow(hi / lo, (k + 1) / K)));
        this.fluxBins.push([a, b]);
      }
      this.prevFluxDb = new Float32Array(K).fill(-100);
      this.fluxMean = 20; this.fluxVar = 100;
      this.flux1 = 0; this.flux2 = 0; this.thr1 = 1e9;
      this.sinceOnset = 9;

      this.cBins = [bin(80), bin(8000)];
      this.bright = 0.4;
      this.specBars = new SpectrumBars(sampleRate, fftSize, 32);
      this.scope = new Scope();

      this.out = {
        level: 0, bands: [0, 0, 0, 0], onset: false, onsetStrength: 0,
        pulse: 0, bright: 0.4, gate: 0, rmsDb: -120, flux: 0,
        spec: this.specBars.bars, peaks: this.specBars.peaks, wave: this.scope.out,
      };
    }

    update(freqDb, timeData, dt) {
      dt = clamp(dt, 0.001, 0.25);
      const o = this.out;

      // overall level
      let s = 0;
      for (let i = 0; i < timeData.length; i++) s += timeData[i] * timeData[i];
      const rmsDb = 20 * Math.log10(Math.sqrt(s / timeData.length) + 1e-9);
      const gate = smoothstep(clamp((rmsDb - this.gateDb) / 10, 0, 1));

      // four bands, mean power in dB
      const smoothUp = coef(dt, 0.05), smoothDown = coef(dt, 0.4);
      for (let b = 0; b < 4; b++) {
        const [a, z] = this.bandBins[b];
        let p = 0;
        for (let i = a; i < z; i++) p += Math.pow(10, Math.max(freqDb[i], -140) / 10);
        const bandDb = 10 * Math.log10(p / (z - a) + 1e-14);
        const x = this.bandNorm[b].update(bandDb, dt) * gate;
        o.bands[b] += (x - o.bands[b]) * (x > o.bands[b] ? smoothUp : smoothDown);
      }
      const lv = this.levelNorm.update(rmsDb, dt) * gate;
      o.level += (lv - o.level) * (lv > o.level ? smoothUp : smoothDown);

      // spectral flux over log bands. Bands more than 40 dB below the loudest one are
      // ignored, otherwise inaudible room noise in the top bands would trigger onsets.
      const K = this.fluxBins.length;
      const cur = this.curFluxDb || (this.curFluxDb = new Float32Array(K));
      let top = -200;
      for (let k = 0; k < K; k++) {
        const [a, z] = this.fluxBins[k];
        let p = 0;
        for (let i = a; i < z; i++) p += Math.pow(10, Math.max(freqDb[i], -140) / 10);
        cur[k] = 10 * Math.log10(p / (z - a) + 1e-14);
        if (cur[k] > top) top = cur[k];
      }
      if (this.refDb === undefined || top > this.refDb) this.refDb = top;
      else this.refDb = Math.max(top, this.refDb - 3 * dt);
      const floorDb = this.refDb - 40;
      let flux = 0;
      for (let k = 0; k < K; k++) {
        const d = Math.max(cur[k], floorDb) - Math.max(this.prevFluxDb[k], floorDb);
        if (d > 0) flux += d;
        this.prevFluxDb[k] = cur[k];
      }

      // adaptive threshold from recent flux statistics
      const std = Math.sqrt(this.fluxVar);
      const thr = Math.max(this.fluxMean + 2.5 * std, 30);
      const f = Math.min(flux, this.fluxMean + 3 * std + 5); // keep onsets from inflating the stats
      this.fluxMean += (f - this.fluxMean) * coef(dt, 1.0);
      this.fluxVar += ((f - this.fluxMean) * (f - this.fluxMean) - this.fluxVar) * coef(dt, 1.0);

      // peak-pick one frame late: previous frame is a local maximum above its threshold
      this.sinceOnset += dt;
      o.onset = false;
      o.onsetStrength = 0;
      if (this.flux1 > this.thr1 && this.flux1 >= this.flux2 && this.flux1 > flux &&
          this.sinceOnset > 0.14 && gate > 0.2) {
        o.onset = true;
        o.onsetStrength = clamp((this.flux1 - this.thr1) / Math.max(this.thr1, 1), 0.15, 1);
        this.sinceOnset = 0;
      }
      this.flux2 = this.flux1; this.flux1 = flux; this.thr1 = thr;

      o.pulse *= Math.exp(-dt / 0.35);
      if (o.onset) o.pulse = Math.max(o.pulse, 0.5 + 0.5 * o.onsetStrength);
      o.flux = flux;

      // slow brightness from the spectral centroid, only while there is signal
      let num = 0, den = 0;
      for (let i = this.cBins[0]; i <= this.cBins[1]; i++) {
        const p = Math.pow(10, Math.max(freqDb[i], -140) / 10);
        num += i * this.hz * p; den += p;
      }
      if (den > 0 && gate > 0.3) {
        const c = num / den;
        const inst = clamp(Math.log2(c / 150) / Math.log2(3000 / 150), 0, 1);
        this.bright += (inst - this.bright) * coef(dt, 3.0) * gate;
      }
      o.bright = this.bright;
      o.gate = gate;
      o.rmsDb = rmsDb;
      this.specBars.update(freqDb, gate, dt);
      this.scope.update(timeData, gate, dt);
      return o;
    }
  }

  const api = { Analyzer, Normaliser, SpectrumBars, Scope };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.VizAnalysis = api;
})(typeof self !== "undefined" ? self : this);
