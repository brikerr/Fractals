// Engraving layer for the story's dive chapter.
//
// The CPU picture in story.js is the base and always works. When WebGL is
// available this draws the same view on the GPU as an engraving: escape time
// (one number per pixel) becomes ink density, ink density becomes hatching
// and grain, and colour is picked from the story's escape ramp at the end.
// Technique after Propagande's "Procedural & Organic Texture" (Codrops, 2026),
// rewritten from scratch in GLSL ES 1.0 so it runs on plain WebGL.
//
// window.FractalEngrave.draw(view, opts) returns false whenever the GPU path
// is unavailable (no WebGL, compile failure, context lost); story.js then
// keeps its CPU drawing.
(function () {
  'use strict';
  var canvas = document.getElementById('storyGL');
  var gl = null, prog = null, U = {}, ok = false, lost = false;

  var VS = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
  var FS = [
    '#ifdef GL_OES_standard_derivatives',
    '#extension GL_OES_standard_derivatives : enable',
    '#endif',
    'precision highp float;',
    'uniform vec2 res;        // device px',
    'uniform vec2 ctr;        // complex centre',
    'uniform float scl;       // complex units per device px',
    'uniform float maxIt;',
    'uniform float dark;      // 0 paper .. 1 deep',
    'uniform float vlo;       // escape counts at the 5th/95th percentile of this view',
    'uniform float vhi;',
    'uniform float seed;      // changes a few times a second: the lines "boil"',
    'uniform float dpr;',
    'uniform float alpha;',
    'vec3 PAPER = vec3(0.953, 0.941, 0.910);',
    'vec3 DUSK  = vec3(0.180, 0.118, 0.329);',
    'vec3 DEEP  = vec3(0.0);',
    'vec3 INK   = vec3(0.106, 0.118, 0.180);',
    'vec3 bgOf(float d){ return d < 0.5 ? mix(PAPER, DUSK, d*2.0) : mix(DUSK, DEEP, (d-0.5)*2.0); }',
    'vec3 ramp(float u){',
    '  u = clamp(u, 0.0, 0.9999) * 4.0;',
    '  vec3 a = vec3(0.910,0.690,0.290), b = vec3(0.867,0.376,0.376), c = vec3(0.588,0.275,0.667), d = vec3(0.251,0.235,0.627), e = vec3(0.118,0.157,0.376);',
    '  if (u < 1.0) return mix(a, b, u);',
    '  if (u < 2.0) return mix(b, c, u-1.0);',
    '  if (u < 3.0) return mix(c, d, u-2.0);',
    '  return mix(d, e, u-3.0);',
    '}',
    'uniform float glowMax;',
    // the lab's Electric palette: the story ends in its colour world
    'vec3 glow(float a){ float t = sqrt(max(a + 2.0, 0.0) / glowMax) * 2.5; return clamp(vec3(0.05,0.0,0.10) + vec3(0.50,0.30,0.55) * cos(6.28318 * (t + vec3(0.25,0.10,0.35))), 0.0, 1.0); }',
    'float hash(vec2 q){ return fract(sin(dot(q, vec2(12.9898, 78.233)) + seed) * 43758.5453); }',
    'float vnoise(vec2 q){ vec2 i = floor(q), f = fract(q); f = f*f*(3.0-2.0*f);',
    '  float a = fract(sin(dot(i, vec2(127.1,311.7)))*43758.5), b = fract(sin(dot(i+vec2(1,0), vec2(127.1,311.7)))*43758.5);',
    '  float c = fract(sin(dot(i+vec2(0,1), vec2(127.1,311.7)))*43758.5), d = fract(sin(dot(i+vec2(1,1), vec2(127.1,311.7)))*43758.5);',
    '  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }',
    'void main(){',
    '  vec2 px = gl_FragCoord.xy;',
    '  vec2 c = ctr + (px - 0.5*res) * scl;',
    '  vec2 z = vec2(0.0); float n = 0.0; float r2 = 0.0;',
    '  for (int i = 0; i < 1600; i++) {',
    '    if (float(i) >= maxIt) break;',
    '    z = vec2(z.x*z.x - z.y*z.y, 2.0*z.x*z.y) + c;',
    '    r2 = dot(z, z);',
    '    if (r2 > 256.0) break;',
    '    n += 1.0;',
    '  }',
    '  vec3 bg = bgOf(dark);',
    '  vec3 line = dark < 0.38 ? INK : PAPER;',
    '  if (n >= maxIt) { gl_FragColor = vec4(bg, alpha); return; }',
    '  float v = n + 1.0 - log2(log2(r2) * 0.5);',
    // u: where this pixel sits between the fastest and slowest escapers in view
    '  float u = clamp((log(v) - log(vlo)) / max(log(vhi) - log(vlo), 1e-3), 0.0, 1.0);',
    // ink depth: slow escapers (near the boundary) carry the most ink
    '  float ink = pow(u, 1.6);',
    '  vec2 sp = px / dpr;',
    // two stroke families: straight 32deg and a gentle curve, like burin cuts
    '  float warp = vnoise(sp * 0.012) * 9.0;',
    '  float s1 = fract((sp.x * 0.848 + sp.y * 0.530 + warp) / 4.2);',
    '  float s2 = fract((sp.x * -0.423 + sp.y * 0.906 + warp * 0.6 + 6.0 * sin(sp.x * 0.01)) / 5.0);',
    '  float w1 = clamp(ink * 1.25, 0.0, 0.9);',
    '  float w2 = clamp((ink - 0.45) * 1.7, 0.0, 0.85);',
    '  float h1 = smoothstep(w1, w1 - 0.18, abs(s1 - 0.5) * 2.0);',
    '  float h2 = smoothstep(w2, w2 - 0.18, abs(s2 - 0.5) * 2.0);',
    '  float hatch = max(h1, h2);',
    // grain where the hatching thins out
    '  float g = step(hash(floor(sp * 1.0)), ink * 0.55) * (1.0 - smoothstep(0.15, 0.55, ink));',
    '  float stroke = max(hatch * (0.35 + 0.65 * hash(floor(sp / 3.0))), g);',
    // contour lines between iteration bands keep the line-art family
    '  float cl = 0.0;',
    '#ifdef GL_OES_standard_derivatives',
    '  float lv = log(v) * 9.0; float fw = fwidth(lv); float fv = fract(lv);',
    '  cl = 1.0 - smoothstep(0.0, max(fw, 1e-4) * 0.8, min(fv, 1.0 - fv));',
    '  cl *= 0.55 * smoothstep(1.2, 0.2, fw);',
    '#endif',
    '  vec3 col = ramp(u);',
    '  vec3 strokeCol = mix(line, col, 0.45);',
    '  vec3 tint = mix(bg, col, 0.06 + 0.16 * u * u);',
    '  vec3 outc = mix(tint, strokeCol, clamp(stroke, 0.0, 1.0) * 0.85);',
    '  outc = mix(outc, mix(line, col, 0.25), cl);',
    // deep in the dive escape counts run into the hundreds; map this view's range onto
    // the overview's first ~60 passes so the colour stays the lab's violet glow
    '  float ga = 1.0 + u * 24.0;',
    '  vec3 lit = glow(ga) + PAPER * clamp(stroke, 0.0, 1.0) * 0.16 * u;',
    '  outc = mix(outc, lit, dark * dark);',
    '  gl_FragColor = vec4(outc, alpha);',
    '}'
  ].join('\n');

  function init() {
    try {
      gl = canvas.getContext('webgl', { premultipliedAlpha: false, alpha: true, antialias: false });
    } catch (e) { gl = null; }
    if (!gl) return;
    gl.getExtension('OES_standard_derivatives');
    function sh(t, src) {
      var s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('Engraving shader:', gl.getShaderInfoLog(s)); return null; }
      return s;
    }
    var v = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, FS);
    if (!v || !f) return;
    prog = gl.createProgram(); gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('Engraving link:', gl.getProgramInfoLog(prog)); return; }
    gl.useProgram(prog);
    var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var a = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    ['res', 'ctr', 'scl', 'maxIt', 'dark', 'vlo', 'vhi', 'seed', 'dpr', 'alpha', 'glowMax'].forEach(function (k) { U[k] = gl.getUniformLocation(prog, k); });
    ok = true;
  }
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); lost = true; ok = false; canvas.style.opacity = 0; });
  try { init(); } catch (e) { ok = false; }

  // view: {cx, cy, s} with s = complex units per CSS px; W/H in CSS px
  function draw(view, o) {
    if (!ok || lost || gl.isContextLost()) { canvas.style.opacity = 0; return false; }
    var dpr = Math.min(window.devicePixelRatio || 1, 2) * (o.quality || 1);
    var w = Math.round(o.W * dpr), h = Math.round(o.H * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(U.res, w, h);
    gl.uniform2f(U.ctr, view.cx, view.cy);
    gl.uniform1f(U.scl, view.s / dpr);
    gl.uniform1f(U.maxIt, Math.min(1600, o.maxIt));
    gl.uniform1f(U.dark, o.dark);
    gl.uniform1f(U.vlo, Math.max(1, o.vlo));
    gl.uniform1f(U.vhi, Math.max(o.vlo + 1, o.vhi));
    gl.uniform1f(U.seed, o.seed || 0);
    gl.uniform1f(U.dpr, dpr);
    gl.uniform1f(U.alpha, 1);
    gl.uniform1f(U.glowMax, 256.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    canvas.style.opacity = o.alpha == null ? 1 : o.alpha;
    return true;
  }
  function hide() { canvas.style.opacity = 0; }
  window.FractalEngrave = { draw: draw, hide: hide, available: function () { return ok && !lost; } };
})();
