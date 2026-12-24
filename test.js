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
    frames.push({ t: end / SR, level: o.level, bands: o.bands.slice(), onset: o.onset, bright: o.bright, gate: o.gate, rmsDb: o.rmsDb, flux: o.flux });
  }
  return frames;
}
const mean = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const between = (fr, t0, t1) => fr.filter((f) => f.t >= t0 && f.t < t1);

let fails = 0;
function check(name, ok, detail) { console.log((ok ? "PASS " : "FAIL ") + name + "  " + detail); if (!ok) fails++; }

const noise = (db) => () => gauss() * dbToAmp(db);

// A. Silence and room noise must not become visuals
{
  const n1 = noise(-88);
  const fr = run((t) => n1(), 12);
  check("A1 silence below gate: level ~0, no onsets", mean(between(fr, 3, 12).map((f) => f.level)) < 0.02 && !fr.some((f) => f.onset),
    `mean level ${mean(between(fr, 3, 12).map((f) => f.level)).toFixed(3)}, onsets ${fr.filter((f) => f.onset).length}`);
  // Steady noise above the gate is indistinguishable from a steady drone, by design (see F),
  // so the app has a Calibrate button that sets the gate just above the room. Test that route.
  const n2 = noise(-68);
  const fr2 = run((t) => n2(), 20, -62);
  const lv = mean(between(fr2, 3, 20).map((f) => f.level));
  check("A2 room noise with gate calibrated 6 dB above it: no visuals, no onsets", lv < 0.02 && !fr2.some((f) => f.onset),
    `mean level ${lv.toFixed(3)}, onsets ${fr2.filter((f) => f.onset).length}`);
  const n3 = noise(-68);
  const fr3 = run((t) => n3(), 20, -75);
  console.log(`      A3 (info) same noise with the gate left at -75: mean level ${mean(between(fr3, 6, 20).map((f) => f.level)).toFixed(2)}, onsets ${fr3.filter((f) => f.onset).length}`);
}

// B. Level adaptation: the same playing at very different volumes gives comparable motion
{
  const nz = noise(-85);
  const pad = (amp) => (t) => amp * (0.6 * Math.sin(2 * Math.PI * 220 * t) + 0.3 * Math.sin(2 * Math.PI * 330 * t) + 0.2 * Math.sin(2 * Math.PI * 440 * t)) * (1 + 0.25 * Math.sin(2 * Math.PI * 0.3 * t)) + nz();
  const sig = (t) => pad(t < 12 ? dbToAmp(-45) : t < 24 ? dbToAmp(-22) : dbToAmp(-45))(t);
  const fr = run(sig, 40);
  const l1 = mean(between(fr, 8, 12).map((f) => f.level));
  const l2 = mean(between(fr, 20, 24).map((f) => f.level));
  console.log(`      B levels: quiet ${l1.toFixed(2)}, loud ${l2.toFixed(2)}, back to quiet at 26-30s ${mean(between(fr, 26, 30).map((f) => f.level)).toFixed(2)}, at 36-40s ${mean(between(fr, 36, 40).map((f) => f.level)).toFixed(2)}`);
  check("B1 quiet and loud passages both read as clearly present", l1 > 0.4 && l2 > 0.4, `quiet ${l1.toFixed(2)}, loud ${l2.toFixed(2)}`);
  check("B2 volume swells alone cause no onsets", between(fr, 10, 40).filter((f) => f.onset).length <= 2, `onsets ${between(fr, 10, 40).filter((f) => f.onset).length}`);
}

// C. Plucks: decaying tones every ~0.6 s over a quiet room
{
  const nz = noise(-80);
  const times = []; let tt = 2.0; while (tt < 16) { times.push(tt); tt += 0.55 + R() * 0.2; }
  const notes = [196, 247, 294, 330, 220];
  const sig = (t) => {
    let s = nz();
    for (let i = 0; i < times.length; i++) {
      const d = t - times[i];
      if (d >= 0 && d < 2.5) { const f = notes[i % notes.length]; s += dbToAmp(-28) * Math.exp(-d / 0.5) * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * 2 * f * t) + 0.2 * Math.sin(2 * Math.PI * 3 * f * t)); }
    }
    return s;
  };
  const fr = run(sig, 18);
  const on = fr.filter((f) => f.onset).map((f) => f.t);
  let hit = 0; for (const T of times) if (on.some((o) => o >= T - 0.02 && o <= T + 0.15)) hit++;
  const minGap = on.length > 1 ? Math.min(...on.slice(1).map((v, i) => v - on[i])) : 9;
  console.log(`      C: ${times.length} plucks, ${on.length} onsets, ${hit} matched, min gap ${minGap.toFixed(2)}s`);
  check("C1 at least 90% of plucks detected", hit >= Math.ceil(times.length * 0.9), `${hit}/${times.length}`);
  check("C2 no more than 2 spurious onsets", on.length - hit <= 2, `${on.length - hit} extra`);
}

// D. Slow pad swell: not an onset
{
  const nz = noise(-80);
  const sig = (t) => dbToAmp(-55 + Math.min(t, 12) * 2.5) * (Math.sin(2 * Math.PI * 196 * t) + 0.6 * Math.sin(2 * Math.PI * 294 * t) + 0.4 * Math.sin(2 * Math.PI * 392 * t)) + nz();
  const fr = run(sig, 16);
  const c = fr.filter((f) => f.onset).length;
  check("D slow 30 dB swell gives at most 1 onset", c <= 1, `onsets ${c}`);
}

// E. Brightness follows the spectrum slowly
{
  const nz = noise(-80);
  const lowF = run((t) => dbToAmp(-30) * Math.sin(2 * Math.PI * 200 * t) + nz(), 15);
  const hiF = run((t) => dbToAmp(-30) * Math.sin(2 * Math.PI * 2500 * t) + nz(), 15);
  const bl = lowF[lowF.length - 1].bright, bh = hiF[hiF.length - 1].bright;
  check("E dark tone reads dark, bright tone reads bright", bl < 0.3 && bh > 0.7, `200 Hz ${bl.toFixed(2)}, 2500 Hz ${bh.toFixed(2)}`);
}

// F. A long steady drone must not fade to black
{
  const nz = noise(-85);
  const fr = run((t) => dbToAmp(-35) * (Math.sin(2 * Math.PI * 110 * t) + 0.5 * Math.sin(2 * Math.PI * 165 * t)) + nz(), 90);
  const early = mean(between(fr, 8, 12).map((f) => f.level)), late = mean(between(fr, 80, 90).map((f) => f.level));
  check("F steady drone still reads present after 90 s", late > 0.5, `early ${early.toFixed(2)}, late ${late.toFixed(2)}`);
}

console.log(fails ? `\n${fails} check(s) failed` : "\nall checks passed");
process.exit(fails ? 1 : 0);
