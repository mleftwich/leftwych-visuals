// Feeds synthetic signals through an emulation of AnalyserNode into analysis.js and checks behaviour.
// Emulation: Blackman window (alpha 0.16), FFT of 2048, magnitude / N, dB. Hop 768 samples (16 ms).
const { Analyzer } = require("./analysis.js");

const SR = 48000, N = 2048, HOP = 768, DT = HOP / SR;

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = rng(7);
const gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R());
const dbToAmp = (d) => Math.pow(10, d / 20);

const win = new Float64Array(N);
for (let i = 0; i < N; i++) win[i] = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N);

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

// run(signal fn (t)->sample, seconds) => array of per-frame outputs
function run(sig, seconds, gateDb = -75) {
  const total = Math.floor(seconds * SR);
  const x = new Float32Array(total);
  for (let i = 0; i < total; i++) x[i] = sig(i / SR);
  const an = new Analyzer(SR, N);
  an.gateDb = gateDb;
  const re = new Float64Array(N), im = new Float64Array(N), db = new Float32Array(N / 2), td = new Float32Array(N);
  const frames = [];
  for (let end = N; end <= total; end += HOP) {
    for (let i = 0; i < N; i++) { const v = x[end - N + i]; td[i] = v; re[i] = v * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < N / 2; k++) db[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / N + 1e-12);
    const o = an.update(db, td, DT);
    frames.push({ t: end / SR, spec: Float32Array.from(o.spec), peaks: Float32Array.from(o.peaks), wave: Float32Array.from(o.wave) });
  }
  return frames;
}

let fails = 0;
const check = (n, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + n + "  " + d); if (!ok) fails++; };
const mean = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const argmax = (a) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0);
const expectBar = (f) => Math.round(32 * Math.log(f / 60) / Math.log(14000 / 60));

// 1. a pure tone lights its own bar and not the far end
for (const f of [220, 1000, 5000]) {
  const fr = run((t) => 0.2 * Math.sin(2 * Math.PI * f * t), 3);
  const last = fr[fr.length - 1], pk = argmax(last.spec), want = expectBar(f);
  const farIdx = pk < 16 ? 31 : 0;
  check(`1 ${f} Hz tone peaks near bar ${want}`, Math.abs(pk - want) <= 2 && last.spec[pk] > 0.8 && last.spec[farIdx] < 0.1, `peak bar ${pk} (${last.spec[pk].toFixed(2)}), far end ${last.spec[farIdx].toFixed(2)}`);
}
// 2. silence below the gate is flat
{
  const fr = run((t) => gauss() * dbToAmp(-90), 4);
  const m = Math.max(...fr[fr.length - 1].spec);
  check("2 silence: every bar is zero", m < 0.01, `max bar ${m.toFixed(3)}`);
}
// 3. peaks hang, then fall; bars fall away after the sound stops
{
  const fr = run((t) => (t < 1 ? 0.2 * Math.sin(2 * Math.PI * 1000 * t) : 0), 3);
  const b = argmax(fr[Math.floor(fr.length / 4)].spec), at = (s) => fr.reduce((p, f) => (Math.abs(f.t - s) < Math.abs(p.t - s) ? f : p));
  const f1 = at(1.2), f2 = at(1.4), f3 = at(2.8);
  check("3a bar drops quickly after the sound stops", f1.spec[b] < 0.5 * 1 && f3.spec[b] < 0.02, `bar ${f1.spec[b].toFixed(2)} at 1.2 s, ${f3.spec[b].toFixed(2)} at 2.8 s`);
  check("3b peak cap hangs above the bar, then falls", f1.peaks[b] > f1.spec[b] + 0.2 && f3.peaks[b] < f2.peaks[b], `cap ${f1.peaks[b].toFixed(2)} (bar ${f1.spec[b].toFixed(2)}) at 1.2 s, ${f2.peaks[b].toFixed(2)} at 1.4 s, ${f3.peaks[b].toFixed(2)} at 2.8 s`);
}
// 4. the scope holds a steady tone still and fills the screen regardless of level
{
  for (const amp of [0.01, 0.3]) {
    const fr = run((t) => amp * Math.sin(2 * Math.PI * 440 * t), 3);
    const a = fr[fr.length - 5].wave, b = fr[fr.length - 1].wave;
    const pk = Math.max(...a.map(Math.abs));
    let diff = 0; for (let i = 0; i < 256; i++) diff += Math.abs(a[i] - b[i]); diff /= 256;
    check(`4 scope at amplitude ${amp}: fills the screen and holds still`, pk > 0.7 && pk <= 1 && diff < 0.12, `peak ${pk.toFixed(2)}, frame-to-frame difference ${diff.toFixed(3)}`);
  }
  const fr = run((t) => gauss() * dbToAmp(-90), 3);
  const pk = Math.max(...fr[fr.length - 1].wave.map(Math.abs));
  check("4c scope is flat in silence", pk < 0.05, `peak ${pk.toFixed(3)}`);
}
process.exit(fails ? 1 : 0);
