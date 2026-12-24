/* app.js: input handling, UI wiring and the draw loop. */
(() => {
  "use strict";
  const { Analyzer } = VizAnalysis;
  const { Rings, Sand, Theme } = VizScenes;
  const R = VizRetro;
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

  const store = {
    get(k, d) { try { const v = localStorage.getItem("viz." + k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("viz." + k, v); } catch (e) {} },
  };

  /* ---------- the picture: scenes draw into scn, the OSD is added on top in src, the CRT shader shows src ---------- */
  const SW = 1280, SH = 960;
  const mk = () => { const c = document.createElement("canvas"); c.width = SW; c.height = SH; return c; };
  const scn = mk(), src = mk();
  const g = scn.getContext("2d"), sg = src.getContext("2d");
  const cv = $("tvc");
  const tv = VizTV.create(cv, src);
  if (!tv.isGL) document.body.classList.add("nogl");

  // Channels. Rings and Sand are the original visualiser; the rest are pixel scenes that ignore Invert.
  const CH = [
    { name: "RINGS", s: Rings, vec: true, tint: [1, 1, 1], scan: 0.10, mask: 0.10, bloom: 0.15, grain: 0.02, curve: 0.03 },
    { name: "SAND", s: Sand, vec: true, tint: [1, 1, 1], scan: 0.10, mask: 0.10, bloom: 0.15, grain: 0.02, curve: 0.03 },
    { name: "GAME", s: R.Game, tint: [1, 1, 1], scan: 0.16, mask: 0.12, bloom: 0.45, grain: 0.04, curve: 0.05 },
    { name: "VIS", s: R.Vis, tint: [1, 1, 1], scan: 0.30, mask: 0.20, bloom: 0.35, grain: 0.03, curve: 0.05 },
    { name: "COZY", s: R.Cozy, lit: true, tint: [1, 0.96, 0.88], scan: 0.14, mask: 0.10, bloom: 0.35, grain: 0.05, curve: 0.05 },
  ];
  let chIx = clamp(parseInt(store.get("chan", store.get("scene", "0")), 10) || 0, 0, CH.length - 1);
  const fx = { noise: 0, tear: 0, osd: 0 };
  const pw = { on: true, v: 1 };

  function resize() {
    const r = $("scr").getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = clamp(Math.round(r.width * dpr), 320, SW);
    cv.width = w; cv.height = Math.round(w * 3 / 4);
  }
  window.addEventListener("resize", resize);
  CH.forEach((c) => c.s.resize && c.s.resize(SW, SH));

  // cabinet details: channel buttons and knob ticks
  const NS = "http://www.w3.org/2000/svg";
  CH.forEach((c, i) => {
    const gr = document.createElementNS(NS, "g"); gr.setAttribute("class", "chbtn"); gr.dataset.ch = i;
    const x = 722 + i * 40;
    gr.innerHTML = `<rect class="bt" x="${x}" y="392" width="34" height="30" rx="6"/><text x="${x + 17}" y="413">${i + 1}</text><rect class="hit" x="${x - 3}" y="388" width="40" height="38"/>`;
    gr.addEventListener("pointerdown", (e) => { e.preventDefault(); setChannel(i); });
    $("chbtns").appendChild(gr);
  });
  [["ticks1", 772], ["ticks2", 872]].forEach(([id, cx]) => {
    let d = "";
    for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a); d += `M${(cx + c * 46).toFixed(1)} ${(300 + sn * 46).toFixed(1)}L${(cx + c * 51).toFixed(1)} ${(300 + sn * 51).toFixed(1)}`; }
    $(id).setAttribute("d", d);
  });
  let patClicks = 0;

  function setChannel(i) {
    i = clamp(i, 0, CH.length - 1);
    const c = CH[i];
    chIx = i; store.set("chan", String(i));
    c.s.reset && c.s.reset();
    if (c.vec) Theme.clear(g, SW, SH);
    $("chan").value = String(i);
    document.querySelectorAll(".chbtn").forEach((b) => b.classList.toggle("on", +b.dataset.ch === i));
    $("patrow").style.display = c.s.names ? "" : "none";
    $("sizerow").style.display = c.vec ? "" : "none";
    $("densrow").style.display = i === 1 ? "" : "none";
    $("colrow").style.display = c.vec ? "" : "none";
    $("inv").style.display = c.vec ? "" : "none";
    if (c.s.names) fillPat();
    fx.noise = 1; fx.tear = 1; fx.osd = 2.4;
  }

  /* ---------- look: pattern, grain size, brightness ---------- */
  const patSel = $("pat");
  const patKey = () => (chIx === 1 ? "pat" : "pat" + chIx);
  function fillPat() {
    const sc = CH[chIx].s;
    patSel.textContent = "";
    patSel.add(new Option("Auto (changes every 9 to 17 s)", "-1"));
    sc.names().forEach((n, k) => patSel.add(new Option(n, String(k))));
    const saved = parseInt(store.get(patKey(), "-1"), 10), n = sc.names().length;
    const v = Number.isFinite(saved) ? clamp(saved, -1, n - 1) : -1;
    patSel.value = String(v);
    if (sc === Sand && v >= 0) { Sand.cur = Sand.nxt = v; Sand.sel = v; } else sc.setMode(v);
  }
  function applyPat() { const v = parseInt(patSel.value, 10); store.set(patKey(), String(v)); CH[chIx].s.setMode(v); }
  patSel.addEventListener("change", applyPat);
  function nextPat() {
    const sc = CH[chIx].s; if (!sc.next) return;
    sc.next(); patSel.value = String(sc.sel); fx.osd = Math.max(fx.osd, 1.6);
    patClicks++; $("k2").style.transform = `rotate(${patClicks * 36}deg)`;
  }
  $("nextpat").addEventListener("click", nextPat);

  // density, colour, invert
  function applyDensity() {
    const d = +$("dens").value; $("dv").textContent = d.toFixed(2) + "x";
    store.set("dens", String(d)); Sand.setDensity(d);
  }
  $("dens").value = clamp(parseFloat(store.get("dens", "1")) || 1, 0.25, 2.5);
  $("dens").addEventListener("input", applyDensity);
  applyDensity();

  $("col").value = ["white", "cool", "drift"].includes(store.get("col", "white")) ? store.get("col", "white") : "white";
  Theme.color = $("col").value;
  $("col").addEventListener("change", () => { Theme.color = $("col").value; store.set("col", Theme.color); });

  function applyInvert(on) {
    Theme.invert = on; store.set("inv", on ? "1" : "0");
    $("inv").classList.toggle("on", on);
    Theme.clear(g, SW, SH);
  }
  $("inv").addEventListener("click", () => applyInvert(!Theme.invert));

  let viewBright = 1;
  function applyLook() {
    const sz = +$("size").value, br = +$("bri").value;
    Sand.size = sz * 1.5; Rings.size = sz; Sand.gain = Rings.gain = br; viewBright = br;
    $("sv").textContent = sz.toFixed(1); $("bv").textContent = br.toFixed(2);
    store.set("size", String(sz)); store.set("bri", String(br));
  }
  $("size").value = clamp(parseFloat(store.get("size", "2")) || 2, 0.5, 8);
  $("bri").value = clamp(parseFloat(store.get("bri", "1")) || 1, 0.2, 2);
  $("size").addEventListener("input", applyLook);
  $("bri").addEventListener("input", applyLook);
  applyLook();

  /* ---------- status ---------- */
  function setStatus(text, warn) {
    const el = $("status");
    el.textContent = text;
    el.classList.toggle("warn", !!warn);
  }

  /* ---------- inputs ---------- */
  // Demo: a synthetic signal with the same shape as the real analysis, so the page is never blank.
  const demo = {
    st: { level: 0, bands: [0.3, 0.3, 0.3, 0.3], onset: false, onsetStrength: 0, pulse: 0, bright: 0.5, gate: 1, rmsDb: -40,
      spec: new Float32Array(32), peaks: new Float32Array(32), wave: new Float32Array(256) },
    hold: new Float32Array(32), age: new Float32Array(32),
    next: 1.5,
    read(dt, t) {
      const s = this.st;
      for (let i = 0; i < 4; i++) {
        const x = clamp(0.5 + 0.4 * Math.sin(t * (0.21 + 0.09 * i) + i * 1.9) * Math.sin(t * 0.07 + i), 0, 1);
        s.bands[i] += (x - s.bands[i]) * ease(dt, 0.3);
      }
      s.level = clamp((s.bands[0] + s.bands[1] + s.bands[2] + s.bands[3]) / 3.4, 0, 1);
      s.bright = 0.5 + 0.35 * Math.sin(t * 0.06);
      s.onset = false; s.onsetStrength = 0; s.pulse *= Math.exp(-dt / 0.35);
      this.next -= dt;
      if (this.next <= 0) {
        s.onset = true; s.onsetStrength = 0.4 + Math.random() * 0.6; s.pulse = 0.5 + 0.5 * s.onsetStrength;
        this.next = 1.5 + Math.random() * 3.5;
      }
      // spectrum bars and a waveform shaped from the same four bands, so every channel has something to show
      for (let i = 0; i < 32; i++) {
        const u = i / 31 * 3, k = Math.min(2, Math.floor(u)), f = u - k;
        const base = s.bands[k] * (1 - f) + s.bands[k + 1] * f;
        const tgt = clamp(base * (0.55 + 0.45 * Math.sin(i * 1.7 + t * (2 + (i % 5) * 0.6))) * (1 + 0.5 * s.pulse), 0, 1);
        s.spec[i] += (tgt - s.spec[i]) * ease(dt, tgt > s.spec[i] ? 0.04 : 0.22);
        if (s.spec[i] >= this.hold[i]) { this.hold[i] = s.spec[i]; this.age[i] = 0.5; }
        else if ((this.age[i] -= dt) < 0) this.hold[i] = Math.max(s.spec[i], this.hold[i] - 0.7 * dt);
        s.peaks[i] = this.hold[i];
      }
      const amp = clamp(0.25 + 0.7 * s.level + 0.2 * s.pulse, 0, 0.9), ph = t * 6.0;
      for (let i = 0; i < 256; i++) {
        const x = i / 256 * Math.PI * 2;
        s.wave[i] = clamp(amp * (Math.sin(x * 3 + ph) + 0.5 * Math.sin(x * 7 - ph * 1.7) + 0.25 * Math.sin(x * 13 + ph * 0.6)) / 1.75 * 1.4, -0.9, 0.9);
      }
      return s;
    },
  };

  let ac = null, an = null, freq = null, td = null, analyzer = null;
  let cur = null;            // null (demo), "mic" or "file"
  let stream = null, micNode = null, fileNode = null;
  let calib = null;

  function ensureAudio() {
    if (ac) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ac = new AC();
    an = ac.createAnalyser();
    an.fftSize = 2048; an.smoothingTimeConstant = 0; an.minDecibels = -120; an.maxDecibels = 0;
    freq = new Float32Array(an.frequencyBinCount);
    td = new Float32Array(an.fftSize);
    analyzer = new Analyzer(ac.sampleRate, an.fftSize);
    analyzer.gateDb = +$("gate").value;
    ac.onstatechange = () => { if (ac.state === "running" && cur === "mic") setStatus("Listening: " + (stream && stream.getAudioTracks()[0].label || "microphone") + ". Watch the meter; if it moves in a quiet room, raise the noise gate."); };
  }

  function stopLive() {
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    if (micNode) { try { micNode.disconnect(); } catch (e) {} micNode = null; }
    if (fileNode) { try { fileNode.disconnect(); } catch (e) {} }
    $("player").pause();
    cur = null;
    $("listen").textContent = "Listen"; $("listen").classList.remove("on");
    $("demo").classList.add("on");
  }

  async function listMics() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
      const sel = $("mic");
      const want = stream ? (stream.getAudioTracks()[0].getSettings().deviceId || "") : sel.value;
      sel.textContent = "";
      sel.add(new Option("Default microphone", ""));
      devs.forEach((d, i) => { if (d.deviceId && d.deviceId !== "default") sel.add(new Option(d.label || "Microphone " + (i + 1), d.deviceId)); });
      sel.value = [...sel.options].some((o) => o.value === want) ? want : "";
      sel.disabled = false;
    } catch (e) {}
  }

  async function startMic() {
    ensureAudio();
    const resumed = ac.resume();
    stopLive();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("This browser has no microphone access here. The page must be opened over https (or localhost). Use Audio file meanwhile.", true);
      return;
    }
    const id = $("mic").value || store.get("mic", "");
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
    } catch (e) {
      if (id && (e.name === "OverconstrainedError" || e.name === "NotFoundError")) {
        store.set("mic", ""); $("mic").value = "";
        return startMic();
      }
      if (e.name === "NotAllowedError") setStatus("Microphone is blocked. Allow it in the browser prompt, or in the browser or system settings for this site, then press Listen again.", true);
      else if (e.name === "NotFoundError") setStatus("No microphone found. Plug one in and press Listen again.", true);
      else setStatus("Could not start the microphone: " + (e.message || e.name), true);
      return;
    }
    const mine = stream;
    // A browser may keep the audio engine paused until the first tap, so never wait on it for long.
    try { await Promise.race([resumed, new Promise((r) => setTimeout(r, 400))]); } catch (e) {}
    if (stream !== mine) { mine.getTracks().forEach((t) => t.stop()); return; }       // Stop or Demo was pressed meanwhile
    micNode = ac.createMediaStreamSource(stream);
    micNode.connect(an);                     // analyser only: never to the speakers, so no feedback
    cur = "mic";
    $("listen").textContent = "Stop"; $("listen").classList.add("on");
    $("demo").classList.remove("on");
    const label = stream.getAudioTracks()[0].label || "microphone";
    setStatus(ac.state === "running" ? "Listening: " + label + ". Watch the meter; if it moves in a quiet room, raise the noise gate."
      : "Microphone connected. Tap the screen once to start it (the browser needs a tap first).");
    await listMics();
    lockScreen();
  }

  let userPicked = false;      // set once the person chooses Stop, Demo or a file, so auto-listen never overrides them
  $("listen").addEventListener("click", () => { if (cur === "mic") { userPicked = true; stopLive(); setStatus("Stopped. Demo signal."); } else startMic(); });
  $("demo").addEventListener("click", () => { userPicked = true; stopLive(); setStatus("Demo signal. Press Listen to use the microphone."); });
  $("mic").addEventListener("change", () => { store.set("mic", $("mic").value); if (cur === "mic") startMic(); });

  $("file").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    userPicked = true;
    ensureAudio();
    ac.resume();
    stopLive();
    const el = $("player");
    el.src = URL.createObjectURL(f);
    el.loop = true;
    if (!fileNode) fileNode = ac.createMediaElementSource(el);
    fileNode.connect(an);
    fileNode.connect(ac.destination);        // a file is played out loud, a mic never is
    cur = "file";
    $("listen").textContent = "Listen"; $("listen").classList.remove("on");
    $("demo").classList.remove("on");
    try { await el.play(); setStatus("Playing " + f.name + " on a loop."); }
    catch (err) { setStatus("Tap the page once to start playback of " + f.name + ".", true); document.addEventListener("pointerdown", () => el.play().catch(() => {}), { once: true }); }
    lockScreen();
  });

  /* ---------- noise gate ---------- */
  function applyGate(v) {
    $("gate").value = v; $("gv").textContent = v + " dB";
    if (analyzer) analyzer.gateDb = +v;
    store.set("gate", String(v));
  }
  applyGate(clamp(parseInt(store.get("gate", "-75"), 10) || -75, -90, -40));
  $("gate").addEventListener("input", () => applyGate(+$("gate").value));
  $("cal").addEventListener("click", () => {
    if (!cur) { setStatus("Press Listen first, then keep the room quiet while this runs.", true); return; }
    calib = { t: 2, max: -120 };
    setStatus("Measuring the room for 2 seconds. Stay quiet.");
  });

  /* ---------- fullscreen, wake lock ---------- */
  const isFs = () => document.fullscreenElement || document.webkitFullscreenElement;
  $("full").addEventListener("click", async () => {
    const el = document.documentElement;
    try {
      if (isFs()) { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req) throw new Error("none");
      await req.call(el);
    } catch (e) {
      const standalone = window.navigator.standalone || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
      setStatus(standalone ? "Already full screen." : "This browser cannot go full screen (iPhone Safari). Tap Share, then Add to Home Screen, and open it from the icon: it runs without the browser bars.", !standalone);
    }
  });
  let wl = null;
  async function lockScreen() {
    try { if ("wakeLock" in navigator && !wl) { wl = await navigator.wakeLock.request("screen"); wl.addEventListener("release", () => { wl = null; }); } } catch (e) {}
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && cur) lockScreen(); });

  /* ---------- panel visibility ---------- */
  const ui = $("ui");
  let hideTimer = 0;
  function showUi(ms) {
    ui.classList.remove("off"); document.body.classList.remove("nocursor");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideUi, ms || 20000);
  }
  function hideUi() { ui.classList.add("off"); document.body.classList.add("nocursor"); clearTimeout(hideTimer); }
  $("x").addEventListener("click", hideUi);
  // Using the menu keeps it open. Tapping the screen opens it only when the TV frame is off (there is no dial then).
  window.addEventListener("pointerdown", (e) => {
    if (ui.contains(e.target)) { showUi(20000); return; }
    if (document.body.classList.contains("bare") && ui.classList.contains("off")) showUi(20000);
  }, true);
  window.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "SELECT" || tag === "INPUT") { showUi(20000); return; }
    if (e.key === " ") { e.preventDefault(); ui.classList.contains("off") ? showUi() : hideUi(); return; }
    if (e.key >= "1" && e.key <= "5") setChannel(+e.key - 1);
    else if (e.key === "n" || e.key === "N") nextPat();
    else if ((e.key === "i" || e.key === "I") && CH[chIx].vec) $("inv").click();
    else if (e.key === "t" || e.key === "T") $("frame").click();
    else if (e.key === "p" || e.key === "P") $("power").click();
    else if (e.key === "f" || e.key === "F") $("full").click();
    else if (e.key === "d" || e.key === "D") $("demo").click();
  });
  $("chan").addEventListener("change", () => setChannel(+$("chan").value));

  /* ---------- TV controls: frame, power, knobs ---------- */
  function applyFrame(on) {
    document.body.classList.toggle("bare", !on); $("frame").classList.toggle("on", on);
    requestAnimationFrame(resize);
  }
  $("frame").addEventListener("click", () => applyFrame(document.body.classList.contains("bare")));
  function setPower(on) {
    pw.on = on; $("power").classList.toggle("on", on); $("cab").classList.toggle("pow", on);
    if (on) { fx.noise = 0.9; fx.tear = 0.6; fx.osd = 2.4; }
  }
  $("power").addEventListener("click", () => setPower(!pw.on));
  $("pwr").addEventListener("pointerdown", (e) => { e.preventDefault(); setPower(!pw.on); });
  let menuTurns = 0;
  $("kn1").addEventListener("pointerdown", (e) => {            // the dial opens and closes the menu
    e.preventDefault(); menuTurns++; $("k1").style.transform = `rotate(${menuTurns * 45}deg)`;
    if (ui.classList.contains("off")) showUi(20000); else hideUi();
  });
  $("kn2").addEventListener("pointerdown", (e) => { e.preventDefault(); nextPat(); });

  /* ---------- loop ---------- */
  const bars = [$("m-b0"), $("m-b1"), $("m-b2"), $("m-b3")];
  const lvBar = $("m-lv"), dot = $("dot"), dbEl = $("db");
  let last = performance.now(), tAcc = 0;

  function frame(now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now; tAcc += dt;

    let a;
    if (cur && analyzer) {
      an.getFloatFrequencyData(freq);
      an.getFloatTimeDomainData(td);
      a = analyzer.update(freq, td, dt);
    } else a = demo.read(dt, tAcc);

    if (calib) {
      calib.max = Math.max(calib.max, a.rmsDb); calib.t -= dt;
      if (calib.t <= 0) {
        const v = clamp(Math.round(calib.max + 6), -90, -40);
        applyGate(v); calib = null;
        setStatus("Noise gate set to " + v + " dB, 6 dB above the room. Play something to check it reacts.");
      }
    }

    const c = CH[chIx];
    pw.v = clamp(pw.v + (pw.on ? dt / 0.7 : -dt / 0.45), 0, 1);
    fx.noise *= Math.exp(-dt / 0.16); fx.tear *= Math.exp(-dt / 0.2); if (fx.osd > 0) fx.osd -= dt;
    if (pw.v > 0) {
      c.s.draw(g, SW, SH, tAcc, dt, a);
      sg.drawImage(scn, 0, 0);
      if (fx.osd > 0 && pw.v > 0.9) {
        const label = "CH " + (chIx + 1), nm = c.s.names && patSel.value !== "-1" ? c.s.names()[+patSel.value].toUpperCase() : c.name;
        R.text(sg, label, 70, 60, "#4dff72", 8, "#000"); R.text(sg, nm, 70, 116, "#4dff72", 5, "#000");
      }
    }
    const lit = c.lit ? clamp(0.8 * a.level + 0.6 * a.pulse, 0, 1.2) : 0;      // Cozy: the glass itself glows brighter with sound
    tv.render({ t: tAcc % 600, bright: (c.vec ? 1 : viewBright) * (1 + 0.18 * lit), tint: c.tint, scan: c.scan, mask: c.mask, bloom: c.bloom + 0.7 * lit, grain: c.grain,
      curve: c.curve, noise: Math.max(fx.noise, pw.v < 1 && pw.on ? 0.25 * (1 - pw.v) : 0), tear: fx.tear, power: pw.on ? 1 - Math.pow(1 - pw.v, 2) : pw.v });

    if (!ui.classList.contains("off")) {
      lvBar.style.width = (a.level * 100).toFixed(0) + "%";
      for (let i = 0; i < 4; i++) bars[i].style.width = (a.bands[i] * 100).toFixed(0) + "%";
      dot.style.opacity = a.pulse.toFixed(2);
      dbEl.textContent = cur ? a.rmsDb.toFixed(0) + " dBFS" : "demo";
    }
    requestAnimationFrame(frame);
  }

  applyFrame(true);
  $("cab").classList.add("pow");
  applyInvert(store.get("inv", "0") === "1");
  resize();
  setChannel(chIx);
  window.addEventListener("pointerdown", () => { if (ac && ac.state === "suspended") ac.resume(); }, true);
  window.addEventListener("keydown", () => { if (ac && ac.state === "suspended") ac.resume(); }, true);
  fx.osd = 0; fx.noise = 0;
  showUi(15000);
  requestAnimationFrame(frame);
  // Listen from the start. If the browser wants a tap first (iPhone), the first tap anywhere starts it.
  (async () => {
    setStatus("Asking for the microphone...");
    await startMic();
    if (cur !== "mic" && !userPicked) {
      window.addEventListener("pointerdown", () => { if (!cur && !userPicked) startMic(); }, { once: true });
    }
  })();
})();
