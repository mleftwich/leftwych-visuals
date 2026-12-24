/* retro.js
   Three more scenes for the TV, each drawn at a low resolution (256x192) and scaled up with
   hard pixels:
     Game   a one-colour line-art runner. It runs faster the louder you play and stops when you stop.
     Vis    a set of classic music-player visualisers: bars, scope, radial, plasma, tunnel.
     Cozy   fine line art: an Edison desk lamp whose filament flickers and lights the drawing.
   Each has draw(ctx, w, h, t, dt, a) with `a` as produced by analysis.js. */
(function (root) {
  "use strict";
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
  const TAU = Math.PI * 2;
  const GW = 256, GH = 192;

  function mkCanvas(w, h, readback) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", readback ? { willReadFrequently: true } : undefined);
    return { c, g };
  }
  function blit(ctx, src, w, h) { ctx.imageSmoothingEnabled = false; ctx.drawImage(src, 0, 0, w, h); }

  /* ---------- 3x5 pixel font ---------- */
  const FONT = {
    "0": "111101101101111", "1": "010110010010111", "2": "111001111100111", "3": "111001111001111",
    "4": "101101111001001", "5": "111100111001111", "6": "111100111101111", "7": "111001010010010",
    "8": "111101111101111", "9": "111101111001111",
    A: "010101111101101", B: "110101110101110", C: "011100100100011", D: "110101101101110",
    E: "111100110100111", F: "111100110100100", G: "011100101101011", H: "101101111101101",
    I: "111010010010111", J: "001001001101010", K: "101101110101101", L: "100100100100111",
    M: "101111111101101", N: "110101101101101", O: "010101101101010", P: "110101110100100",
    Q: "010101101111011", R: "110101110101101", S: "011100010001110", T: "111010010010010",
    U: "101101101101111", V: "101101101101010", W: "101101111111101", X: "101101010101101",
    Y: "101101010010010", Z: "111001010100111",
    " ": "000000000000000", "-": "000000111000000", ".": "000000000000010", ":": "000010000010000",
    "!": "010010010000010", "?": "110001010000010", "*": "101010111010101", "/": "001001010100100",
    "+": "000010111010000",
  };
  function text(ctx, str, x, y, color, s = 1, shadow) {
    str = String(str).toUpperCase();
    if (shadow) text(ctx, str, x + s, y + s, shadow, s);
    ctx.fillStyle = color;
    for (let i = 0; i < str.length; i++) {
      const gl = FONT[str[i]];
      if (gl) for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (gl[r * 3 + c] === "1") ctx.fillRect(x + c * s, y + r * s, s, s);
      x += 4 * s;
    }
  }
  const textWidth = (str, s = 1) => String(str).length * 4 * s - s;
  const pad = (n, w) => String(Math.floor(n)).padStart(w, "0");

  function sprite(ctx, rows, pal, x, y) {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch !== ".") { ctx.fillStyle = pal[ch]; ctx.fillRect(x + c, y + r, 1, 1); }
      }
    }
  }

  /* =====================================================================
     GAME: fine line art, one colour. An abstract runner crosses a hollow-line landscape.
     The louder you play, the faster the world scrolls AND the faster the runner's legs
     turn (stride, lean and streaks grow with it). Notes make it jump; it also clears
     obstacles by itself. Drawn at full output resolution in a 256x192 unit space.
     ===================================================================== */
  const GROUND = 150, HX = 64;
  const Game = {
    name: "Game",
    init() { this.reset(); },
    reset() {
      this.dist = 0; this.speed = 0; this.ph = 0; this.idle = 9; this.t = 0;
      this.hero = { h: 0, vy: 0, air: false, last: -9 };
      this.ents = []; this.sparks = []; this.dust = []; this.gap = 40;
      this.streaks = Array.from({ length: 16 }, () => ({ x: Math.random() * 256, y: 30 + Math.random() * 115, l: 10 + Math.random() * 30 }));
    },
    resize() {},
    jump(v) { const h = this.hero; h.vy = v; h.air = true; h.last = this.t; },
    spawn(a) {
      const x = 272, r = Math.random();
      if (r < 0.55) {
        const k = ["tri", "sq", "ring", "tower"][Math.floor(Math.random() * 4)];
        this.ents.push({ k, x, ph: Math.random() * 6 });
      } else {
        const n = 4 + Math.floor(Math.random() * 3), base = 22 + Math.random() * 10;
        for (let i = 0; i < n; i++) this.ents.push({ k: "gem", x: x + i * 13, y: GROUND - base - 16 * Math.sin(Math.PI * i / (n - 1)), ph: i });
      }
      this.gap = 60 + Math.random() * 110 - 40 * a.bands[3];
    },
    draw(ctx, w, h, t, dt, a) {
      if (!this.hero) this.init();
      dt = Math.min(dt, 0.05); this.t += dt; const T = this.t, s = w / 256, hero = this.hero;
      const active = a.gate > 0.15 && a.level > 0.03;
      this.idle = active ? 0 : this.idle + dt;
      this.speed += ((active ? 24 + 230 * Math.pow(a.level, 0.75) : 0) - this.speed) * ease(dt, 0.3);
      const sn = clamp(this.speed / 250, 0, 1), sp = this.speed * dt;
      this.dist += sp;
      this.ph += dt * (this.speed > 6 ? 1.1 + 5.6 * sn : 0) * TAU;     // legs turn faster as it gets louder

      if (active && a.onset && !hero.air && T - hero.last > 0.2) this.jump(125 + 70 * a.onsetStrength);
      if (!hero.air && T - hero.last > 0.25 && this.speed > 10) {
        const want = this.speed * 0.335;
        for (const e of this.ents) { if (e.k === "gem") continue; const gap = e.x - HX; if (gap > want - 8 && gap < want + 3) { this.jump(140); break; } }
      }
      hero.vy -= 420 * dt; hero.h += hero.vy * dt;
      if (hero.h <= 0) { hero.h = 0; hero.vy = 0; hero.air = false; } else hero.air = true;

      this.gap -= sp; if (this.gap <= 0) this.spawn(a);
      for (const e of this.ents) e.x -= sp;
      for (const e of this.ents) {
        if (e.k === "gem" && !e.got && Math.abs(e.x - HX) < 7 && Math.abs((GROUND - hero.h - 14) - e.y) < 11) { e.got = true; this.sparks.push({ x: e.x, y: e.y, t: 0 }); }
      }
      this.ents = this.ents.filter((e) => e.x > -20 && !e.got);
      for (const p of this.sparks) p.t += dt;
      this.sparks = this.sparks.filter((p) => p.t < 0.5);
      if (!hero.air && this.speed > 20 && Math.random() < dt * (3 + 22 * sn)) this.dust.push({ x: HX - 5, y: GROUND - 0.6 - Math.random() * 1.4, t: 0 });
      for (const d of this.dust) { d.t += dt; d.x -= sp + 14 * dt; }
      this.dust = this.dust.filter((d) => d.t < 0.5);
      for (const k of this.streaks) { k.x -= this.speed * 1.5 * dt; if (k.x + k.l < 0) { k.x = 256 + Math.random() * 40; k.y = 30 + Math.random() * 115; k.l = 10 + Math.random() * 30; } }

      // ---- draw
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#070707"; ctx.fillRect(0, 0, w, h);
      ctx.setTransform(s, 0, 0, s, 0, 0); ctx.lineCap = "round"; ctx.lineJoin = "round";
      const L = clamp(0.5 + 0.8 * a.level + 0.3 * a.pulse, 0.45, 1);       // the picture brightens with the music
      const ink = (al) => `rgba(236,233,224,${clamp(al * L, 0, 1)})`;
      const ln = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
      const ring = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke(); };

      // moon: rings and slowly turning rays, breathing with the bass
      const mr = 13 + 3 * a.bands[0] + 3 * a.pulse;
      ctx.lineWidth = 0.4; ctx.strokeStyle = ink(0.7);
      ring(206, 42, mr); ring(206, 42, mr * 0.62); ring(206, 42, mr * 0.25);
      for (let i = 0; i < 18; i++) {
        const an = i / 18 * TAU + T * 0.05, r0 = mr + 3, r1 = r0 + 3 + 4 * (i % 2) + 6 * a.level;
        ln(206 + Math.cos(an) * r0, 42 + Math.sin(an) * r0, 206 + Math.cos(an) * r1, 42 + Math.sin(an) * r1);
      }
      // three layers of hills; each hides the one behind it
      const hill = (base, amp, par, f, al, seed) => {
        const ys = [];
        for (let x = -2; x <= 258; x += 3) { const u = x + this.dist * par; ys.push(GROUND - base - amp * (Math.sin(u * f + seed) + 0.5 * Math.sin(u * f * 2.3 + 2 + seed))); }
        ctx.beginPath(); ctx.moveTo(-2, GROUND); ys.forEach((y, i) => ctx.lineTo(-2 + i * 3, y)); ctx.lineTo(258, GROUND); ctx.closePath();
        ctx.fillStyle = "#070707"; ctx.fill();
        ctx.beginPath(); ys.forEach((y, i) => (i ? ctx.lineTo(-2 + i * 3, y) : ctx.moveTo(-2, y)));
        ctx.lineWidth = 0.36; ctx.strokeStyle = ink(al); ctx.stroke();
      };
      hill(40, 12, 0.15, 0.018, 0.3, 0); hill(24, 9, 0.35, 0.03, 0.45, 3); hill(10, 6, 0.6, 0.05, 0.65, 7);
      // speed streaks
      if (sn > 0.25) { ctx.lineWidth = 0.3; ctx.strokeStyle = ink(0.45 * sn); for (const k of this.streaks) ln(k.x, k.y, k.x + k.l * (0.5 + sn), k.y); }
      // ground: two lines and two rows of dashes that scroll
      ctx.lineWidth = 0.5; ctx.strokeStyle = ink(0.95); ln(0, GROUND, 256, GROUND);
      ctx.lineWidth = 0.36; ctx.strokeStyle = ink(0.5); ln(0, GROUND + 4, 256, GROUND + 4);
      for (const [y, len, per, al] of [[GROUND + 9, 8, 22, 0.45], [GROUND + 17, 16, 42, 0.35]]) {
        ctx.strokeStyle = ink(al); const off = this.dist % per;
        for (let x = -off; x < 256; x += per) ln(x, y, x + len, y);
      }
      // things on the ground
      const G = GROUND;
      for (const e of this.ents) {
        const x = e.x; ctx.lineWidth = 0.55; ctx.strokeStyle = ink(0.95);
        if (e.k === "tri") { ctx.beginPath(); ctx.moveTo(x - 5, G); ctx.lineTo(x, G - 10); ctx.lineTo(x + 5, G); ctx.closePath(); ctx.stroke(); ctx.lineWidth = 0.35; ln(x, G - 10, x, G); }
        else if (e.k === "sq") { ctx.strokeRect(x - 4.5, G - 9, 9, 9); ctx.lineWidth = 0.35; ln(x - 4.5, G - 9, x + 4.5, G); ln(x + 4.5, G - 9, x - 4.5, G); }
        else if (e.k === "ring") { ring(x, G - 5, 5); const an = x * 0.2; ctx.lineWidth = 0.35; ln(x + Math.cos(an) * 5, G - 5 + Math.sin(an) * 5, x - Math.cos(an) * 5, G - 5 - Math.sin(an) * 5); }
        else if (e.k === "tower") { ctx.strokeRect(x - 4, G - 8, 8, 8); ctx.strokeRect(x - 3, G - 16, 6, 8); ctx.lineWidth = 0.35; ln(x - 4, G - 4, x + 4, G - 4); }
        else if (e.k === "gem") {
          const wd = 2.2 + 1.2 * Math.sin(T * 5 + e.ph), y = e.y; ctx.lineWidth = 0.45; ctx.strokeStyle = ink(0.9);
          ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + wd, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - wd, y); ctx.closePath(); ctx.stroke(); ln(x, y - 4, x, y + 4);
        }
      }
      for (const d of this.dust) { ctx.lineWidth = 0.35; ctx.strokeStyle = ink(0.6 * (1 - d.t / 0.5)); ln(d.x, d.y, d.x + 3, d.y); }
      for (const p of this.sparks) {
        const k = p.t / 0.5; ctx.lineWidth = 0.4; ctx.strokeStyle = ink(1 - k);
        for (let i = 0; i < 8; i++) { const an = i / 8 * TAU, r0 = 2 + 9 * k, r1 = r0 + 3 * (1 - k); ln(p.x + Math.cos(an) * r0, p.y + Math.sin(an) * r0, p.x + Math.cos(an) * r1, p.y + Math.sin(an) * r1); }
      }

      // the runner
      const stand = this.speed < 6 && !hero.air, air = hero.air, ph = this.ph;
      const base = G - hero.h, A = 0.55 + 0.5 * sn;
      const lean = air ? 0.12 + 0.2 * sn : stand ? 0.02 : 0.06 + 0.34 * sn;
      const bounce = stand ? Math.sin(T * 2) * 0.35 : air ? 0 : Math.abs(Math.sin(ph)) * 1.4 * (0.4 + sn);
      const hip = [HX, base - 13 - bounce], tx = Math.sin(lean), ty = -Math.cos(lean);
      const sh = [hip[0] + tx * 11, hip[1] + ty * 11], hd = [sh[0] + tx * 5.8, sh[1] + ty * 5.8];
      ctx.strokeStyle = "rgba(247,244,236,1)"; ctx.lineWidth = 0.8;
      if (sn > 0.35) { ctx.lineWidth = 0.35; ctx.strokeStyle = `rgba(247,244,236,${0.6 * sn})`; for (let i = 0; i < 3; i++) ln(hip[0] - 6 - i * 2, sh[1] + 3 + i * 4, hip[0] - 6 - i * 2 - (6 + 22 * sn), sh[1] + 3 + i * 4); ctx.lineWidth = 0.8; ctx.strokeStyle = "rgba(247,244,236,1)"; }
      ctx.beginPath(); ctx.moveTo(hip[0], hip[1]); ctx.lineTo(sh[0], sh[1]); ctx.stroke();
      ring(hd[0], hd[1], 3.4);
      ln(hd[0] + 1, hd[1] - 3.3, hd[0] + 4.4, hd[1] - 2);                    // a small peak on the head, so it faces right
      const limb = (o, l1, l2, a1, a2) => {
        const k = [o[0] + Math.sin(a1) * l1, o[1] + Math.cos(a1) * l1], e = [k[0] + Math.sin(a2) * l2, k[1] + Math.cos(a2) * l2];
        ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(k[0], k[1]); ctx.lineTo(e[0], e[1]); ctx.stroke(); return e;
      };
      for (const side of [0, 1]) {
        const p = ph + side * Math.PI;
        let a1, a2, b1, b2;
        if (air) { a1 = side ? -0.5 : 0.95; a2 = side ? -1.3 : 0.05; b1 = side ? 2.5 : 2.2; b2 = side ? 2.9 : 2.7; }
        else if (stand) { a1 = side ? -0.08 : 0.08; a2 = a1; b1 = side ? 0.12 : -0.1; b2 = b1 + 0.15; }
        else { a1 = A * 1.1 * Math.sin(p); a2 = a1 - (0.2 + (0.9 + 0.5 * sn) * Math.max(0, Math.cos(p))); b1 = -A * Math.sin(p) - 0.1; b2 = b1 + 1.2; }
        ctx.lineWidth = side ? 0.55 : 0.8;
        limb(hip, 7, 7, a1, a2); limb(sh, 5, 5, b1, b2);
      }
      ctx.lineWidth = 0.35; ctx.strokeStyle = ink(0.5);
      ctx.beginPath(); ctx.ellipse(HX, G + 2, Math.max(1.5, 6 * (1 - hero.h / 50)), 0.9, 0, 0, TAU); ctx.stroke();

      // idle: a blinking play symbol
      if (this.idle > 0.8 && Math.floor(T * 1.6) % 2 === 0) {
        ctx.lineWidth = 0.5; ctx.strokeStyle = ink(0.9); ring(128, 80, 13);
        ctx.beginPath(); ctx.moveTo(125, 74); ctx.lineTo(133, 80); ctx.lineTo(125, 86); ctx.closePath(); ctx.stroke();
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    },
  };

  /* =====================================================================
     VIS (classic music-player visualisers)
     ===================================================================== */
  function makePalette(variant) {
    const p = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = i / 256 * TAU;
      let r, g, b;
      if (variant === 0) { r = 128 + 127 * Math.sin(x); g = 128 + 127 * Math.sin(x + 2.1); b = 128 + 127 * Math.sin(x + 4.2); }
      else { r = 128 + 127 * Math.sin(x * 2 + 1); g = 90 + 90 * Math.sin(x * 2 + 3); b = 140 + 115 * Math.sin(x * 2 + 5); }
      p[i] = (255 << 24) | ((b | 0) << 16) | ((g | 0) << 8) | (r | 0);
    }
    return p;
  }
  const Vis = {
    name: "Vis",
    presets: ["Spectrum", "Scope", "Radial", "Plasma", "Tunnel"],
    sel: -1, cur: 0, hold: 0, nextAt: 20, flash: 0,
    names() { return this.presets.slice(); },
    setMode(sel) { this.sel = sel; if (sel >= 0) { this.cur = sel; this.clear = true; } },
    next() { this.cur = (this.cur + 1) % this.presets.length; if (this.sel >= 0) this.sel = this.cur; this.hold = 0; this.flash = 0.25; this.clear = true; },
    init() {
      const o = mkCanvas(GW, GH); this.cv = o.c; this.g = o.g;
      const p = mkCanvas(128, 96); this.pc = p.c; this.pg = p.g; this.img = this.pg.createImageData(128, 96); this.px = new Uint32Array(this.img.data.buffer);
      this.pal0 = makePalette(0); this.pal1 = makePalette(1);
      // lookup tables for the tunnel and plasma (distance and angle from the centre)
      this.dist = new Float32Array(128 * 96); this.ang = new Float32Array(128 * 96);
      for (let y = 0; y < 96; y++) for (let x = 0; x < 128; x++) {
        const dx = x - 64, dy = y - 48; this.dist[y * 128 + x] = Math.hypot(dx, dy) + 0.5; this.ang[y * 128 + x] = Math.atan2(dy, dx) / Math.PI;
      }
      this.t0 = 0; this.tt = 0; this.off = 0; this.clear = true; this.reset();
    },
    reset() { this.clear = true; this.flash = 0; },
    resize() {},
    draw(ctx, w, h, t, dt, a) {
      if (!this.g) this.init();
      const g = this.g; dt = Math.min(dt, 0.05); this.tt += dt;
      this.hold += dt;
      if (this.sel < 0 && this.hold > this.nextAt) { this.cur = (this.cur + 1) % this.presets.length; this.hold = 0; this.nextAt = 16 + Math.random() * 10; this.flash = 0.25; this.clear = true; }
      if (this.clear) { g.fillStyle = "#000"; g.fillRect(0, 0, GW, GH); this.clear = false; }
      [this.spectrum, this.scope, this.radial, this.plasma, this.tunnel][this.cur].call(this, g, a, dt);
      this.hud(g, a);
      if (this.flash > 0) { this.flash -= dt; g.fillStyle = `rgba(255,255,255,${clamp(this.flash * 3, 0, 0.7)})`; g.fillRect(0, 0, GW, GH); }
      blit(ctx, this.cv, w, h);
    },
    hud(g, a) {
      const s = Math.floor(this.tt), mm = pad(s / 60 % 100, 2), ss = pad(s % 60, 2);
      g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(4, 4, 40, 14);
      text(g, mm + ":" + ss, 7, 7, "#40ff60", 2);
      const msg = "*** LIVE INPUT *** " + this.presets[this.cur].toUpperCase() + " *** ";
      const per = textWidth(msg, 1) + 4; const off = (this.tt * 24) % per;
      g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(0, 183, GW, 9);
      for (let x = -off; x < GW; x += per) text(g, msg, Math.round(x), 185, "#40ff60", 1);
    },
    spectrum(g, a) {
      g.fillStyle = "#000"; g.fillRect(0, 0, GW, GH);
      g.fillStyle = "#06200c";
      for (let y = 30; y <= 170; y += 20) g.fillRect(0, y, GW, 1);
      const n = 32, base = 170, top = 140;
      for (let i = 0; i < n; i++) {
        const x = i * 8 + 1, hgt = a.spec[i] * top, segs = Math.floor(hgt / 4);
        for (let k = 0; k < segs; k++) {
          const f = (k * 4) / top;
          g.fillStyle = f < 0.55 ? "#30e030" : f < 0.8 ? "#e8e030" : f < 0.92 ? "#f08820" : "#f02820";
          g.fillRect(x, base - k * 4 - 3, 6, 3);
          if (k < 6) { g.fillStyle = "rgba(48,224,48,0.16)"; g.fillRect(x, base + 3 + k * 3, 6, 2); }
        }
        const pk = Math.round(a.peaks[i] * top / 4) * 4;
        if (pk > 3) { g.fillStyle = "#c8fff0"; g.fillRect(x, base - pk - 3, 6, 2); }
      }
    },
    scope(g, a) {
      g.fillStyle = "rgba(0,12,0,0.38)"; g.fillRect(0, 0, GW, GH);
      g.fillStyle = "rgba(20,90,40,0.35)";
      for (let y = 36; y <= 156; y += 30) g.fillRect(0, y, GW, 1);
      for (let x = 0; x < GW; x += 32) g.fillRect(x, 24, 1, 144);
      g.fillStyle = "rgba(40,160,80,0.5)"; g.fillRect(0, 96, GW, 1);
      for (const [lw, col] of [[3, "rgba(48,255,96,0.22)"], [1.2, "#b8ffd0"]]) {
        g.lineWidth = lw; g.strokeStyle = col; g.beginPath();
        for (let i = 0; i < 256; i++) { const y = 96 - a.wave[i] * 68; if (i) g.lineTo(i, y); else g.moveTo(i, y); }
        g.stroke();
      }
    },
    radial(g, a) {
      g.fillStyle = "rgba(0,0,0,0.3)"; g.fillRect(0, 0, GW, GH);
      const cx = 128, cy = 92, R = 22 + 16 * a.bands[0] + 10 * a.pulse;
      g.lineWidth = 2.5; g.lineCap = "butt";
      for (let i = 0; i < 32; i++) {
        const len = 4 + 62 * a.spec[i], col = `hsl(${(i * 9 + this.tt * 30) % 360},90%,${55 + 15 * a.spec[i]}%)`;
        for (const sgn of [1, -1]) {
          const an = -Math.PI / 2 + sgn * (i + 0.5) / 32 * Math.PI;
          g.strokeStyle = col; g.beginPath(); g.moveTo(cx + Math.cos(an) * R, cy + Math.sin(an) * R); g.lineTo(cx + Math.cos(an) * (R + len), cy + Math.sin(an) * (R + len)); g.stroke();
        }
      }
      g.lineWidth = 1; g.strokeStyle = `rgba(255,255,255,${0.35 + 0.5 * a.pulse})`; g.beginPath(); g.arc(cx, cy, R - 3, 0, TAU); g.stroke();
    },
    plasma(g, a, dt) {
      const W = 128, H = 96, t = this.tt, px = this.px, d = this.dist, pal = this.pal0;
      this.off += dt * (30 + 120 * a.level) + (a.onset ? 40 * a.onsetStrength : 0);
      const t1 = t * 0.9, t2 = t * 1.3, t3 = t * 0.7, t4 = t * (1 + 2 * a.level), amp = 0.6 + 0.8 * a.bands[0];
      const lum = clamp(0.35 + 0.9 * a.level + 0.4 * a.pulse, 0.2, 1.2), off = this.off;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const v = Math.sin(x / 11 + t1) + Math.sin(y / 7 + t2) + Math.sin((x + y) / 14 + t3) + Math.sin(d[y * W + x] / (6 + 4 * amp) - t4);
        const c = pal[((v + 4) * 32 + off) & 255];
        px[y * W + x] = lum >= 1 ? c : (255 << 24) | ((((c >> 16) & 255) * lum) << 16) | ((((c >> 8) & 255) * lum) << 8) | ((c & 255) * lum);
      }
      this.pg.putImageData(this.img, 0, 0);
      g.imageSmoothingEnabled = false; g.drawImage(this.pc, 0, 0, GW, GH);
    },
    tunnel(g, a, dt) {
      const W = 128, H = 96, px = this.px, d = this.dist, an = this.ang, pal = this.pal1;
      this.off += dt * (0.6 + 2.6 * a.level + 3 * a.pulse);
      const o = this.off, rot = this.tt * 0.2;
      for (let i = 0; i < W * H; i++) {
        const r = d[i], u = Math.floor((an[i] + rot) * 8), v = Math.floor(96 / r + o * 3);
        const idx = (((u ^ v) & 15) * 16 + (this.tt * 30 | 0)) & 255, c = pal[idx];
        const sh = clamp(r / 50, 0, 1) * (0.55 + 0.6 * a.level + 0.3 * a.pulse);
        px[i] = (255 << 24) | ((((c >> 16) & 255) * sh) << 16) | ((((c >> 8) & 255) * sh) << 8) | ((c & 255) * sh);
      }
      this.pg.putImageData(this.img, 0, 0);
      g.imageSmoothingEnabled = false; g.drawImage(this.pc, 0, 0, GW, GH);
    },
  };

  /* =====================================================================
     COZY: fine line art. An Edison desk lamp on a bare desk line, with a few
     things beside it. Everything is drawn as thin strokes and is only visible
     where the bulb reaches, so the whole drawing flickers with the filament.
     Drawn at full output resolution (not pixelated) in a 256x192 unit space.
     ===================================================================== */
  const ZM = 1.12, ZX = 128, ZY = 150;   // zoom about the desk so the lamp is the focus
  const CZ = { J0: [78, 141], J1: [100, 96], J2: [128, 62], H: [150, 62], bulb: [150, 88], desk: 150, ink: "#ecdfc4" };
  const Cozy = {
    name: "Cozy",
    init() {
      const mk = () => { const c = document.createElement("canvas"); return c; };
      this.sc = mk(); this.lc = mk(); this.sz = ""; this.reset();
    },
    reset() {
      this.I = 0.8; this.jit = 0; this.dip = 0; this.stut = 0; this.stutSeed = 0; this.t = 0;
      this.moths = [0, 1].map((i) => ({ a: i * 3.1, r: 22 + i * 12, w: 1.5 + i * 0.6, ph: i * 2, k: 0 }));
      this.motes = Array.from({ length: 22 }, () => ({ x: 80 + Math.random() * 150, y: 40 + Math.random() * 110, vx: (Math.random() - 0.5) * 2, vy: -0.6 - Math.random() * 1.4 }));
    },
    resize() { this.sz = ""; },
    ensure(w, h) {
      const key = w + "x" + h; if (this.sz === key) return;
      this.sz = key; this.sc.width = this.lc.width = w; this.sc.height = this.lc.height = h;
      this.paintStatic(w / 256);
    },
    paintStatic(s) {
      const g = this.sc.getContext("2d");
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.sc.width, this.sc.height);
      g.setTransform(s * ZM, 0, 0, s * ZM, s * ZX * (1 - ZM), s * ZY * (1 - ZM));
      g.strokeStyle = CZ.ink; g.lineWidth = 0.42; g.lineCap = "round"; g.lineJoin = "round"; g.fillStyle = "rgba(0,0,0,0)";
      const D = CZ.desk;
      const line = (x1, y1, x2, y2) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
      line(0, D, 256, D); line(0, D + 4.5, 256, D + 4.5);
      // books
      g.save(); g.translate(6, 0);
      g.strokeRect(10, D - 9, 36, 9); line(10, D - 6.6, 46, D - 6.6); line(10, D - 2.4, 46, D - 2.4);
      g.strokeRect(14, D - 17, 28, 8); line(15.4, D - 17, 15.4, D - 9); line(38, D - 15.4, 38, D - 10.6);
      line(33, D - 17, 33, D - 22); line(33, D - 22, 35.5, D - 19.5);
      g.restore();
      // mug
      g.save(); g.translate(-9, 0);
      g.beginPath(); g.moveTo(196, D - 15); g.lineTo(196, D - 5); g.quadraticCurveTo(196, D, 201, D); g.lineTo(207, D); g.quadraticCurveTo(212, D, 212, D - 5); g.lineTo(212, D - 15); g.stroke();
      g.beginPath(); g.ellipse(204, D - 15, 8, 2, 0, 0, TAU); g.stroke();
      g.beginPath(); g.arc(212, D - 9.5, 4.2, -Math.PI / 2, Math.PI / 2); g.stroke();
      g.restore();
      // pencil lying on the desk
      g.save(); g.translate(-10, 0);
      line(222, D - 2.6, 246, D - 2.6); line(222, D - 0.6, 246, D - 0.6); line(222, D - 2.6, 222, D - 0.6);
      g.beginPath(); g.moveTo(246, D - 2.6); g.lineTo(250.5, D - 1.6); g.lineTo(246, D - 0.6); g.stroke(); line(240, D - 2.6, 240, D - 0.6);
      g.restore();
      // lamp base
      const J0 = CZ.J0, J1 = CZ.J1, J2 = CZ.J2;
      g.beginPath(); g.ellipse(J0[0], D - 1.4, 15, 2.6, 0, 0, TAU); g.stroke();
      g.beginPath(); g.ellipse(J0[0], D - 3.8, 10, 1.8, 0, 0, TAU); g.stroke();
      line(J0[0] - 15, D - 1.4, J0[0] - 10, D - 3.8); line(J0[0] + 15, D - 1.4, J0[0] + 10, D - 3.8);
      line(J0[0] - 1.3, D - 5.4, J0[0] - 1.3, J0[1] + 2); line(J0[0] + 1.3, D - 5.4, J0[0] + 1.3, J0[1] + 2);
      // two arms, each drawn as a pair of parallel lines, with joints and a spring
      const arm = (A, B) => {
        const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L;
        for (const o of [-1.2, 1.2]) line(A[0] + nx * o, A[1] + ny * o, B[0] + nx * o, B[1] + ny * o);
        return { dx: dx / L, dy: dy / L, nx, ny, L };
      };
      const a1 = arm(J0, J1); arm(J1, J2);
      for (const J of [J0, J1, J2]) { g.beginPath(); g.arc(J[0], J[1], 2.4, 0, TAU); g.stroke(); g.beginPath(); g.arc(J[0], J[1], 0.55, 0, TAU); g.stroke(); }
      g.beginPath();
      for (let i = 0; i <= 14; i++) {
        const u = 7 + (a1.L - 14) * i / 14, o = 4.2 + (i % 2 ? 0.9 : -0.9);
        const x = J0[0] + a1.dx * u + a1.nx * o, y = J0[1] + a1.dy * u + a1.ny * o;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
    },
    draw(ctx, w, h, t, dt, a) {
      if (!this.sc) this.init();
      this.ensure(w, h); dt = Math.min(dt, 0.05); this.t += dt; const T = this.t, s = w / 256;

      // ---- the filament: slow breathing, quick jitter, dips, and short stutters like a failing bulb
      this.jit += ((Math.random() * 2 - 1) * 0.14 - this.jit) * ease(dt, 0.05);
      if (this.dip > 0) this.dip -= dt; else if (Math.random() < dt * 0.4) this.dip = 0.1 + Math.random() * 0.2;
      if (this.stut > 0) this.stut -= dt; else if (Math.random() < dt * 0.22) { this.stut = 0.15 + Math.random() * 0.3; this.stutSeed = Math.random() * 10; }
      let I = 0.44 + 0.06 * Math.sin(T * 0.7) + 0.04 * Math.sin(T * 5.3) + this.jit + 0.8 * Math.pow(a.level, 0.7) + 0.55 * a.pulse;
      if (this.dip > 0) I *= 0.55;
      if (this.stut > 0) I *= (Math.floor(T * 28 + this.stutSeed) % 3 === 0) ? 0.12 : 1;
      I = clamp(I, 0.06, 1.7);
      this.I += (I - this.I) * ease(dt, this.stut > 0 ? 0.012 : 0.03);
      const Ie = this.I, Ic = clamp(Ie, 0, 1), Ix = clamp(Ie, 0, 1.7);

      // ---- the lamp head swings a little, more with the bass
      const sw = 0.03 * Math.sin(T * 0.9) + 0.045 * a.bands[0] * Math.sin(T * 3.1) + 0.02 * a.pulse * Math.sin(T * 7), cs = Math.cos(sw), sn = Math.sin(sw);
      const J2 = CZ.J2, rot = (p) => [J2[0] + (p[0] - J2[0]) * cs - (p[1] - J2[1]) * sn, J2[1] + (p[0] - J2[0]) * sn + (p[1] - J2[1]) * cs];
      const B = rot(CZ.bulb), bx = B[0], by = B[1];

      // ---- layer of lines that are lit by the bulb: static drawing, steam, then masked by distance and brightness
      const lc = this.lc.getContext("2d");
      lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalCompositeOperation = "source-over"; lc.clearRect(0, 0, w, h);
      lc.drawImage(this.sc, 0, 0);
      lc.setTransform(s * ZM, 0, 0, s * ZM, s * ZX * (1 - ZM), s * ZY * (1 - ZM)); lc.strokeStyle = CZ.ink; lc.lineWidth = 0.38; lc.lineCap = "round";
      for (let k = 0; k < 2; k++) {
        lc.globalAlpha = 0.55; lc.beginPath();
        for (let i = 0; i <= 18; i++) {
          const x = 191 + k * 4 + 2.6 * Math.sin(i * 0.6 + T * 1.5 + k * 2.4) * (0.4 + i / 18), y = CZ.desk - 19 - i * 1.5;
          if (i) lc.lineTo(x, y); else lc.moveTo(x, y);
        }
        lc.stroke();
      }
      lc.globalAlpha = 1; lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.globalCompositeOperation = "destination-in";
      const gcx = (ZX + (bx - ZX) * ZM) * s, gcy = (ZY + (by - ZY) * ZM) * s, gr = lc.createRadialGradient(gcx, gcy, 0, gcx, gcy, 175 * ZM * s * (0.7 + 0.45 * Ix));
      gr.addColorStop(0, `rgba(0,0,0,${clamp(0.12 + 0.88 * Ic, 0, 1)})`);
      gr.addColorStop(0.3, `rgba(0,0,0,${clamp(0.08 + 0.7 * Ix, 0, 1)})`);
      gr.addColorStop(0.65, `rgba(0,0,0,${clamp(0.03 + 0.4 * Ix, 0, 1)})`);
      gr.addColorStop(1, `rgba(0,0,0,${0.015 + 0.05 * Ic})`);
      lc.fillStyle = gr; lc.fillRect(0, 0, w, h); lc.globalCompositeOperation = "source-over";

      // ---- compose
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#080706"; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.lc, 0, 0);
      {
        const gx = (ZX + (bx - ZX) * ZM) * s, gy = (ZY + (by - ZY) * ZM) * s;
        const gl = ctx.createRadialGradient(gx, gy, 0, gx, gy, (60 + 150 * Ix) * ZM * s);
        gl.addColorStop(0, `rgba(255,176,90,${clamp(0.34 * Ix * Ix, 0, 0.62)})`);
        gl.addColorStop(0.3, `rgba(255,150,70,${clamp(0.16 * Ix * Ix, 0, 0.3)})`);
        gl.addColorStop(1, "rgba(255,120,50,0)");
        ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = gl; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = "source-over";
      }
      ctx.setTransform(s * ZM, 0, 0, s * ZM, s * ZX * (1 - ZM), s * ZY * (1 - ZM)); ctx.lineCap = "round"; ctx.lineJoin = "round";

      // pool of light on the desk (flat ellipses), halo rings round the bulb, and fine rays
      ctx.lineWidth = 0.34;
      for (let i = 0; i < 4; i++) {
        const rx = (16 + i * 17) * (0.7 + 0.5 * Ix), al = clamp((0.5 - i * 0.1) * Ix, 0, 0.75);
        ctx.strokeStyle = `rgba(255,205,140,${al})`; ctx.beginPath(); ctx.ellipse(bx, CZ.desk + 2.2, rx, 1.3 + i * 0.55, 0, 0, TAU); ctx.stroke();
      }
      for (let i = 0; i < 3; i++) {
        const r = 17 + i * 8 + 9 * Ix + 1.4 * Math.sin(T * 2 + i), al = clamp((0.34 - i * 0.1) * Ix, 0, 0.6);
        ctx.strokeStyle = `rgba(255,214,150,${al})`; ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.stroke();
      }
      const NR = 32;
      for (let i = 0; i < NR; i++) {
        const an = (i / NR) * TAU + T * 0.04 + 0.2 * Math.sin(T * 0.3), n = 0.5 + 0.5 * Math.sin(i * 12.9 + T * (2.2 + (i % 5) * 0.7));
        const r0 = 14.5, r1 = r0 + (3 + 38 * Ix) * (0.35 + 0.65 * n) * (i % 2 ? 0.7 : 1);
        ctx.strokeStyle = `rgba(255,204,130,${clamp(0.45 * Ix * (0.4 + 0.6 * n), 0, 0.7)})`;
        ctx.beginPath(); ctx.moveTo(bx + Math.cos(an) * r0, by + Math.sin(an) * r0); ctx.lineTo(bx + Math.cos(an) * r1, by + Math.sin(an) * r1); ctx.stroke();
      }

      // lamp head: bracket, socket, bulb, cage and filament, rotated about the last joint
      const hAl = clamp(0.35 + 0.65 * Ic, 0, 1);
      ctx.save(); ctx.translate(J2[0], J2[1]); ctx.rotate(sw); ctx.translate(-J2[0], -J2[1]);
      ctx.strokeStyle = `rgba(236,223,196,${hAl})`; ctx.lineWidth = 0.42;
      const ln = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
      ln(J2[0] + 2, J2[1] - 1.2, CZ.H[0], J2[1] - 1.2); ln(J2[0] + 2, J2[1] + 1.2, CZ.H[0] - 5, J2[1] + 1.2);
      ln(CZ.H[0] - 5, J2[1] + 1.2, CZ.H[0] - 5, J2[1] + 3);
      const bxl = CZ.bulb[0], byl = CZ.bulb[1];
      ctx.strokeRect(bxl - 5, J2[1] + 1.2, 10, 8);                   // socket
      for (const dy of [3.4, 5.6, 7.8]) ln(bxl - 5, J2[1] + dy, bxl + 5, J2[1] + dy);
      const neck = J2[1] + 9.2;
      ctx.beginPath(); ctx.moveTo(bxl - 3.6, neck); ctx.bezierCurveTo(bxl - 3.6, neck + 6, bxl - 10, neck + 8, bxl - 10, byl);
      ctx.arc(bxl, byl, 10, Math.PI, 0, true); ctx.bezierCurveTo(bxl + 10, neck + 8, bxl + 3.6, neck + 6, bxl + 3.6, neck); ctx.stroke();
      ctx.strokeStyle = `rgba(236,223,196,${hAl * 0.5})`; ctx.lineWidth = 0.3;                 // wire cage
      for (const k of [0.45, 0.9]) { ctx.beginPath(); ctx.ellipse(bxl, byl, 10 * k + 2.4, 13.5, 0, 0, TAU); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(bxl, byl, 12.4, 0.15, Math.PI - 0.15); ctx.stroke();
      // filament and its two posts
      const fr = Math.round(150 + 105 * Ic), fg = Math.round(70 + 150 * Ic), fb = Math.round(25 + 130 * Ic * Ic);
      ctx.strokeStyle = `rgba(${fr},${fg},${fb},${clamp(0.25 + 0.75 * Ic, 0, 1)})`; ctx.lineWidth = 0.6;
      ln(bxl - 3, neck + 1, bxl - 3, byl - 1); ln(bxl + 3, neck + 1, bxl + 3, byl - 1);
      ctx.beginPath(); ctx.moveTo(bxl - 3, byl - 1);
      for (let i = 1; i <= 8; i++) ctx.lineTo(bxl - 3 + i * 0.75, byl - 1 + (i % 2 ? 3.2 : -0.4));
      ctx.lineTo(bxl + 3, byl - 1); ctx.stroke();
      ctx.restore();

      // moths and dust, only where the bulb lights them
      ctx.lineWidth = 0.34;
      for (const m of this.moths) {
        if (a.onset && Math.random() < 0.5) m.k = Math.max(m.k, 12 * a.onsetStrength);
        m.k *= Math.exp(-dt * 2.5); m.a += (m.w + Math.sin(T * 3 + m.ph) * 0.8) * dt; m.ph += dt * 0.3;
        const rr = m.r + 5 * Math.sin(T * 1.7 + m.ph * 3) + m.k, mx = bx + Math.cos(m.a) * rr, my = by - 4 + Math.sin(m.a) * rr * 0.65;
        const fl = 0.3 + 0.9 * Math.abs(Math.sin(T * 22 + m.ph * 7));
        ctx.strokeStyle = `rgba(236,223,196,${0.3 + 0.6 * Ic})`;
        for (const sg of [-1, 1]) { ctx.beginPath(); ctx.ellipse(mx + sg * 1.9, my - 0.3, 2.1, 0.5 + 1.1 * fl, sg * 0.45, 0, TAU); ctx.stroke(); }
        ctx.beginPath(); ctx.moveTo(mx, my - 1.3); ctx.lineTo(mx, my + 2); ctx.moveTo(mx, my - 1.3); ctx.lineTo(mx - 1.1, my - 3); ctx.moveTo(mx, my - 1.3); ctx.lineTo(mx + 1.1, my - 3); ctx.stroke();
      }
      ctx.fillStyle = "#ffd9a0";
      for (const m of this.motes) {
        m.x += (m.vx + 2 * Math.sin(T * 0.5 + m.y)) * dt; m.y += m.vy * dt * (1 + 2 * a.level);
        if (m.y < 20 || m.x < 60 || m.x > 240) { m.y = 148 + Math.random() * 3; m.x = 80 + Math.random() * 150; }
        const lum = Ic / (1 + ((m.x - bx) ** 2 + (m.y - by) ** 2) / 4000);
        if (lum > 0.2) { ctx.globalAlpha = clamp(lum - 0.1, 0, 0.8); ctx.fillRect(m.x, m.y, 0.5, 0.5); }
      }
      ctx.globalAlpha = 1; ctx.setTransform(1, 0, 0, 1, 0, 0);
    },
  };

  const api = { Game, Vis, Cozy, text, textWidth, FONT };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.VizRetro = api;
})(typeof self !== "undefined" ? self : this);
