/* app.js: input handling, UI wiring and the draw loop. */
(() => {
  "use strict";
  const { Analyzer } = VizAnalysis;
  const { Rings, Sand, Theme } = VizScenes;
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

  const store = {
    get(k, d) { try { const v = localStorage.getItem("viz." + k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("viz." + k, v); } catch (e) {} },
  };

  const cv = $("c"), g = cv.getContext("2d");
  const scenes = [Rings, Sand];
  let sceneIx = clamp(parseInt(store.get("scene", "0"), 10) || 0, 0, scenes.length - 1);
  let W = 0, H = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    Theme.clear(g, W, H);
    scenes.forEach((s) => s.resize && s.resize(W, H));
  }
  window.addEventListener("resize", resize);

  function setScene(i) {
    sceneIx = i; store.set("scene", String(i));
    $("patrow").style.display = i === 1 ? "" : "none";
    scenes[i].reset && scenes[i].reset();
    Theme.clear(g, W, H);
    $("s0").classList.toggle("on", i === 0);
    $("s1").classList.toggle("on", i === 1);
  }

  /* ---------- look: pattern, grain size, brightness ---------- */
  const patSel = $("pat");
  patSel.add(new Option("Auto (changes every 9 to 17 s)", "-1"));
  Sand.names().forEach((n, i) => patSel.add(new Option(n, String(i))));
  const savedPat = parseInt(store.get("pat", "-1"), 10);
  patSel.value = String(Number.isFinite(savedPat) ? clamp(savedPat, -1, Sand.FIELDS.length - 1) : -1);
  function applyPat() { const v = parseInt(patSel.value, 10); store.set("pat", String(v)); Sand.setMode(v); }
  patSel.addEventListener("change", applyPat);
  $("nextpat").addEventListener("click", () => { Sand.next(); patSel.value = String(Sand.sel); });
  if (parseInt(patSel.value, 10) >= 0) { Sand.cur = Sand.nxt = parseInt(patSel.value, 10); Sand.sel = Sand.cur; }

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
    document.documentElement.style.background = document.body.style.background = Theme.bg();
    Theme.clear(g, W, H);
  }
  $("inv").addEventListener("click", () => applyInvert(!Theme.invert));

  function applyLook() {
    const sz = +$("size").value, br = +$("bri").value;
    Sand.size = Rings.size = sz; Sand.gain = Rings.gain = br;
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
    st: { level: 0, bands: [0.3, 0.3, 0.3, 0.3], onset: false, onsetStrength: 0, pulse: 0, bright: 0.5, gate: 1, rmsDb: -40 },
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
    try { await resumed; } catch (e) {}
    micNode = ac.createMediaStreamSource(stream);
    micNode.connect(an);                     // analyser only: never to the speakers, so no feedback
    cur = "mic";
    $("listen").textContent = "Stop"; $("listen").classList.add("on");
    $("demo").classList.remove("on");
    const label = stream.getAudioTracks()[0].label || "microphone";
    setStatus("Listening: " + label + ". Watch the meter; if it moves in a quiet room, raise the noise gate.");
    await listMics();
    lockScreen();
  }

  $("listen").addEventListener("click", () => { if (cur === "mic") { stopLive(); setStatus("Stopped. Demo signal."); } else startMic(); });
  $("demo").addEventListener("click", () => { stopLive(); setStatus("Demo signal. Press Listen to use the microphone."); });
  $("mic").addEventListener("change", () => { store.set("mic", $("mic").value); if (cur === "mic") startMic(); });

  $("file").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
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
    hideTimer = setTimeout(hideUi, ms || 8000);
  }
  function hideUi() { ui.classList.add("off"); document.body.classList.add("nocursor"); clearTimeout(hideTimer); }
  $("hide").addEventListener("click", hideUi);
  window.addEventListener("pointerdown", () => { if (ui.classList.contains("off")) showUi(); else showUi(); }, true);
  window.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "SELECT" || tag === "INPUT") { showUi(); return; }
    if (e.key === " ") { e.preventDefault(); ui.classList.contains("off") ? showUi() : hideUi(); return; }
    if (e.key === "1") setScene(0); else if (e.key === "2") setScene(1);
    else if ((e.key === "n" || e.key === "N") && sceneIx === 1) $("nextpat").click();
    else if (e.key === "i" || e.key === "I") $("inv").click();
    else if (e.key === "f" || e.key === "F") $("full").click();
    else if (e.key === "d" || e.key === "D") $("demo").click();
    showUi();
  });
  $("s0").addEventListener("click", () => setScene(0));
  $("s1").addEventListener("click", () => setScene(1));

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

    scenes[sceneIx].draw(g, W, H, tAcc, dt, a);

    if (!ui.classList.contains("off")) {
      lvBar.style.width = (a.level * 100).toFixed(0) + "%";
      for (let i = 0; i < 4; i++) bars[i].style.width = (a.bands[i] * 100).toFixed(0) + "%";
      dot.style.opacity = a.pulse.toFixed(2);
      dbEl.textContent = cur ? a.rmsDb.toFixed(0) + " dBFS" : "demo";
    }
    requestAnimationFrame(frame);
  }

  resize();
  applyInvert(store.get("inv", "0") === "1");
  setScene(sceneIx);
  showUi(15000);
  requestAnimationFrame(frame);
})();
