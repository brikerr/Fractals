// "One rule, forever": the scroll story at the top of the page.
//
// One pinned scene, drawn with Canvas 2D so it works without WebGL. Scroll
// progress t (0..1) through #story drives everything: the rule, two orbits,
// the escape-time level sets drawing the Mandelbrot set, its anatomy, a dive
// into Seahorse Valley (engraved on the GPU when WebGL is there, see
// engrave.js), a Julia twin and the bifurcation diagram under the spine.
//
// Screenshots/tests: window.__t = 0..1 overrides scroll; window.FractalStory.redraw().
(function () {
  'use strict';
  var root = document.getElementById('story');
  var cv = document.getElementById('storyCanvas'), ctx = cv.getContext('2d');
  var ui = {
    root: document.getElementById('storyUI'),
    hud: document.getElementById('siteHud'),
    chap: document.getElementById('storyChap'),
    counter: document.getElementById('storyCounter'),
    prog: document.getElementById('storyProg'),
    cap: document.getElementById('storyCap'),
    stats: document.getElementById('storyStats'),
    play: document.getElementById('storyPlay')
  };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var W = 0, H = 0, DPR = 1;
  var PAPER = [243, 240, 232], INK = [27, 30, 46], DEEP = [0, 0, 0], DUSK = [46, 30, 84], CORAL = [214, 84, 92];
  var RAMP = [[232, 176, 74], [221, 96, 96], [150, 70, 170], [64, 60, 160], [30, 40, 96]];
  var MONO = '"Geist Mono", ui-monospace, monospace';

  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function bgOf(d) { return d < 0.5 ? mix(PAPER, DUSK, d * 2) : mix(DUSK, DEEP, (d - 0.5) * 2); }
  function lineOf(d) { return d < 0.38 ? INK : PAPER; }
  function rgb(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (a == null ? 1 : a) + ')'; }
  function cl(x, a, b) { return x < a ? a : x > b ? b : x; }
  function seg(t, a, b) { return cl((t - a) / (b - a), 0, 1); }
  function ease(x) { return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }
  // The lab's default palette (Electric), same formula as its shader: the story
  // descends into this colour world so the lab feels like where it was heading.
  var GA = [0.05, 0, 0.10], GB = [0.50, 0.30, 0.55], GC = [1, 1, 1], GD = [0.25, 0.10, 0.35];
  function glow(a, maxIt) {
    var t = Math.sqrt(Math.max(a + 2, 0) / maxIt) * 2.5, o = [0, 0, 0];
    for (var k = 0; k < 3; k++) { var x = GA[k] + GB[k] * Math.cos(6.28318 * (GC[k] * t + GD[k])); o[k] = x <= 0 ? 0 : x >= 1 ? 255 : x * 255; }
    return o;
  }
  function ramp(u) { u = cl(u, 0, 0.9999) * (RAMP.length - 1); var i = u | 0; return mix(RAMP[i], RAMP[i + 1], u - i); }

  // Chapters: scroll ranges, caption, narration (audio/story-0N.mp3 if recorded)
  var CH = [
    { a: 0, b: 0.10, name: 'The rule', cap: 'Take a number. Square it, add a constant, and repeat. That is the whole rule.' },
    { a: 0.10, b: 0.26, name: 'Two journeys', cap: 'Some starting points circle forever. Others cross the line at |z| = 2 and never come back.' },
    { a: 0.26, b: 0.44, name: 'The map draws itself', cap: 'Ask every point the same question. Each pass of the rule draws a tighter outline around the ones that stay.' },
    { a: 0.44, b: 0.56, name: 'Anatomy', cap: 'Every bulb is a rhythm: points inside settle into cycles of one, two, three, five…' },
    { a: 0.56, b: 0.77, name: 'The dive', cap: 'Zoom into the boundary. The detail never runs out, and the further in you go, the more the colour takes over.' },
    { a: 0.77, b: 0.90, name: 'The twin', cap: 'Every point of the map has a twin shape. Inside the set it holds together; outside, it turns to dust.' },
    { a: 0.90, b: 1.01, name: 'Order inside chaos', cap: 'Along the spine, rhythms double, then double again, until order becomes chaos.' }
  ];

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    cache = {}; overviewField = null; last = -1; draw(true);
  }
  // view: cx, cy = complex centre; s = complex units per CSS px
  function overview() { var s = 2.5 / Math.min(H * 0.74, W * 0.9); return { cx: -0.62, cy: 0, s: s }; }
  function X(v, x) { return W / 2 + (x - v.cx) / v.s; }
  function Y(v, y) { return H / 2 - (y - v.cy) / v.s; }

  // ---------- escape-time fields (CPU) ----------
  var cache = {}, overviewField = null;
  // smooth escape count per sample; -1 = never escaped. q = CSS px per sample.
  function field(v, maxIt, jc, q, box) {
    var key = [v.cx, v.cy, v.s, maxIt, jc ? jc[0] + ',' + jc[1] : 'm', q, box ? box.join(',') : ''].join('|');
    if (cache[key]) return cache[key];
    var bx = box ? box[0] : 0, by = box ? box[1] : 0, bw = box ? box[2] : W, bh = box ? box[3] : H;
    var w = Math.ceil(bw / q), h = Math.ceil(bh / q), out = new Float32Array(w * h), LN2 = Math.LN2;
    for (var j = 0; j < h; j++) {
      var ci = v.cy - (by + j * q - H / 2) * v.s;
      for (var i = 0; i < w; i++) {
        var cr = v.cx + (bx + i * q - W / 2) * v.s;
        var zr, zi, kr, ki;
        if (jc) { zr = cr; zi = ci; kr = jc[0]; ki = jc[1]; }
        else {
          zr = 0; zi = 0; kr = cr; ki = ci;
          var p = (cr - 0.25) * (cr - 0.25) + ci * ci;
          if (p * (p + (cr - 0.25)) < 0.25 * ci * ci || (cr + 1) * (cr + 1) + ci * ci < 0.0625) { out[j * w + i] = -1; continue; }
        }
        var n = 0, r2 = 0;
        for (; n < maxIt; n++) { var t = zr * zr - zi * zi + kr; zi = 2 * zr * zi + ki; zr = t; r2 = zr * zr + zi * zi; if (r2 > 256) break; }
        out[j * w + i] = n >= maxIt ? -1 : n + 1 - Math.log(Math.log(r2) / 2 / LN2) / LN2;
      }
    }
    var f = { w: w, h: h, q: q, v: out, bx: bx, by: by };
    cache[key] = f;
    var ks = Object.keys(cache); if (ks.length > 24) delete cache[ks[0]];
    return f;
  }
  var tmp = document.createElement('canvas'), tctx = tmp.getContext('2d');
  // Paint a field as line art: ink edges between iteration bands, colour only where points escaped.
  function paint(f, o) {
    var img = tctx.createImageData(f.w, f.h), d = img.data, v = f.v, w = f.w, h = f.h;
    var bg = bgOf(o.dark), line = lineOf(o.dark), lim = o.limit || 1e9, st = o.step || 1, spread = o.spread || 14, fillA = o.fillA == null ? 0.16 : o.fillA, lineA = o.lineA == null ? 0.45 : o.lineA, gmax = o.glowMax || 256;
    for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) {
      var k = j * w + i, a = v[k], esc = a >= 0 && a < lim, c = bg;
      var ba = esc ? Math.floor(a / st) : -1;
      var r = i + 1 < w ? v[k + 1] : a, b = j + 1 < h ? v[k + w] : a;
      var br = (r >= 0 && r < lim) ? Math.floor(r / st) : -1, bb = (b >= 0 && b < lim) ? Math.floor(b / st) : -1;
      if (esc) {
        var u = 1 - Math.exp(-a / spread);
        c = mix(bg, ramp(u), cl(fillA * (0.35 + 0.65 * u), 0, 1));
        if (o.dark > 0) {
          // optional: map this view's escape range onto the overview's first ~24 passes (see engrave.js)
          var ga = o.glowHi ? 1 + cl((Math.log(Math.max(a, 1)) - Math.log(o.glowLo)) / Math.max(Math.log(o.glowHi) - Math.log(o.glowLo), 1e-3), 0, 1) * 24 : a;
          c = mix(c, glow(ga, gmax), o.dark);
        }
      }
      if (ba !== br || ba !== bb) c = mix(c, line, ((ba === -1 || br === -1 || bb === -1) ? 1 - 0.55 * o.dark : lineA * (1 - 0.8 * o.dark)));
      d[k * 4] = c[0]; d[k * 4 + 1] = c[1]; d[k * 4 + 2] = c[2]; d[k * 4 + 3] = 255;
    }
    if (tmp.width !== w || tmp.height !== h) { tmp.width = w; tmp.height = h; }
    tctx.putImageData(img, 0, 0);
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
    ctx.drawImage(tmp, f.bx, f.by, w * f.q, h * f.q); ctx.restore();
  }

  // 5th and 95th percentile escape counts over a sparse grid of the view, so the
  // engraving's ink spans the whole range at any zoom.
  var rangeKey = '', rangeVal = [1, 50];
  function escapeRange(v, maxIt) {
    var key = v.cx.toPrecision(9) + v.cy.toPrecision(9) + v.s.toPrecision(4) + maxIt;
    if (key === rangeKey) return rangeVal;
    var vals = [];
    for (var j = 0; j < 18; j++) for (var i = 0; i < 28; i++) {
      var cr = v.cx + ((i + 0.5) / 28 - 0.5) * W * v.s, ci = v.cy - ((j + 0.5) / 18 - 0.5) * H * v.s;
      var zr = 0, zi = 0, n = 0, r2 = 0;
      for (; n < maxIt; n++) { var t = zr * zr - zi * zi + cr; zi = 2 * zr * zi + ci; zr = t; r2 = zr * zr + zi * zi; if (r2 > 256) break; }
      if (n < maxIt) vals.push(n + 1 - Math.log(Math.log(r2) / 2 / Math.LN2) / Math.LN2);
    }
    vals.sort(function (a, b) { return a - b; });
    rangeKey = key;
    rangeVal = vals.length > 4 ? [Math.max(1, vals[Math.floor(vals.length * 0.05)]), vals[Math.floor(vals.length * 0.95)]] : [1, maxIt];
    return rangeVal;
  }

  // ---------- drawing helpers ----------
  function grid(v, alpha, dark) {
    if (alpha <= 0) return;
    var col = lineOf(dark); ctx.save(); ctx.strokeStyle = rgb(col, 0.07 * alpha); ctx.lineWidth = 1;
    var step = 0.25, x0 = Math.floor((v.cx - W / 2 * v.s) / step) * step, x, y;
    for (x = x0; x < v.cx + W / 2 * v.s; x += step) { var px = Math.round(X(v, x)) + 0.5; ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke(); }
    var y0 = Math.floor((v.cy - H / 2 * v.s) / step) * step;
    for (y = y0; y < v.cy + H / 2 * v.s; y += step) { var py = Math.round(Y(v, y)) + 0.5; ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke(); }
    ctx.strokeStyle = rgb(col, 0.5 * alpha); ctx.beginPath();
    ctx.moveTo(0, Y(v, 0) + 0.5); ctx.lineTo(W, Y(v, 0) + 0.5); ctx.moveTo(X(v, 0) + 0.5, 0); ctx.lineTo(X(v, 0) + 0.5, H); ctx.stroke();
    ctx.fillStyle = rgb(col, 0.6 * alpha); ctx.font = '11px ' + MONO;
    ctx.fillText('Re', W - 34, Y(v, 0) - 8); ctx.fillText('Im', X(v, 0) + 8, 84);
    [-2, -1, 1].forEach(function (k) { ctx.fillText(k < 0 ? '−' + -k : k, X(v, k) - 4, Y(v, 0) + 17); });
    ctx.fillText('i', X(v, 0) + 6, Y(v, 1) + 4);
    ctx.restore();
  }
  function orbit(c, n) { var z = [0, 0], p = []; for (var k = 0; k < n; k++) { z = [z[0] * z[0] - z[1] * z[1] + c[0], 2 * z[0] * z[1] + c[1]]; p.push(z); if (z[0] * z[0] + z[1] * z[1] > 1e4) break; } return p; }
  function stays(c) { return orbit(c, 400).length >= 400; }
  function dot(x, y, r, fill, stroke) { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); } }
  function label(x, y, tx, ty, text, col, a) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = rgb(col, 0.7); ctx.lineWidth = 1;
    var dir = tx > x ? 1 : -1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.lineTo(tx + dir * 18, ty); ctx.stroke();
    dot(x, y, 2, rgb(col));
    ctx.fillStyle = rgb(col); ctx.font = '12px ' + MONO; ctx.textAlign = dir > 0 ? 'left' : 'right';
    ctx.fillText(text, tx + dir * 24, ty + 4); ctx.restore();
  }
  function drawOrbit(v, c, k, col, a, numbered) {
    var p = orbit(c, 40), n = Math.min(Math.floor(k), p.length), frac = k - Math.floor(k);
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = rgb(col, 0.8); ctx.lineWidth = 1.15;
    ctx.beginPath(); ctx.moveTo(X(v, 0), Y(v, 0));
    for (var i = 0; i < n; i++) ctx.lineTo(X(v, p[i][0]), Y(v, p[i][1]));
    if (n < p.length) { var prev = n ? p[n - 1] : [0, 0]; ctx.lineTo(X(v, prev[0] + (p[n][0] - prev[0]) * frac), Y(v, prev[1] + (p[n][1] - prev[1]) * frac)); }
    ctx.stroke();
    dot(X(v, 0), Y(v, 0), 3, rgb(bgOf(0)), rgb(col));
    for (i = 0; i < n; i++) {
      dot(X(v, p[i][0]), Y(v, p[i][1]), 2.8, rgb(PAPER), rgb(col));
      if (numbered && i < 6) { ctx.fillStyle = rgb(col, 0.75); ctx.font = '10px ' + MONO; ctx.fillText('z' + sub(i + 1), X(v, p[i][0]) + 6, Y(v, p[i][1]) - 6); }
    }
    dot(X(v, c[0]), Y(v, c[1]), 4, rgb(col));
    ctx.restore(); return n;
  }
  function sub(n) { return String(n).replace(/\d/g, function (d) { return '₀₁₂₃₄₅₆₇₈₉'[d]; }); }
  function serif(txt, x, y, size, col, a, ital) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = rgb(col); ctx.textAlign = 'center';
    ctx.font = (ital ? 'italic ' : '') + '300 ' + size + 'px Newsreader, Georgia, serif'; ctx.fillText(txt, x, y); ctx.restore();
  }
  function fmt(c) { return c[0].toFixed(3).replace('-', '−') + (c[1] < 0 ? ' − ' : ' + ') + Math.abs(c[1]).toFixed(3) + 'i'; }
  function stats(list) {
    var html = list.map(function (s) { return '<span>' + s[0] + '<b>' + s[1] + '</b></span>'; }).join('');
    if (ui.stats.innerHTML !== html) ui.stats.innerHTML = html;
  }

  // ---------- hero ambience: a Julia set slowly turning in the background ----------
  var heroPhase = 0;
  function heroJulia(a) {
    if (a <= 0.01) return;
    var size = Math.min(W * 0.9, H * 1.1), box = [Math.round((W - size) / 2), Math.round((H - size) / 2), Math.round(size), Math.round(size)];
    var c = [0.7885 * Math.cos(heroPhase), 0.7885 * Math.sin(heroPhase)];
    var jv = { s: 3.4 / size }; jv.cx = 0; jv.cy = 0;
    var f = field(jv, 60, c, 2, box);
    paint(f, { dark: 0, step: 1, lineA: 0.5, fillA: 0, alpha: a * 0.2, spread: 8 });
  }

  // ---------- the scene ----------
  var SEA = [-0.743643887037151, 0.131825904205330];
  var JPATH = [[0, 0], [-0.12, 0.75], [-0.75, 0.11], [-1.0, 0.0], [-0.39, 0.59], [0.285, 0.01], [0.3, 0.48]];
  var T = 0, last = -1, seed = 0;

  function chapterAt(t) { var ch = 0; for (var i = 0; i < CH.length; i++) if (t >= CH[i].a) ch = i; return ch; }

  function draw(full) {
    if (!W) return;
    var t = window.__t != null ? window.__t : T;
    var animating = t < 0.12 && !reduceMotion && window.__t == null;
    if (!full && !animating && Math.abs(t - last) < 1e-5) return;
    last = t;
    var q = full || window.__t != null ? 1 : 2;
    var ch = chapterAt(t);
    var O = overview(), dark = 0, v = O;

    // dive: zoom into Seahorse Valley and come back up
    var dz = seg(t, 0.56, 0.72), up = seg(t, 0.72, 0.77), zoomLog = ease(dz) * 4.3 * (1 - ease(up));
    if (t >= 0.56 && t < 0.77) {
      var zz = Math.pow(10, zoomLog), k = ease(seg(t, 0.56, 0.60));
      v = { cx: O.cx + (SEA[0] - O.cx) * k, cy: O.cy + (SEA[1] - O.cy) * k, s: O.s / zz };
    }
    // Paper holds as long as it can: the dive only turns dark once it is deep
    // (past ~16x), lifts back to paper on the way up, and the last stretch of
    // the spine drops steeply into the lab's black.
    if (t >= 0.56 && t < 0.77) dark = cl((zoomLog - 1.2) / 2.4, 0, 1);
    // (spine: diagram complete by t=0.94, held on paper until 0.955, then dark)
    if (t > 0.955) dark = Math.max(dark, ease(seg(t, 0.955, 1)));
    // julia split, then the spine
    var narrow = W < 700;
    var js = ease(seg(t, 0.77, 0.80)) * (1 - ease(seg(t, 0.90, 0.9133)));
    if (js > 0) v = narrow ? { cx: O.cx, cy: -js * H * 0.2 * O.s * 1.6, s: O.s * (1 + 0.6 * js) } : { cx: O.cx + js * W * 0.24 * O.s * (1 + 0.6 * js), cy: 0, s: O.s * (1 + 0.6 * js) };
    var sp = ease(seg(t, 0.90, 0.9133));
    if (sp > 0) {
      var ss = Math.max(2.25 / (W * (narrow ? 0.86 : 0.56)), 1.15 / (H * 0.36));
      var sv = { cx: -0.875, cy: -H * 0.08 * ss, s: ss };
      v = { cx: v.cx + (sv.cx - v.cx) * sp, cy: v.cy + (sv.cy - v.cy) * sp, s: v.s + (sv.s - v.s) * sp };
    }

    var bg = bgOf(dark);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = rgb(bg); ctx.fillRect(0, 0, W, H);
    ui.root.style.color = rgb(lineOf(dark));
    if (!inLab) ui.hud.style.color = rgb(lineOf(dark));
    ui.root.style.setProperty('--story-bg', rgb(bg));
    root.style.setProperty('--story-bg', rgb(bg));
    grid(v, (t < 0.56 ? seg(t, 0.03, 0.1) : 1 - seg(t, 0.56, 0.6)) * (1 - sp * 0.6) + sp * 0.35, dark);

    var counter = '', st = [], gpu = false, fg = lineOf(dark);

    // 1. the rule (with a Julia set turning slowly behind the title)
    if (t < 0.14) {
      var a = 1 - seg(t, 0.07, 0.12);
      heroJulia(a);
      var big = Math.min(W * 0.13, 132);
      serif('z → z² + c', W / 2, H * 0.45, big, INK, a, true);
      serif('One rule, forever', W / 2, H * 0.45 + Math.min(W * 0.075, 60), Math.min(W * 0.055, 34), INK, a * 0.85, false);
      counter = 'n = 0'; st = [['Rule', 'zₙ₊₁ = zₙ² + c'], ['Start', 'z₀ = 0']];
    }
    // 2. two journeys
    if (t >= 0.08 && t < 0.30) {
      var a1 = seg(t, 0.08, 0.12) * (1 - seg(t, 0.27, 0.30)), kk = seg(t, 0.11, 0.25) * 12;
      ctx.save(); ctx.setLineDash([3, 4]); ctx.strokeStyle = rgb(INK, 0.35 * a1); ctx.beginPath(); ctx.arc(X(v, 0), Y(v, 0), 2 / v.s, 0, 7); ctx.stroke(); ctx.restore();
      ctx.save(); ctx.globalAlpha = a1 * 0.65; ctx.fillStyle = rgb(INK); ctx.font = '11px ' + MONO;
      ctx.textAlign = 'right'; ctx.fillText('|z| = 2 · past this circle, no return', Math.min(W - 24, X(v, 1.42) + 160), Y(v, 1.42) - 6); ctx.restore();
      var n1 = drawOrbit(v, [-0.122, 0.745], kk, INK, a1, true);
      drawOrbit(v, [0.37, 0.46], kk * 0.8, CORAL, a1, false);
      if (a1 > 0.3) {
        label(X(v, -0.122), Y(v, 0.745), X(v, -0.122) - 60, Y(v, 0.745) - 46, 'c₁ stays', INK, a1);
        label(X(v, 0.37), Y(v, 0.46), X(v, 0.37) + 70, Y(v, 0.46) - 60, 'c₂ escapes', CORAL, a1);
      }
      counter = 'n = ' + Math.max(n1, 0);
      st = [['c₁', '−0.122 + 0.745i'], ['Settles into', 'a 3-cycle'], ['c₂', '0.370 + 0.460i'], ['Escapes at', 'n = ' + orbit([0.37, 0.46], 40).length]];
    }
    // 3. the map draws itself: integer level sets 1..L
    if (t >= 0.24 && t < 0.60) {
      var L = 1 + Math.pow(seg(t, 0.27, 0.42), 1.6) * 60, a2 = seg(t, 0.24, 0.29);
      var f = overviewField = field(O, 200, null, q);
      if (t < 0.56 || !window.FractalEngrave) paint(f, { limit: L, dark: 0, step: 1, alpha: a2 * (t < 0.56 ? 1 : 1 - seg(t, 0.56, 0.6)), lineA: 0.5, spread: 10, fillA: 0.16 + 0.22 * seg(t, 0.3, 0.56) });
      if (t < 0.44) {
        counter = 'n = ' + Math.floor(L);
        st = [['Pass', Math.floor(L) + ' of ∞'], ['Points asked', (Math.round(f.w * f.h / 1000) * 1000).toLocaleString('en-US')], ['Never escaped', 'left blank: the set']];
      }
    }
    // 4. anatomy
    if (t >= 0.44 && t < 0.58) {
      var a3 = seg(t, 0.44, 0.47) * (1 - seg(t, 0.55, 0.57));
      if (narrow) {
        // phones: a stacked key above the set, each with a leader line to its spot
        [[-1, 0.25, 'period-2 bulb'], [-0.75, 0.1, 'seahorse valley'], [-0.122, 0.745, 'period-3 bulb'], [0.27, 0, 'elephant valley'], [0.375, 0.2165, 'main cardioid · period 1']].forEach(function (L, i) {
          var ty = 74 + i * 20, tx = 18;
          ctx.save(); ctx.globalAlpha = a3; ctx.font = '11px ' + MONO; ctx.fillStyle = rgb(INK);
          ctx.textAlign = 'left'; ctx.fillText(L[2], tx, ty + 4);
          var ex = tx + ctx.measureText(L[2]).width + 6;
          ctx.strokeStyle = rgb(INK, 0.45); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ex, ty); ctx.lineTo(ex + 8, ty); ctx.lineTo(X(v, L[0]), Y(v, L[1])); ctx.stroke();
          dot(X(v, L[0]), Y(v, L[1]), 2, rgb(INK)); ctx.restore();
        });
      } else {
        label(X(v, 0.375), Y(v, 0.2165), X(v, 0.435), Y(v, 0.75), 'main cardioid · period 1', INK, a3);
        label(X(v, -1), Y(v, 0.25), X(v, -1.3), Y(v, 0.75), 'period-2 bulb', INK, a3);
        label(X(v, -0.122), Y(v, 0.745), X(v, -0.45), Y(v, 1.02), 'period-3 bulb', INK, a3);
        label(X(v, -0.75), Y(v, 0.1), X(v, -1.05), Y(v, -0.72), 'seahorse valley', INK, a3);
        label(X(v, 0.27), Y(v, 0.0), X(v, 0.5), Y(v, -0.5), 'elephant valley', INK, a3);
      }
      if (!narrow) label(X(v, -1.755), Y(v, 0), X(v, -1.9), Y(v, 0.45), 'minibrot', INK, a3);
      var cyc = orbit([-0.122, 0.745], 60).slice(54, 57);
      ctx.save(); ctx.globalAlpha = a3; ctx.strokeStyle = rgb(CORAL); ctx.beginPath();
      cyc.concat([cyc[0]]).forEach(function (p, i) { if (i) ctx.lineTo(X(v, p[0]), Y(v, p[1])); else ctx.moveTo(X(v, p[0]), Y(v, p[1])); });
      ctx.stroke(); cyc.forEach(function (p) { dot(X(v, p[0]), Y(v, p[1]), 3, rgb(CORAL)); }); ctx.restore();
      counter = '3-cycle'; st = [['Cardioid', 'period 1'], ['Bulbs', 'period 2, 3, 4, 5…'], ['Area', '≈ 1.5066']];
    }
    // 5. the dive (engraved on the GPU when possible)
    if (t >= 0.56 && t < 0.77) {
      var mi = Math.min(1400, Math.floor(120 + zoomLog * 160)), spread = 18 + zoomLog * 30;
      if (window.FractalEngrave && window.FractalEngrave.available()) {
        var vr = escapeRange(v, mi);
        gpu = window.FractalEngrave.draw(v, { W: W, H: H, maxIt: mi, dark: dark, vlo: vr[0], vhi: vr[1], seed: reduceMotion ? 0 : seed, alpha: seg(t, 0.56, 0.585) * (1 - seg(t, 0.74, 0.765)) });
      }
      if (!gpu || t > 0.74) {
        // CPU picture (also under the engraving as it fades out, so the hand-off to the twin is seamless)
        var f4 = field(v, mi, null, full ? 1 : 3);
        var vr4 = escapeRange(v, mi);
        paint(f4, { dark: dark, step: 1 + Math.floor(zoomLog * 2), lineA: 0.45, spread: spread, fillA: 0.12, glowLo: vr4[0], glowHi: vr4[1] });
      }
      var zs = Math.pow(10, zoomLog);
      counter = (zoomLog < 1 ? zs.toFixed(1) : Math.round(zs).toLocaleString('en-US')) + '×';
      st = [['Centre', fmt(SEA)], ['Zoom', counter], ['Iterations', mi]];
    }
    if (!gpu && window.FractalEngrave) window.FractalEngrave.hide();
    // 6. the julia twin
    if (t >= 0.77 && t < 0.9133) {
      var a5 = seg(t, 0.78, 0.81) * (1 - seg(t, 0.90, 0.9089));
      paint(field(v, 256, null, q), { dark: dark, step: 1, lineA: 0.3, fillA: 0.1 });
      var p5 = seg(t, 0.80, 0.895) * (JPATH.length - 1), pi = Math.min(Math.floor(p5), JPATH.length - 2), pf = ease(p5 - pi);
      var c = [JPATH[pi][0] + (JPATH[pi + 1][0] - JPATH[pi][0]) * pf, JPATH[pi][1] + (JPATH[pi + 1][1] - JPATH[pi][1]) * pf];
      var size = narrow ? Math.min(W * 0.8, H * 0.3) : Math.min(W * 0.42, H * 0.72);
      var box = narrow ? [Math.round((W - size) / 2), Math.round(H * 0.43), Math.round(size), Math.round(size)] : [Math.round(W * 0.52), Math.round((H - size) / 2), Math.round(size), Math.round(size)];
      if (a5 > 0) {
        var jv = { s: 3.2 / size }; jv.cx = -(box[0] + size / 2 - W / 2) * jv.s; jv.cy = (box[1] + size / 2 - H / 2) * jv.s;
        ctx.save(); ctx.fillStyle = rgb(bg, a5); ctx.fillRect(box[0], box[1], box[2], box[3]); ctx.restore();
        paint(field(jv, 160, c, q, box), { dark: dark, step: 1, lineA: 0.4, fillA: 0.14, alpha: a5, glowMax: 160 });
        var inside = stays(c);
        ctx.save(); ctx.globalAlpha = a5; ctx.strokeStyle = rgb(fg, 0.25); ctx.strokeRect(box[0] + 0.5, box[1] + 0.5, box[2], box[3]);
        var cx = X(v, c[0]), cy = Y(v, c[1]); dot(cx, cy, 4.5, rgb(CORAL));
        ctx.setLineDash([2, 4]); ctx.strokeStyle = rgb(CORAL, 0.6); ctx.beginPath(); ctx.moveTo(cx, cy);
        if (narrow) ctx.lineTo(box[0] + size / 2, box[1]); else ctx.lineTo(box[0], box[1] + size / 2);
        ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = rgb(fg); ctx.font = '11px ' + MONO;
        ctx.fillText('JULIA SET FOR c', box[0] + 12, box[1] + 20);
        ctx.fillText(inside ? 'connected · one piece' : 'Cantor dust · endless pieces', box[0] + 12, box[1] + size - 14);
        ctx.restore();
        counter = 'c = ' + fmt(c); st = [['c', fmt(c)], ['In the Mandelbrot set?', inside ? 'yes' : 'no']];
      }
    }
    // 7. the spine: where z settles for each real c, aligned under the set
    if (t >= 0.90) {
      // the diagram draws fully on paper; only after it is complete does the page go dark,
      // the diagram fades and the whole set returns, glowing, as the lab arrives
      var out = ease(seg(t, 0.955, 0.99));
      var a6 = seg(t, 0.9089, 0.9222) * (1 - out), axis = Y(v, 0);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, axis + (1 - sp + out) * H); ctx.clip();
      paint(field(v, 256, null, q), { dark: dark, step: 1, lineA: 0.3, fillA: 0.1 }); ctx.restore();
      var top = axis + 24, bot = H - (narrow ? 250 : 120), rev = seg(t, 0.9133, 0.94), cmin = 0.25 - 2.25 * rev;
      ctx.save(); ctx.globalAlpha = a6; ctx.fillStyle = rgb(bg); ctx.fillRect(X(v, -2), top, X(v, 0.25) - X(v, -2), bot - top);
      ctx.fillStyle = rgb(fg, 0.6);
      var colStep = full ? 0.5 : 1;
      for (var px = X(v, -2); px <= X(v, 0.25); px += colStep) {
        var cr = v.cx + (px - W / 2) * v.s; if (cr < cmin) continue;
        var z = 0, k2;
        for (k2 = 0; k2 < 300; k2++) z = z * z + cr;
        for (k2 = 0; k2 < 90; k2++) { z = z * z + cr; ctx.fillRect(px, top + (1 - (z + 2) / 4) * (bot - top) * 0.98, 1, 1); }
      }
      ctx.strokeStyle = rgb(fg, 0.25); ctx.strokeRect(X(v, -2), top, X(v, 0.25) - X(v, -2), bot - top);
      [[-0.75, '2'], [-1.25, '4'], [-1.3681, '8'], [-1.4012, 'chaos']].forEach(function (p, i) {
        if (p[0] < cmin) return;
        var x = X(v, p[0]);
        ctx.save(); ctx.setLineDash([2, 4]); ctx.strokeStyle = rgb(CORAL, 0.7); ctx.beginPath(); ctx.moveTo(x, axis); ctx.lineTo(x, bot); ctx.stroke(); ctx.restore();
        ctx.fillStyle = rgb(CORAL); ctx.font = '11px ' + MONO; ctx.fillText(p[1], x + 4, bot + 15 + (i % 2) * 13);
      });
      ctx.fillStyle = rgb(fg, 0.6); ctx.font = '11px ' + MONO; ctx.fillText('WHERE z SETTLES, FOR EACH c ON THE SPINE', X(v, -2) + 10, top + 18);
      ctx.restore();
      counter = 'δ = 4.6692…'; st = [['Period doubling', '2 → 4 → 8 → ∞'], ['Feigenbaum δ', '4.6692…'], ['Onset of chaos', 'c ≈ −1.4012']];
    }

    if (!inLab) {
      ui.chap.textContent = ch === 0 && t < 0.04 ? 'Fractals & Chaos' : CH[ch].name;
      ui.counter.textContent = counter;
      ui.prog.style.width = (t * 100).toFixed(2) + '%';
    }
    if (ui.cap.textContent !== CH[ch].cap) ui.cap.textContent = CH[ch].cap;
    stats(st);
  }

  // ---------- scroll ----------
  function progress() {
    var r = root.getBoundingClientRect(), span = root.offsetHeight - window.innerHeight;
    return span > 0 ? toT(cl(-r.top / span, 0, 1)) : 0;
  }
  // Scroll fraction p -> story time t. The first 80% of the scroll covers t 0..0.9;
  // the last 20% is the spine, so the diagram can finish on paper before it darkens.
  var PK = 0.8;
  function toT(p) { return p < PK ? p / PK * 0.9 : 0.9 + (p - PK) / (1 - PK) * 0.1; }
  function toP(t) { return t < 0.9 ? t / 0.9 * PK : PK + (t - 0.9) / 0.1 * (1 - PK); }
  var raf = 0, idle = 0, visible = true, inLab = false;
  // The header stays put; once the lab fills most of the screen it speaks for the lab.
  var labSec = document.getElementById('lab');
  function checkLab() {
    if (!labSec) return;
    var r = labSec.getBoundingClientRect(), now = r.top < window.innerHeight * 0.45;
    if (now === inLab) return;
    inLab = now; document.body.classList.toggle('in-lab', inLab);
    if (inLab) {
      ui.hud.style.color = '';
      ui.chap.textContent = 'The lab';
      var z = document.getElementById('statZoom'); ui.counter.textContent = 'zoom ' + (z ? z.textContent : '');
      ui.prog.style.width = '100%';
    } else { last = -1; draw(false); }
  }
  window.addEventListener('scroll', checkLab, { passive: true });
  function onScroll() {
    T = progress();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(function () { draw(false); });
    clearTimeout(idle);
    idle = setTimeout(function () { last = -1; draw(true); }, 180);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', resize);
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }, { threshold: 0 });
    io.observe(root);
  }
  // gentle ambience: hero Julia turns, engraving grain "boils" a few times a second
  var lastSeed = 0, lastHero = 0;
  function ambient(now) {
    requestAnimationFrame(ambient);
    if (!visible || reduceMotion || document.hidden) return;
    var t = window.__t != null ? window.__t : T;
    if (t < 0.12) { if (now - lastHero > 90) { lastHero = now; heroPhase = now * 0.00012; draw(false); } }
    else if (t >= 0.56 && t < 0.77 && now - lastSeed > 160 && window.FractalEngrave && window.FractalEngrave.available()) { seed = (seed + 1.618) % 97; lastSeed = now; last = -1; draw(false); }
  }

  // ---------- narrated story tour ----------
  // Scroll glides through each chapter at the pace of its narration
  // (audio/story-0N.mp3 when recorded; otherwise reading pace, silently).
  var NARRATION = window.FRACTAL_NARRATION || [];
  var tour = { on: false, i: 0, audio: null, start: 0, dur: 0, raf: 0 };
  function scrollToT(t) {
    var span = root.offsetHeight - window.innerHeight;
    window.scrollTo({ top: root.offsetTop + toP(t) * span, behavior: 'instant' });
  }
  function ambientApi(fn) { try { if (window.FractalAmbient && window.FractalAmbient[fn]) window.FractalAmbient[fn](); } catch (e) {} }
  function playChapter(i) {
    if (!tour.on) return;
    if (i >= CH.length) { finishTour(); return; }
    tour.i = i;
    var words = (NARRATION[i] && NARRATION[i].text || CH[i].cap).split(/\s+/).length;
    tour.dur = words / 2.55 + 1.5;
    if (tour.audio) { tour.audio.pause(); tour.audio = null; }
    var au = new Audio('audio/story-0' + (i + 1) + '.mp3');
    tour.audio = au;
    au.addEventListener('loadedmetadata', function () { if (tour.audio === au && isFinite(au.duration)) { tour.dur = au.duration + 1.2; } });
    au.addEventListener('ended', function () { if (tour.audio === au) setTimeout(function () { if (tour.on && tour.i === i) playChapter(i + 1); }, 1200); });
    au.addEventListener('error', function () { if (tour.audio === au) tour.audio = null; });
    au.play().catch(function () {});
    if (i === 0) ambientApi('start'); else ambientApi('duck');
    tour.start = performance.now();
  }
  function tourFrame(now) {
    if (!tour.on) return;
    tour.raf = requestAnimationFrame(tourFrame);
    var ch = CH[tour.i], k = cl((now - tour.start) / 1000 / tour.dur, 0, 1);
    scrollToT(ch.a + (Math.min(ch.b, 1) - ch.a) * k);
    if (k >= 1 && !tour.audio) playChapter(tour.i + 1);
  }
  function startTour() {
    tour.on = true; document.body.classList.add('story-touring'); ui.play.setAttribute('aria-pressed', 'true');
    ui.play.querySelector('span').textContent = 'Stop the tour';
    playChapter(0); tour.raf = requestAnimationFrame(tourFrame);
  }
  function stopTour() {
    if (!tour.on) return;
    tour.on = false; cancelAnimationFrame(tour.raf);
    if (tour.audio) { tour.audio.pause(); tour.audio = null; }
    document.body.classList.remove('story-touring'); ui.play.setAttribute('aria-pressed', 'false');
    ui.play.querySelector('span').textContent = 'Narrated tour';
    ambientApi('fadeOut');
  }
  function finishTour() {
    stopTour();
    var lab = document.getElementById('lab');
    if (lab) lab.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  ui.play.addEventListener('click', function () { if (tour.on) stopTour(); else startTour(); });
  // taking the wheel stops the tour
  ['wheel', 'touchstart', 'keydown'].forEach(function (ev) {
    window.addEventListener(ev, function (e) { if (tour.on && !(e.target && e.target.closest && e.target.closest('#storyPlay'))) stopTour(); }, { passive: true });
  });

  window.FractalStory = {
    redraw: function () { last = -1; draw(true); },
    chapters: CH, scrollToT: scrollToT, startTour: startTour, stopTour: stopTour
  };
  function boot() {
    resize(); T = progress(); draw(true); checkLab();
    requestAnimationFrame(ambient);
    // warm the overview field while the reader is still on the title
    var warm = function () { field(overview(), 200, null, 1); field(overview(), 200, null, 2); };
    if (window.requestIdleCallback) requestIdleCallback(warm, { timeout: 1500 }); else setTimeout(warm, 400);
  }
  boot();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { last = -1; draw(true); });
})();
