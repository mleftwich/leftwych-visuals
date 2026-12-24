/* tv.js
   Puts a source canvas on a curved CRT screen. WebGL does the work (curvature, scanlines,
   phosphor mask, bloom, colour fringing, vignette, grain, static, power-off collapse).
   If WebGL is not available it falls back to a plain 2D copy with a CSS scanline overlay.

   const tv = VizTV.create(displayCanvas, sourceCanvas);
   tv.render({ t, bright, tint:[r,g,b], scan, mask, bloom, grain, curve, noise, tear, power });
*/
(function (root) {
  "use strict";

  const VS = `attribute vec2 p; varying vec2 vUv; void main(){ vUv = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;
  const FS = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uRes;       // output size in pixels
uniform vec2 uSrc;       // source size in pixels
uniform float uT, uBright, uScan, uMask, uBloom, uGrain, uCurve, uNoise, uTear, uPower;
uniform vec3 uTint;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 tap(vec2 uv){ return texture2D(uTex, vec2(uv.x, 1.0 - uv.y)).rgb; }
void main(){
  vec2 c = vUv * 2.0 - 1.0;
  // power: the picture collapses to a line, then a dot
  float vy = mix(0.008, 1.0, smoothstep(0.35, 1.0, uPower));
  float hx = smoothstep(0.0, 0.35, uPower);
  // barrel curvature
  vec2 q = c * vec2(1.0 + c.y * c.y * uCurve, 1.0 + c.x * c.x * uCurve);
  vec2 uv = q * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  // horizontal tear and wobble during channel changes
  float tearAmt = uTear * (sin(uv.y * 14.0 + uT * 40.0) * 0.5 + (hash(vec2(floor(uv.y * 60.0), floor(uT * 30.0))) - 0.5) * 2.0) * 0.03;
  uv.x += tearAmt;
  vec2 px = 1.0 / uSrc;
  float ca = 0.0007 + 0.0016 * dot(c, c);
  vec3 col;
  col.r = tap(uv + vec2(ca, 0.0)).r;
  col.g = tap(uv).g;
  col.b = tap(uv - vec2(ca, 0.0)).b;
  // soft glow from the brightest parts
  vec3 bl = tap(uv + vec2(2.5, 0.0) * px) + tap(uv - vec2(2.5, 0.0) * px) + tap(uv + vec2(0.0, 2.5) * px) + tap(uv - vec2(0.0, 2.5) * px)
          + tap(uv + vec2(5.0, 5.0) * px) + tap(uv - vec2(5.0, 5.0) * px) + tap(uv + vec2(5.0, -5.0) * px) + tap(uv - vec2(5.0, -5.0) * px);
  col += (bl * 0.125) * uBloom * 0.6;
  // scanlines, never finer than 3 output pixels
  float lines = min(240.0, uRes.y / 3.0);
  float sl = 0.5 + 0.5 * cos(uv.y * lines * 6.2831853);
  col *= mix(1.0, 0.55 + 0.45 * sl, uScan) * (1.0 + 0.5 * uScan * 0.35);
  // phosphor triads, only when the output is big enough to show them
  float on = step(700.0, uRes.x);
  float m3 = mod(gl_FragCoord.x, 3.0);
  vec3 msk = m3 < 1.0 ? vec3(1.0, 0.72, 0.72) : (m3 < 2.0 ? vec3(0.72, 1.0, 0.72) : vec3(0.72, 0.72, 1.0));
  col *= mix(vec3(1.0), msk * 1.12, uMask * on);
  // slow bright bar rolling up the tube, vignette, grain
  col *= 1.0 + 0.035 * sin(uv.y * 5.0 - uT * 0.6);
  col *= 1.0 - 0.38 * dot(c, c) * 0.7;
  col += (hash(gl_FragCoord.xy + fract(uT) * 91.0) - 0.5) * uGrain;
  col *= uTint * uBright;
  // static
  float n = hash(floor(uv * vec2(uSrc.x / 3.0, uSrc.y / 3.0)) + fract(uT * 7.0) * 37.0);
  col = mix(col, vec3(n * 0.9), clamp(uNoise, 0.0, 1.0));
  // collapse mask and the hot line
  float inside = step(abs(c.y), vy) * step(abs(c.x), hx + 0.0001);
  float hot = (1.0 - smoothstep(0.35, 1.0, uPower)) * 1.3 * smoothstep(0.0, 0.1, uPower) * (1.0 - smoothstep(0.0, 0.5, abs(c.y) / max(vy, 0.001)) * 0.0);
  col = col * inside + vec3(0.9, 0.95, 1.0) * hot * inside * (1.0 - smoothstep(0.7, 1.0, abs(c.x) / max(hx, 0.001)));
  col *= smoothstep(0.0, 0.06, uPower);
  gl_FragColor = vec4(col, 1.0);
}`;

  function create(canvas, src) {
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false })
      || canvas.getContext("experimental-webgl");
    if (!gl) return fallback(canvas, src);
    const sh = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : (console.warn(gl.getShaderInfoLog(s)), null); };
    const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) return fallback(canvas, src);
    const pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return fallback(canvas, src);
    gl.useProgram(pr);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const U = {}; ["uTex", "uRes", "uSrc", "uT", "uBright", "uScan", "uMask", "uBloom", "uGrain", "uCurve", "uNoise", "uTear", "uPower", "uTint"].forEach((n) => { U[n] = gl.getUniformLocation(pr, n); });
    gl.uniform1i(U.uTex, 0);
    let lost = false;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { lost = false; location.reload(); });
    return {
      isGL: true,
      render(s) {
        if (lost) return;
        if (s.power <= 0.001) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.uniform2f(U.uRes, canvas.width, canvas.height); gl.uniform2f(U.uSrc, src.width, src.height);
        gl.uniform1f(U.uT, s.t); gl.uniform1f(U.uBright, s.bright); gl.uniform1f(U.uScan, s.scan); gl.uniform1f(U.uMask, s.mask);
        gl.uniform1f(U.uBloom, s.bloom); gl.uniform1f(U.uGrain, s.grain); gl.uniform1f(U.uCurve, s.curve);
        gl.uniform1f(U.uNoise, s.noise); gl.uniform1f(U.uTear, s.tear); gl.uniform1f(U.uPower, s.power);
        gl.uniform3f(U.uTint, s.tint[0], s.tint[1], s.tint[2]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
    };
  }

  // Plain copy for browsers without WebGL. Scanlines come from a CSS overlay; power-off just blanks.
  function fallback(canvas, src) {
    const g = canvas.getContext("2d");
    return {
      isGL: false,
      render(s) {
        const w = canvas.width, h = canvas.height;
        g.setTransform(1, 0, 0, 1, 0, 0);
        if (s.power <= 0.001) { g.fillStyle = "#000"; g.fillRect(0, 0, w, h); return; }
        g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
        const vy = 0.008 + (1 - 0.008) * Math.min(1, Math.max(0, (s.power - 0.35) / 0.65)), hh = h * vy;
        g.filter = "none"; g.globalAlpha = Math.min(1, s.bright * 0.9);
        g.drawImage(src, 0, (h - hh) / 2, w, hh);
        g.globalAlpha = 1;
        if (s.noise > 0.02) {
          const n = Math.floor(s.noise * 160);
          for (let i = 0; i < n; i++) { const v = Math.random() * 255 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * w, Math.random() * h, 24 + Math.random() * 80, 2 + Math.random() * 3); }
        }
      },
    };
  }

  root.VizTV = { create };
})(typeof self !== "undefined" ? self : this);
