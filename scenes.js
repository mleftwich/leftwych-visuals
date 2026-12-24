/* scenes.js
   Two scenes (Sand holds seven patterns). Each has draw(ctx, w, h, t, dt, a) where a is the analysis state
   (level, bands[4], onset, onsetStrength, pulse, bright). Coordinates are CSS pixels.
   Geometric, sparse and dark on purpose: a projector lifts blacks, so most of the
   frame should stay empty and the lines should be thin. */
(function (root) {
  "use strict";
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

  /* Shared look: soft white on black, or dark ink on parchment when inverted. */
  const Theme = {
    invert: false, color: "white",
    bg() { return this.invert ? "#ebe3d0" : "#000"; },
    fade(ctx, w, h, a) {
      ctx.fillStyle = this.invert ? `rgba(235,227,208,${Math.min(1, a * 1.5)})` : `rgba(0,0,0,${a})`;   // a firmer fade on paper keeps stains from building up
      ctx.fillRect(0, 0, w, h);
    },
    clear(ctx, w, h) { ctx.fillStyle = this.bg(); ctx.fillRect(0, 0, w, h); },
    ink(hue, alpha, gain) {
      const a = clamp(alpha, 0, 1);
      if (this.invert) {
        const L = clamp(13 - (gain - 1) * 7, 3, 34);
        if (this.color === "drift") return `hsla(${hue},45%,${L + 8}%,${a})`;
        if (this.color === "cool") return `hsla(222,35%,${L}%,${a})`;
        return `hsla(32,22%,${L}%,${a})`;
      }
      if (this.color === "drift") return `hsla(${hue},40%,${clamp(82 + (gain - 1) * 12, 40, 97)}%,${a})`;
      const L = clamp(90 + (gain - 1) * 8, 55, 99);
      if (this.color === "cool") return `hsla(215,30%,${L}%,${a})`;
      return `hsla(42,9%,${L}%,${a})`;
    },
  };

  /* Scene 1: concentric polygons that breathe with the four bands.
     Onsets send an expanding ripple outward. Hue drifts slowly with brightness. */
  const Rings = {
    name: "Rings",
    hue: 225, rot: 0, ripples: [], size: 2, gain: 1,
    sides: [3, 4, 5, 6, 8, 12],
    bandOf: [0, 0, 1, 2, 2, 3],
    reset() { this.ripples.length = 0; },
    resize() {},
    poly(ctx, cx, cy, r, n, rot) {
      ctx.beginPath();
      for (let k = 0; k <= n; k++) {
        const ang = rot + (k * TAU) / n;
        const x = cx + Math.cos(ang) * r, y = cy + Math.sin(ang) * r;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    },
    draw(ctx, w, h, t, dt, a) {
      Theme.fade(ctx, w, h, 0.16);
      const cx = w / 2, cy = h / 2, m = Math.min(w, h);
      this.hue += (190 + a.bright * 110 - this.hue) * ease(dt, 2.5);
      this.rot += dt * (0.02 + 0.22 * a.level * a.level);

      for (let i = 0; i < this.sides.length; i++) {
        const b = a.bands[this.bandOf[i]];
        const r = m * (0.07 + 0.072 * i) * (1 + 0.5 * b);
        const dir = i % 2 ? 1 : -1;
        ctx.lineWidth = (1 + 1.2 * b) * this.size / 2;
        ctx.strokeStyle = Theme.ink(this.hue + i * 7, (0.14 + 0.66 * b) * this.gain, this.gain);
        this.poly(ctx, cx, cy, r, this.sides[i], dir * this.rot * (1 + i * 0.18));
        ctx.stroke();
      }

      if (a.onset) {
        this.ripples.push({ age: 0, s: a.onsetStrength, n: 3 + Math.floor(Math.random() * 6), rot: Math.random() * TAU });
        if (this.ripples.length > 8) this.ripples.shift();
      }
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const p = this.ripples[i];
        p.age += dt;
        if (p.age > 2.8) { this.ripples.splice(i, 1); continue; }
        const f = 1 - p.age / 2.8;
        ctx.lineWidth = 1.3 * this.size / 2;
        ctx.strokeStyle = Theme.ink(this.hue + 40, f * f * (0.3 + 0.5 * p.s) * this.gain, this.gain);
        this.poly(ctx, cx, cy, m * (0.05 + p.age * 0.32), p.n, p.rot + p.age * 0.2);
        ctx.stroke();
      }

      ctx.fillStyle = Theme.ink(this.hue, (0.35 + 0.55 * a.level) * this.gain, this.gain);
      ctx.beginPath();
      ctx.arc(cx, cy, 1.5 + m * 0.011 * a.level, 0, TAU);
      ctx.fill();
    },
  };

  /* Scene 2: Chladni-style sand. Grains are pulled toward the nodal lines of
     f(u,v) = cos(n pi u) cos(m pi v) - cos(m pi u) cos(n pi v). Brightness and mid energy
     move the mode numbers slowly, so the pattern morphs; each onset shakes the grains
     loose and they settle back into the new pattern. */
  function makeParticles(count, asp, rnd) {
    const P = { n: count, x: new Float32Array(count), y: new Float32Array(count) };
    for (let i = 0; i < count; i++) { P.x[i] = rnd() * asp; P.y[i] = rnd(); }
    return P;
  }

  function stepParticles(P, n, m, speed, jitter, dt, asp, rnd) {
    const pn = Math.PI * n, pm = Math.PI * m;
    const norm = 1 / ((Math.PI * Math.PI * (n * n + m * m)) / 2);
    for (let i = 0; i < P.n; i++) {
      let u = P.x[i], v = P.y[i];
      const sn1 = Math.sin(pn * u), cn1 = Math.cos(pn * u), sm1 = Math.sin(pm * u), cm1 = Math.cos(pm * u);
      const sn2 = Math.sin(pn * v), cn2 = Math.cos(pn * v), sm2 = Math.sin(pm * v), cm2 = Math.cos(pm * v);
      const f = cn1 * cm2 - cm1 * cn2;
      const fu = -pn * sn1 * cm2 + pm * sm1 * cn2;
      const fv = -pm * cn1 * sm2 + pn * cm1 * sn2;
      const k = speed * norm * dt * f;
      u -= clamp(k * fu, -0.03, 0.03) + (rnd() - 0.5) * 2 * jitter;
      v -= clamp(k * fv, -0.03, 0.03) + (rnd() - 0.5) * 2 * jitter;
      if (u < 0 || u > asp || v < 0 || v > 1) { u = rnd() * asp; v = rnd(); }
      P.x[i] = u; P.y[i] = v;
    }
  }

  function plateValue(n, m, u, v) {
    return Math.cos(Math.PI * n * u) * Math.cos(Math.PI * m * v) - Math.cos(Math.PI * m * u) * Math.cos(Math.PI * n * v);
  }

  /* ---- Pattern family ----
     Each pattern is a scalar field f(x, y) in height units, centred on the screen. Grains
     slide along -f * grad f / |grad f|^2, so they gather on the zero lines of the field.
     Two fields can be blended, which morphs one drawing into the next while grains flow. */
  const cosd = (x, y, a, k, ph) => Math.cos(k * (x * Math.cos(a) + y * Math.sin(a)) + ph);
  const FIELDS = [
    { name: "Plate", amp: 1, hue: 0, f(x, y, q) {
        const X = x * q.cr + y * q.sr + 0.5, Y = -x * q.sr + y * q.cr + 0.5, P = Math.PI;
        return Math.cos(P * q.nA * X) * Math.cos(P * q.nB * Y) - Math.cos(P * q.nB * X) * Math.cos(P * q.nA * Y);
    } },
    { name: "Rings and spokes", amp: 1, hue: 30, f(x, y, q) {
        const r = Math.hypot(x, y), th = Math.atan2(y, x) + q.rot;
        return Math.cos(q.k * r + q.ph) * Math.cos(q.m * th);
    } },
    { name: "Honeycomb", amp: 1.6, hue: 60, f(x, y, q) {
        const k = q.k * 1.15, a = q.rot;
        return cosd(x, y, a, k, q.ph) + cosd(x, y, a + Math.PI / 3, k, -q.ph) + cosd(x, y, a + 2 * Math.PI / 3, k, q.ph * 0.5) + q.c;
    } },
    { name: "Five-fold star", amp: 2.2, hue: 95, f(x, y, q) {
        let s = 0; for (let i = 0; i < 5; i++) s += cosd(x, y, q.rot + i * Math.PI / 5 * 2, q.k * 0.9, q.ph * (i % 2 ? -1 : 1));
        return s;
    } },
    { name: "Seven-fold star", amp: 3, hue: 130, f(x, y, q) {
        let s = 0; for (let i = 0; i < 7; i++) s += cosd(x, y, q.rot + i * Math.PI / 7, q.k * 0.8, q.ph * (i % 2 ? -1 : 1));
        return s;
    } },
    { name: "Spiral", amp: 1, hue: 165, f(x, y, q) {
        const r = Math.hypot(x, y), th = Math.atan2(y, x);
        return Math.cos(q.mS * th - q.k * 0.55 * r + q.ph + q.rot);
    } },
    { name: "Moire grid", amp: 2, hue: 200, f(x, y, q) {
        const k = q.k * 0.8, a = q.rot, b = q.rot + q.rot2;
        const x1 = x * Math.cos(a) + y * Math.sin(a), y1 = -x * Math.sin(a) + y * Math.cos(a);
        const x2 = x * Math.cos(b) + y * Math.sin(b), y2 = -x * Math.sin(b) + y * Math.cos(b);
        return Math.cos(k * x1 + q.ph) * Math.cos(k * y1) + Math.cos(k * x2) * Math.cos(k * y2 - q.ph);
    } },
    { name: "Wavy mandala", amp: 1, hue: 235, f(x, y, q) {
        const r = Math.hypot(x, y), th = Math.atan2(y, x) + q.rot;
        return Math.cos(q.k * r + (2.2 + 2.2 * q.a1) * Math.cos(q.m * th + q.ph * 0.4) + q.ph * 0.3);
    } },
    { name: "Interference", amp: 3, hue: 270, f(x, y, q) {
        const R = 0.2 + 0.12 * q.a2; let s = 0;
        for (let i = 0; i < 3; i++) {
          const an = q.rot * 1.5 + i * 2.0943951;
          s += Math.cos(q.k * 0.7 * Math.hypot(x - R * Math.cos(an), y - R * Math.sin(an)) + q.ph * (i + 1) * 0.35);
        }
        return s;
    } },
    { name: "Warped diamonds", amp: 2.4, hue: 305, f(x, y, q) {
        const X = x + q.warp * Math.sin(5 * y + q.ph * 0.7), Y = y + q.warp * Math.sin(5 * x - q.ph * 0.5);
        const xr = X * q.cr + Y * q.sr, yr = -X * q.sr + Y * q.cr, k = q.k * 0.75;
        return Math.cos(k * xr) + Math.cos(k * yr) + 1.2 * q.c;
    } },
    { name: "Log spiral", amp: 1, hue: 340, f(x, y, q) {
        const r = Math.hypot(x, y), th = Math.atan2(y, x);
        return Math.cos(q.mS * th + 0.25 * q.k * Math.log(r + 0.04) + q.ph + q.rot);
    } },
    { name: "Kaleidoscope", amp: 3.2, hue: 15, f(x, y, q) {
        const N = 2 * (2 + (q.m >> 1)), sect = 2 * Math.PI / N;
        let th = (Math.atan2(y, x) + q.rot) % sect; if (th < 0) th += sect;
        th = Math.abs(th - sect / 2);
        const r = Math.hypot(x, y), X = r * Math.cos(th), Y = r * Math.sin(th), k = q.k;
        return Math.cos(0.9 * k * X + q.ph) + Math.cos(1.3 * k * Y - q.ph * 0.7) + Math.cos(0.5 * k * (X + Y)) + 0.5 * q.c;
    } },
    { name: "Petal rings", amp: 1.8, hue: 50, f(x, y, q) {
        const r = Math.hypot(x, y), th = Math.atan2(y, x) + q.rot;
        return Math.cos(q.k * r + q.ph) + Math.cos(q.m * th) * Math.cos(q.k * 0.5 * r - q.ph * 0.5) ;
    } },
  ];

  const Sand = {
    name: "Sand",
    FIELDS, size: 2, gain: 1, density: 1,
    P: null, hue: 225,
    q: { k: 14, ph: 0, rot: 0, rot2: 0.1, m: 5, mS: 2, c: 0, nA: 3, nB: 5, cr: 1, sr: 0, a1: 0, a2: 0, warp: 0.07 },
    cur: 0, nxt: 0, mix: 0, hold: 0, nextAt: 11, sel: -1, mixDur: 3.5,
    lvFast: 0, lvSlow: 0, cursor: 0, lastM: -10, kickPh: 0, kickRot: 0,
    names() { return FIELDS.map((f) => f.name); },
    reset() { this.P = null; },
    resize() { this.P = null; },
    setDensity(d) { this.density = d; this.P = null; },
    // sel = -1 for automatic cycling, otherwise the index of the pattern to hold
    setMode(sel) {
      this.sel = sel;
      if (sel >= 0 && sel !== this.cur && !(this.mix > 0 && sel === this.nxt)) { this.nxt = sel; this.mix = 1e-4; }
    },
    next() {
      let n = (this.mix > 0 ? this.nxt : this.cur) + 1;
      n %= FIELDS.length;
      this.nxt = n; this.mix = 1e-4;
      if (this.sel >= 0) this.sel = n;
    },
    startChange() {
      let n; do { n = Math.floor(Math.random() * FIELDS.length); } while (n === this.cur);
      this.nxt = n; this.mix = 1e-4;
    },
    draw(ctx, w, h, t, dt, a) {
      const asp = w / h, q = this.q;
      if (!this.P) {
        const count = clamp(Math.round((w * h) / 380 * this.density), 700, 12000);
        this.P = makeParticles(count, asp, Math.random);
        this.P.side = new Float32Array(count); this.P.dir = new Float32Array(count);
        for (let i = 0; i < count; i++) { this.P.side[i] = Math.random() < 0.5 ? -1 : 1; this.P.dir[i] = Math.random() < 0.5 ? -1 : 1; }
        Theme.clear(ctx, w, h);
      }

      // How hard they are playing, fast against slow. A real change in intensity (a section
      // building or dropping away) brings the next pattern forward; otherwise a timer does.
      this.lvFast += (a.level - this.lvFast) * ease(dt, 0.7);
      this.lvSlow += (a.level - this.lvSlow) * ease(dt, 7);
      this.hold += dt;
      if (this.mix > 0) {
        this.mix += dt / this.mixDur;
        if (this.mix >= 1) { this.cur = this.nxt; this.mix = 0; this.hold = 0; this.nextAt = 9 + Math.random() * 8; }
      } else if (this.sel < 0 && (this.hold > this.nextAt ||
                 (this.hold > 5 && Math.abs(this.lvFast - this.lvSlow) > 0.2) ||
                 (this.hold > 6 && a.onset && a.onsetStrength > 0.85 && Math.random() < 0.25))) {
        this.startChange();
        this.lvSlow = this.lvFast;                       // the change has been answered
      }

      // parameters follow the sound
      const kT = 2 * Math.PI * (1.6 + 2.2 * a.bright + 0.8 * a.bands[1]);
      q.k += (kT - q.k) * ease(dt, 1.2);
      q.nA += ((2.2 + a.bright * 5 + a.bands[1]) - q.nA) * ease(dt, 1.5);
      q.nB += ((q.nA + 1.3 + a.bands[2] * 2.5) - q.nB) * ease(dt, 1.5);
      q.ph += dt * (0.22 + 0.25 * a.level);
      q.rot += dt * (0.020 + 0.05 * a.level);
      q.a1 = clamp(Math.sin(t * 0.17) * 0.6 + Math.sin(t * 0.071 + 1) * 0.15 + a.bands[2] * 0.9, -1, 1.5);
      q.a2 = Math.sin(t * 0.23 + 2) * 0.7 + Math.sin(t * 0.097) * 0.15 + a.bands[1] * 0.6;
      q.warp += ((0.04 + 0.10 * a.bands[2] + 0.04 * a.bands[3]) - q.warp) * ease(dt, 0.5);
      q.rot2 = 0.06 + 0.14 * a.bands[2] + 0.05 * Math.sin(t * 0.11);
      q.c = 0.45 * Math.sin(t * 0.13) + 0.35 * (a.bands[0] - 0.3);
      { const dp = Math.min(this.kickPh, 0.35 * dt); this.kickPh -= dp; q.ph += dp;
        const dr = clamp(this.kickRot, -0.25 * dt, 0.25 * dt); this.kickRot -= dr; q.rot += dr; }
      if (a.onset) {
        this.kickPh = Math.min(this.kickPh + 0.12 * a.onsetStrength, 0.6);
        this.kickRot = clamp(this.kickRot + (Math.random() - 0.3) * 0.10 * a.onsetStrength, -0.4, 0.4);
        if (a.onsetStrength > 0.5 && t - this.lastM > 7) {
          this.lastM = t;
          q.m = 2 + Math.floor(Math.random() * 9);
          q.mS = 1 + Math.floor(Math.random() * 5);
        }
      }
      q.cr = Math.cos(q.rot); q.sr = Math.sin(q.rot);

      const A = FIELDS[this.cur], B = FIELDS[this.nxt];
      const s = this.mix > 0 ? this.mix * this.mix * (3 - 2 * this.mix) : 0;
      const wa = (1 - s) / A.amp, wb = s / B.amp;
      const F = s > 0
        ? (x, y) => wa * A.f(x, y, q) + wb * B.f(x, y, q)
        : (x, y) => A.f(x, y, q) / A.amp;

      // Grains do not sit on the line itself: each settles a distance w to one side of it, and
      // w breathes with the music, so every line opens into a ribbon on a note and closes again.
      // They also stream along the line. Only up to 5200 grains are moved per frame (the rest
      // take the next frame) so a high density does not cost more per frame.
      const P = this.P, n = P.n, nUp = Math.min(n, 5200), sc = n / nUp;
      const wid = 0.0015 + 0.011 * a.level + 0.028 * a.pulse;
      const flow = (0.008 + 0.07 * a.level + 0.05 * a.pulse) * dt * sc;
      const relax = clamp(dt * (14 + 8 * a.level) * sc, 0, 0.7);
      const g0 = 0.02 * q.k * q.k;
      const jitter = 0.0010 + 0.0010 * a.pulse + 0.0006 * a.level;
      const e = 0.0015, cx = asp / 2, maxStep = 0.025;
      for (let j = 0; j < nUp; j++) {
        const i = (this.cursor + j) % n;
        let u = P.x[i], v = P.y[i];
        const x = u - cx, y = v - 0.5;
        const f0 = F(x, y), gx = (F(x + e, y) - f0) / e, gy = (F(x, y + e) - f0) / e;
        const g2 = gx * gx + gy * gy, gl = Math.sqrt(g2) + 1e-6;
        const k = relax * (f0 - P.side[i] * wid * gl) / (g2 + g0);
        const fl = flow * P.dir[i] / gl;
        u += -clamp(k * gx, -maxStep, maxStep) - gy * fl + (Math.random() - 0.5) * 2 * jitter;
        v += -clamp(k * gy, -maxStep, maxStep) + gx * fl + (Math.random() - 0.5) * 2 * jitter;
        if (u < 0 || u > asp || v < 0 || v > 1) { u = Math.random() * asp; v = Math.random(); }
        P.x[i] = u; P.y[i] = v;
      }
      this.cursor = (this.cursor + nUp) % n;

      this.hue += (190 + a.bright * 110 + (A.hue * (1 - s) + B.hue * s) * 0.5 - this.hue) * ease(dt, 2.5);
      Theme.fade(ctx, w, h, 0.2);
      const g = this.gain, sz = this.size;
      ctx.fillStyle = Theme.ink(this.hue, (0.35 + 0.4 * a.level + 0.3 * a.pulse) * g, g);
      ctx.beginPath();
      for (let i = 0; i < n; i++) ctx.rect(P.x[i] * h - sz / 2, P.y[i] * h - sz / 2, sz, sz);
      ctx.fill();
    },
  };

  const api = { Rings, Sand, Theme, stepParticles, makeParticles, plateValue };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.VizScenes = api;
})(typeof self !== "undefined" ? self : this);
