/* Morph QR: animated QR codes that morph between valid patterns. */
(function () {
  'use strict';

  var STORE_KEY = 'morphqr.v1';
  var QUIET = 4;                 // quiet-zone modules on each side
  var MAX_DESTS = 6;
  var PRESETS = [
    { name: 'Ink', fg: '#14162b', bg: '#ffffff' },
    { name: 'Ultramarine', fg: '#2a1fd6', bg: '#f3f1ff' },
    { name: 'Forest', fg: '#0f4d3a', bg: '#f1f7ee' },
    { name: 'Oxblood', fg: '#7a1230', bg: '#fff3ee' },
    { name: 'Plum', fg: '#4a1a6b', bg: '#fbf0ff' }
  ];
  var DEFAULTS = {
    mode: 'multi',
    url: 'https://example.com',
    variants: 4,
    frames: [
      { label: 'Main site', url: 'https://example.com' },
      { label: '20% off code', url: 'https://example.com/discount' },
      { label: 'Join the list', url: 'https://example.com/signup' }
    ],
    shape: 'rounded',
    fg: '#14162b',
    bg: '#ffffff',
    image: null,
    imageName: '',
    imageUse: 'fill',
    tint: 45,
    motion: 'liquid',
    hold: 2.5,
    morph: 2.4,
    size: 480,
    caption: true,
    ver: 2
  };

  var state = JSON.parse(JSON.stringify(DEFAULTS));
  var model = null;            // { n, version, frames: [{ mods, url, label }] }
  var imageEl = null;
  var clock = 0;               // seconds into the loop
  var playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var lastTick = 0;
  var lastDrawKey = '';
  var scanResults = [];
  var busy = false;
  var downloadsCap = null;
  var resultBlob = null, resultName = '', resultUrl = '';

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), stageCtx = stage.getContext('2d');

  /* ---------- helpers ---------- */

  function normalizeUrl(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
    return s;
  }
  function shortUrl(u) { return u.replace(/^https?:\/\//i, '').replace(/\/$/, ''); }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function ease(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function luminance(hex) {
    var c = [1, 3, 5].map(function (i) {
      var v = parseInt(hex.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function useLogo() { return !!imageEl && state.imageUse === 'logo'; }
  function useFill() { return !!imageEl && state.imageUse === 'fill'; }
  function useCaption() { return state.mode === 'multi' && state.caption; }

  /* ---------- QR model ---------- */

  function buildModel() {
    var ecl = useLogo() ? 'H' : 'M';
    var entries;
    if (state.mode === 'same') {
      var u = normalizeUrl(state.url);
      $('url').setAttribute('aria-invalid', u ? 'false' : 'true');
      $('urlError').hidden = !!u;
      if (!u) return;
      var best = QRCode.create(u, { errorCorrectionLevel: ecl }).maskPattern;
      var masks = [best];
      for (var m = 0; m < 8; m++) if (m !== best) masks.push(m);
      entries = masks.slice(0, state.variants).map(function (mask, i) {
        return { url: u, label: 'Pattern ' + (i + 1), mask: mask };
      });
    } else {
      entries = [];
      state.frames.forEach(function (f, i) {
        var fu = normalizeUrl(f.url);
        var input = $('dest-url-' + i);
        if (input) input.setAttribute('aria-invalid', fu ? 'false' : 'true');
        if (fu) entries.push({ url: fu, label: f.label.trim() || 'Destination ' + (i + 1) });
      });
      if (!entries.length) return;
    }

    try {
      var version = 1;
      entries.forEach(function (e) {
        version = Math.max(version, QRCode.create(e.url, { errorCorrectionLevel: ecl }).version);
      });
      var frames = entries.map(function (e) {
        var q = QRCode.create(e.url, { errorCorrectionLevel: ecl, version: version, maskPattern: e.mask });
        return { mods: q.modules.data, url: e.url, label: e.label };
      });
      var n = version * 4 + 17;
      model = { n: n, version: version, frames: frames, reserved: reservedMap(n) };
    } catch (err) {
      $('advice').textContent = 'That link is too long for a QR code. Use a shorter link.';
      return;
    }
    scanResults = [];
    lastDrawKey = '';
    buildStrip();
    buildTrack();
    scheduleScanTest();
  }

  /* Cells drawn specially (finder patterns) or left empty (logo pad). */
  function reservedMap(n) {
    var r = new Uint8Array(n * n);
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      if ((x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7)) r[y * n + x] = 1;
    }
    if (useLogo()) {
      var k = logoCells(n), s = (n - k) / 2;
      for (var yy = s; yy < s + k; yy++) for (var xx = s; xx < s + k; xx++) r[yy * n + xx] = 2;
    }
    return r;
  }
  function logoCells(n) {
    var k = Math.round(n * 0.26);
    if (k % 2 === 0) k += 1;     // n is odd, so an odd pad stays centered on the grid
    return k;
  }

  var delayCache = {};
  function delays(n, motion) {
    var key = n + motion;
    if (delayCache[key]) return delayCache[key];
    var d = new Float32Array(n * n), c = (n - 1) / 2, maxD = Math.sqrt(2) * c;
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var v = 0;
      if (motion === 'ripple' || motion === 'liquid') v = Math.sqrt((x - c) * (x - c) + (y - c) * (y - c)) / maxD;
      else if (motion === 'sweep') v = (x + y) / (2 * (n - 1));
      else if (motion === 'scatter') { var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; v = h - Math.floor(h); }
      d[y * n + x] = v;
    }
    return (delayCache[key] = d);
  }

  /* ---------- drawing ---------- */

  function geometry(W, n, caption) {
    var c = Math.floor(W / (n + QUIET * 2));
    var q = c * n, o = Math.round((W - q) / 2);
    var capH = caption ? Math.round(W * 0.12) : 0;
    return { W: W, H: W + capH, c: c, q: q, o: o, capH: capH };
  }

  /* On/off amount for every module while morphing from frame a to b at time t (0..1). */
  function moduleValues(a, b, t) {
    var n = model.n, A = model.frames[a].mods, B = model.frames[b].mods, res = model.reserved;
    var v = new Float32Array(n * n);
    var d = delays(n, state.motion), spread = state.motion === 'melt' ? 0 : state.motion === 'liquid' ? 0.45 : 0.6;
    for (var i = 0; i < v.length; i++) {
      if (res[i]) continue;
      if (t <= 0 || A[i] === B[i]) { v[i] = A[i]; continue; }
      var p = ease(clamp01((t - d[i] * spread) / (1 - spread)));
      v[i] = A[i] ? 1 - p : p;
    }
    return v;
  }

  /* ----- organic motion for the liquid style -----
     Instead of every module resizing in place on a tidy ring, each change is planned once:
     a module that appears flows out of a filled neighbor, one that disappears drains into a
     neighbor, and the order follows a soft noise field so regions move in irregular waves. */
  function hash2(x, y, seed) {
    var h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return h - Math.floor(h);
  }
  function smoothNoise(x, y, seed) {
    var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  var NEIGHBORS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  function liquidPlan(a, b) {
    var key = a + '>' + b;
    if (!model.plans) model.plans = {};
    if (model.plans[key]) return model.plans[key];
    var n = model.n, A = model.frames[a].mods, B = model.frames[b].mods, res = model.reserved;
    var seed = a * 7 + b * 13 + 1;
    var delay = new Float32Array(n * n), sx = new Int8Array(n * n), sy = new Int8Array(n * n);
    function on(M, x, y) { return x >= 0 && y >= 0 && x < n && y < n && !res[y * n + x] && M[y * n + x]; }
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var i = y * n + x;
      // Broad regions with a little finer variation. Neighbors start at nearly the same time, so nothing flickers.
      delay[i] = clamp01(0.8 * smoothNoise(x / 7, y / 7, seed) + 0.2 * smoothNoise(x / 3.2, y / 3.2, seed + 9));
      if (res[i] || A[i] === B[i]) continue;
      // Appearing modules come from a neighbor that is filled now; vanishing ones go to a neighbor filled afterwards.
      var from = A[i] ? B : A, other = A[i] ? A : B, steady = [];
      for (var k = 0; k < 4; k++) {
        var nx = x + NEIGHBORS[k][0], ny = y + NEIGHBORS[k][1];
        if (!on(from, nx, ny)) continue;
        if (on(other, nx, ny)) steady.push(k);
      }
      var pool = steady;   // only neighbors that stay filled, so a moving module is always hidden where it starts or ends
      if (pool.length) {
        var pick = NEIGHBORS[pool[Math.floor(hash2(x, y, seed + 5) * pool.length) % pool.length]];
        sx[i] = pick[0]; sy[i] = pick[1];
      }
    }
    return (model.plans[key] = { delay: delay, sx: sx, sy: sy, seed: seed });
  }

  function liquidField(a, b, t) {
    var n = model.n, A = model.frames[a].mods, B = model.frames[b].mods, res = model.reserved;
    var plan = liquidPlan(a, b), spread = 0.45;
    var tm = clamp01((t - 0.16) / 0.68);                    // modules only change while the pattern is molten
    var v = new Float32Array(n * n), dx = new Float32Array(n * n), dy = new Float32Array(n * n);
    // A slow sway through the whole pattern while it is in motion; it fades to nothing at both ends.
    var st = Math.sin(Math.PI * t), swell = 0.24 * st * st, ph = plan.seed * 1.7, TAU = Math.PI * 2;
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var i = y * n + x;
      if (res[i]) continue;
      var wx = swell * Math.sin(TAU * (y / 13 + x / 31 + t * 0.3) + ph), wy = swell * Math.cos(TAU * (x / 12 - y / 29 - t * 0.25) + ph);
      if (A[i] === B[i]) {
        if (A[i]) { v[i] = 1; dx[i] = wx; dy[i] = wy; }
        continue;
      }
      var p = clamp01((tm - plan.delay[i] * spread) / (1 - spread));
      var e = 0.5 - 0.5 * Math.cos(Math.PI * p);            // gentle start and stop
      var linked = plan.sx[i] !== 0 || plan.sy[i] !== 0;
      if (B[i]) {                                           // appearing
        if (p <= 0) continue;
        v[i] = linked ? 0.55 + 0.45 * e : Math.sqrt(e);     // area grows evenly, so the ink does not dip mid-change
        dx[i] = wx + plan.sx[i] * (1 - e); dy[i] = wy + plan.sy[i] * (1 - e);
      } else {                                              // disappearing
        if (p >= 1) continue;
        v[i] = linked ? 1 - 0.45 * e : Math.sqrt(1 - e);
        dx[i] = wx + plan.sx[i] * e; dy[i] = wy + plan.sy[i] * e;
      }
    }
    return { v: v, dx: dx, dy: dy };
  }

  function buildPath(v, g, parts, off) {
    var n = model.n, c = g.c, o = g.o, shape = state.shape, p = new Path2D();
    function at(x, y) { return x < 0 || y < 0 || x >= n || y >= n ? 0 : v[y * n + x]; }
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var val = parts === 'finders' ? 0 : v[y * n + x];
      if (val < 0.02) continue;
      var side = c * val, x0 = o + x * c + (c - side) / 2, y0 = o + y * c + (c - side) / 2;
      if (off) { x0 += off.dx[y * n + x] * c; y0 += off.dy[y * n + x] * c; }
      if (shape === 'square') {
        p.rect(x0, y0, side, side);
      } else if (shape === 'dots') {
        var r = side * 0.46, cx = x0 + side / 2, cy = y0 + side / 2;
        p.moveTo(cx + r, cy); p.arc(cx, cy, r, 0, Math.PI * 2);
      } else {
        // A corner is round unless a neighbor on either adjoining side is filled.
        var up = Math.min(1, at(x, y - 1)), rt = Math.min(1, at(x + 1, y)), dn = Math.min(1, at(x, y + 1)), lf = Math.min(1, at(x - 1, y)), R = side / 2;
        val = Math.min(1, val);
        var tl = R * (1 - val * Math.max(up, lf)), tr = R * (1 - val * Math.max(up, rt));
        var br = R * (1 - val * Math.max(dn, rt)), bl = R * (1 - val * Math.max(dn, lf));
        if (tl + tr + br + bl < 0.05) p.rect(x0, y0, side, side);
        else p.roundRect(x0, y0, side, side, [tl, tr, br, bl]);
      }
    }
    // Finder patterns: outer ring (7 cells), gap (5), center (3). Filled with the even-odd rule.
    (parts === 'modules' ? [] : [[0, 0], [n - 7, 0], [0, n - 7]]).forEach(function (f) {
      var fx = o + f[0] * c, fy = o + f[1] * c;
      if (shape === 'square') {
        p.rect(fx, fy, 7 * c, 7 * c); p.rect(fx + c, fy + c, 5 * c, 5 * c); p.rect(fx + 2 * c, fy + 2 * c, 3 * c, 3 * c);
      } else if (shape === 'rounded') {
        p.roundRect(fx, fy, 7 * c, 7 * c, 2 * c); p.roundRect(fx + c, fy + c, 5 * c, 5 * c, 1.1 * c);
        p.roundRect(fx + 2 * c, fy + 2 * c, 3 * c, 3 * c, 0.9 * c);
      } else {
        p.roundRect(fx, fy, 7 * c, 7 * c, 2.6 * c); p.roundRect(fx + c, fy + c, 5 * c, 5 * c, 1.7 * c);
        p.moveTo(fx + 5 * c, fy + 3.5 * c); p.arc(fx + 3.5 * c, fy + 3.5 * c, 1.5 * c, 0, Math.PI * 2);
      }
    });
    return p;
  }

  /* Can this browser run the whole liquid effect as one canvas filter? Then no pixels are read back and frames stay cheap. */
  var gooOK = null;
  function gooSupported() {
    if (gooOK !== null) return gooOK;
    gooOK = false;
    try {
      var cv = document.createElement('canvas'); cv.width = cv.height = 4;
      var x = cv.getContext('2d');
      if (typeof x.filter !== 'string' || !$('gooBlur')) return false;
      setGoo(0, 0, 0.5, 0.25, 0.25, 20, 0.25);
      x.filter = 'url(#goo)';
      x.fillStyle = 'rgba(0,0,0,0.5)';
      x.fillRect(0, 0, 4, 4);
      gooOK = x.getImageData(1, 1, 1, 1).data[3] > 250;
    } catch (e) { gooOK = false; }
    return gooOK;
  }
  var gooSigmas = '';
  /* field = a0 * sharp + a1 * (narrow blur) + a2 * (wide blur), then cut to a hard edge at `cut`. */
  function setGoo(s1, s2, a0, a1, a2, gain, cut) {
    var key = s1.toFixed(3) + '/' + s2.toFixed(3);
    if (key !== gooSigmas) {
      $('gooBlur').setAttribute('stdDeviation', s1.toFixed(3));
      $('gooBlur2').setAttribute('stdDeviation', s2.toFixed(3));
      gooSigmas = key;
    }
    $('gooMix').setAttribute('k2', a1.toFixed(4));
    $('gooMix').setAttribute('k3', a0.toFixed(4));
    $('gooMix2').setAttribute('k2', a2.toFixed(4));
    $('gooCut').setAttribute('slope', gain.toFixed(4));
    $('gooCut').setAttribute('intercept', (0.5 - cut * gain).toFixed(4));
  }
  function smooth01(x) { x = clamp01(x); return x * x * (3 - 2 * x); }

  /* The liquid look: a blurred copy of the modules is mixed with the sharp one, then cut back to a hard
     edge, so neighbors pool together. The blur width never changes during a morph; only the mix does.
     (Changing the blur width frame by frame makes the outline step in tiny jerks.) At the start and
     end the mix and cut reproduce the sharp pattern exactly, so nothing pops when a pattern sets. */
  var maskCache = {}, edgeLut = null, forceNoFilter = false;
  var MIX0 = 0.45;
  function drawLiquid(ctx, g, field, t) {
    var v = field.v, fast = gooSupported() && !forceNoFilter;
    // On a high-resolution preview the blobs are drawn at half size and scaled up: a quarter of the work.
    var k = g.live && g.W >= 800 ? 0.5 : 1;
    var mw = Math.round(g.W * k);
    var key = mw + ':' + fast, m = maskCache[key];
    if (!m) {
      m = maskCache[key] = { cv: document.createElement('canvas'), tmp: document.createElement('canvas'), small: document.createElement('canvas') };
      m.cv.width = m.cv.height = m.tmp.width = m.tmp.height = mw;
      m.ctx = m.cv.getContext('2d', fast ? undefined : { willReadFrequently: true });
    }
    // Melt over the first third, stay molten through the middle, set over the last third.
    var amount = smooth01(t / 0.36) * smooth01((1 - t) / 0.36);
    var s1 = g.c * 0.5 * k, s2 = g.c * 0.95 * k;                  // narrow blur rounds corners, wide blur pools whole regions
    // Two stages, so sharp corners are never mixed with the wide blur (that looks ragged):
    // first the sharp modules hand over to the narrow blur, then the narrow blur to the wide one.
    var round = smooth01(amount / 0.4), deep = smooth01((amount - 0.3) / 0.7);
    var w = MIX0 + (1 - MIX0) * round;
    var a0 = 1 - w, a1 = w * (1 - deep), a2 = w * deep;
    // A slightly low cut keeps the amount of ink about even; it dips a little more while modules are mid-change.
    // Dots cover less of each cell than squares, so their cut sits lower to keep the ink even.
    var cover = state.shape === 'dots' ? 0.8 : 1;
    var cut = 0.5 - (0.5 - 0.41 * cover) * round - 0.06 * cover * Math.pow(Math.sin(Math.PI * clamp01((t - 0.16) / 0.68)), 2);
    var g0 = 1 / (1 - MIX0);
    var gain = g0 + (Math.max(6, (s1 + (s2 - s1) * deep) * 2.5) - g0) * round;
    var mc = m.ctx;
    mc.setTransform(1, 0, 0, 1, 0, 0);
    mc.globalCompositeOperation = 'source-over';
    mc.globalAlpha = 1;
    mc.clearRect(0, 0, mw, mw);
    mc.fillStyle = '#000';
    var modules = buildPath(v, g, 'modules', field);
    if (fast) {
      setGoo(s1, s2, a0, a1, a2, gain, cut);
      mc.setTransform(k, 0, 0, k, 0, 0);
      mc.filter = 'none';
      mc.filter = 'url(#goo)';
      mc.fill(modules, 'evenodd');
      mc.filter = 'none';
    } else {
      mc.globalCompositeOperation = 'lighter';
      if (typeof mc.filter === 'string' && !forceNoFilter) {
        mc.setTransform(k, 0, 0, k, 0, 0);
        [[s1, a1], [s2, a2]].forEach(function (b) {
          if (b[1] < 0.002) return;
          mc.globalAlpha = b[1];
          mc.filter = 'blur(' + b[0].toFixed(2) + 'px)';
          mc.fill(modules, 'evenodd');
        });
        mc.filter = 'none';
      } else {
        // No canvas blur in this browser: soften by scaling down and back up.
        var tc = m.tmp.getContext('2d'), sc = m.small.getContext('2d');
        tc.setTransform(1, 0, 0, 1, 0, 0);
        tc.clearRect(0, 0, mw, mw);
        tc.setTransform(k, 0, 0, k, 0, 0);
        tc.fill(modules, 'evenodd');
        mc.imageSmoothingQuality = 'high';
        [[s1, a1], [s2, a2]].forEach(function (b) {
          if (b[1] < 0.002) return;
          var sw = Math.max(8, Math.round(mw / Math.max(1, b[0] * 1.6)));
          m.small.width = sw; m.small.height = sw;
          sc.imageSmoothingQuality = 'high';
          sc.drawImage(m.tmp, 0, 0, mw, mw, 0, 0, sw, sw);
          mc.globalAlpha = b[1];
          mc.drawImage(m.small, 0, 0, sw, sw, 0, 0, mw, mw);
        });
      }
      mc.setTransform(k, 0, 0, k, 0, 0);
      mc.globalCompositeOperation = 'lighter';
      mc.globalAlpha = a0;
      mc.fill(modules, 'evenodd');
      mc.globalCompositeOperation = 'source-over';
      mc.globalAlpha = 1;
      if (!edgeLut) edgeLut = new Uint8ClampedArray(256);
      for (var i = 0; i < 256; i++) edgeLut[i] = 127.5 + (i - cut * 255) * gain;
      var img = mc.getImageData(0, 0, mw, mw), px = img.data;
      for (var j = 3; j < px.length; j += 4) px[j] = edgeLut[px[j]];
      mc.putImageData(img, 0, 0);
    }
    // For the first and last tenth of the morph, cross-fade between the exact sharp modules and the
    // liquid layer, so the pattern eases into and out of the effect with no visible switch.
    var xf = smooth01(t / 0.1) * smooth01((1 - t) / 0.1), out = m.cv, oc = mc, scale = k, ow = mw;
    if (xf < 1) {
      if (!m.full || m.full.width !== g.W) { m.full = document.createElement('canvas'); m.full.width = m.full.height = g.W; }
      out = m.full; oc = out.getContext('2d'); scale = 1; ow = g.W;
      oc.setTransform(1, 0, 0, 1, 0, 0);
      oc.globalCompositeOperation = 'source-over';
      oc.clearRect(0, 0, ow, ow);
      oc.imageSmoothingQuality = 'high';
      oc.globalAlpha = xf;
      oc.drawImage(m.cv, 0, 0, mw, mw, 0, 0, ow, ow);
      oc.globalCompositeOperation = 'lighter';
      oc.globalAlpha = 1 - xf;
      oc.fillStyle = '#000';
      oc.fill(modules, 'evenodd');
    }
    oc.setTransform(scale, 0, 0, scale, 0, 0);
    oc.globalAlpha = 1;
    oc.globalCompositeOperation = 'source-in';
    oc.fillStyle = state.fg;
    oc.fillRect(0, 0, g.W, g.W);
    if (useFill()) {
      oc.globalCompositeOperation = 'source-atop';
      oc.globalAlpha = 1 - state.tint / 100;
      drawImageFit(oc, imageEl, g.o, g.o, g.q, g.q, true);
    }
    oc.globalCompositeOperation = 'source-over';
    oc.globalAlpha = 1;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(out, 0, 0, ow, ow, 0, 0, g.W, g.W);
    // The corner markers never move, so they are drawn crisp on top.
    inkPath(ctx, g, buildPath(v, g, 'finders'));
  }

  /* Fill a path with the pattern color, or with the image when it is used as the fill. */
  function inkPath(ctx, g, path) {
    if (useFill()) {
      ctx.save();
      ctx.clip(path, 'evenodd');
      ctx.fillStyle = state.fg;
      ctx.fillRect(g.o, g.o, g.q, g.q);
      ctx.globalAlpha = 1 - state.tint / 100;
      drawImageFit(ctx, imageEl, g.o, g.o, g.q, g.q, true);
      ctx.restore();
    } else {
      ctx.fillStyle = state.fg;
      ctx.fill(path, 'evenodd');
    }
  }

  function drawImageFit(ctx, img, x, y, w, h, cover) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var s = cover ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
    var dw = iw * s, dh = ih * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  /* Draw one moment of the animation: frame a morphing to frame b at t (0 = a, 1 = b). */
  function drawCode(ctx, g, a, b, t, caption) {
    var n = model.n;
    ctx.globalAlpha = 1;
    ctx.fillStyle = state.bg;
    ctx.fillRect(0, 0, g.W, g.H);

    var path = null;
    if (state.motion === 'liquid' && t > 0 && t < 1) drawLiquid(ctx, g, liquidField(a, b, t), t);
    else path = buildPath(moduleValues(a, b, t), g);
    if (path) inkPath(ctx, g, path);

    if (useLogo()) {
      var k = logoCells(n), s = g.o + ((n - k) / 2) * g.c, size = k * g.c, pad = g.c * 0.6;
      ctx.save();
      var clip = new Path2D();
      clip.roundRect(s + pad, s + pad, size - pad * 2, size - pad * 2, state.shape === 'square' ? 0 : g.c);
      ctx.clip(clip);
      drawImageFit(ctx, imageEl, s + pad, s + pad, size - pad * 2, size - pad * 2, false);
      ctx.restore();
    }

    if (caption && g.capH) {
      var la = model.frames[a].label, lb = model.frames[b].label;
      ctx.fillStyle = state.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var px = Math.round(g.capH * 0.46);
      ctx.font = '700 ' + px + 'px "Bricolage Grotesque", "Arial Narrow", system-ui, sans-serif';
      var ty = g.W - g.o * 0.35 + g.capH / 2;
      var e = ease(clamp01(t));
      (la === lb ? [[la, 1]] : [[la, 1 - e], [lb, e]]).forEach(function (pair) {
        if (pair[1] <= 0.01) return;
        ctx.globalAlpha = pair[1];
        ctx.fillText(pair[0], g.W / 2, ty, g.W - g.o * 2);
      });
      ctx.globalAlpha = 1;
    }
  }

  /* Where in the loop a given time falls. */
  function locate(time) {
    var N = model.frames.length;
    if (N < 2) return { a: 0, b: 0, t: 0, pos: 0, total: 1 };
    var seg = state.hold + state.morph, total = N * seg;
    var pos = ((time % total) + total) % total;
    var k = Math.min(N - 1, Math.floor(pos / seg)), local = pos - k * seg;
    if (local < state.hold) return { a: k, b: k, t: 0, pos: pos, total: total };
    return { a: k, b: (k + 1) % N, t: (local - state.hold) / state.morph, pos: pos, total: total };
  }

  function renderStage(force) {
    if (!model) return;
    var loc = locate(clock);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.max(480, Math.min(960, Math.round((stage.clientWidth || 480) * dpr)));
    var g = geometry(W, model.n, useCaption());
    g.live = true;
    var key = W + ':' + loc.a + ':' + loc.b + ':' + loc.t.toFixed(4);
    if (!force && key === lastDrawKey) { movePlayhead(loc); return; }
    lastDrawKey = key;
    if (stage.width !== g.W || stage.height !== g.H) { stage.width = g.W; stage.height = g.H; }
    drawCode(stageCtx, g, loc.a, loc.b, loc.t, useCaption());
    movePlayhead(loc);
    updateNow(loc);
  }

  var nowKey = '';
  function updateNow(loc) {
    var holding = loc.t === 0, key = (holding ? 'h' : 'm') + loc.a + model.frames[loc.a].url + model.frames.length;
    if (key === nowKey) return;
    nowKey = key;
    var N = model.frames.length;
    $('now').dataset.state = holding ? 'hold' : 'morph';
    $('nowText').textContent = holding ? 'Scannable now, opens' : 'Morphing to the next pattern';
    $('nowUrl').textContent = holding ? shortUrl(model.frames[loc.a].url) : '';
    $('count').textContent = (loc.a + 1) + ' / ' + N;
    Array.prototype.forEach.call($('strip').querySelectorAll('.thumb'), function (el, i) {
      el.setAttribute('aria-current', i === loc.a ? 'true' : 'false');
    });
  }
  function movePlayhead(loc) {
    $('playhead').style.left = (loc.pos / loc.total * 100).toFixed(2) + '%';
  }

  function tick(now) {
    if (playing && !busy) clock += Math.min(0.1, (now - lastTick) / 1000);
    lastTick = now;
    if (!busy) renderStage(false);
    requestAnimationFrame(tick);
  }

  /* ---------- strip, track, scan test ---------- */

  function buildStrip() {
    var strip = $('strip');
    strip.textContent = '';
    model.frames.forEach(function (f, i) {
      var li = document.createElement('li'), btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'thumb';
      btn.title = 'Show this pattern';
      var cv = document.createElement('canvas');
      var g = geometry(180, model.n, false);
      cv.width = g.W; cv.height = g.H;
      drawCode(cv.getContext('2d'), g, i, i, 0, false);
      var label = document.createElement('span'); label.className = 't-label'; label.textContent = f.label;
      var url = document.createElement('span'); url.className = 't-url'; url.textContent = shortUrl(f.url);
      var badge = document.createElement('span'); badge.className = 'badge wait'; badge.textContent = 'Testing';
      btn.append(cv, label, url, badge);
      btn.addEventListener('click', function () {
        clock = i * (state.hold + state.morph) + 0.001;
        setPlaying(false);
        renderStage(true);
      });
      li.append(btn); strip.append(li);
    });
    nowKey = '';
  }

  function buildTrack() {
    var track = $('track');
    Array.prototype.slice.call(track.querySelectorAll('.seg')).forEach(function (el) { el.remove(); });
    var N = model.frames.length;
    for (var i = 0; i < N; i++) {
      var seg = document.createElement('span'); seg.className = 'seg';
      var h = document.createElement('span'); h.className = 'h'; h.style.flex = String(N < 2 ? 1 : state.hold);
      seg.append(h);
      if (N > 1) { var m = document.createElement('span'); m.className = 'm'; m.style.flex = String(state.morph); seg.append(m); }
      track.insertBefore(seg, $('playhead'));
    }
  }

  /* A light box blur, like a slightly soft phone camera. Without it the reader is stricter than real scanners. */
  function softFocus(px, w, h, r) {
    var tmp = new Uint8ClampedArray(px.length), win = r * 2 + 1;
    function pass(src, dst, len, lines, step, lineStep) {
      for (var l = 0; l < lines; l++) for (var ch = 0; ch < 3; ch++) {
        var base = l * lineStep + ch, sum = 0, i;
        for (i = -r; i <= r; i++) sum += src[base + Math.min(len - 1, Math.max(0, i)) * step];
        for (i = 0; i < len; i++) {
          dst[base + i * step] = sum / win;
          sum += src[base + Math.min(len - 1, i + r + 1) * step] - src[base + Math.max(0, i - r) * step];
        }
      }
    }
    pass(px, tmp, w, h, 4, w * 4);
    pass(tmp, px, h, w, w * 4, 4);
  }

  var scanTimer = 0;
  function scheduleScanTest() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(runScanTest, 250);
  }
  /* Decode every pattern with a real QR reader, so risky colors and images are caught before export. */
  function runScanTest() {
    if (!model || typeof jsQR !== 'function') return;
    var cv = document.createElement('canvas');
    var g = geometry(420, model.n, false);
    cv.width = g.W; cv.height = g.H;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    var badges = $('strip').querySelectorAll('.badge');
    var failed = 0;
    scanResults = model.frames.map(function (f, i) {
      drawCode(ctx, g, i, i, 0, false);
      var img = ctx.getImageData(0, 0, g.W, g.H), ok = false;
      softFocus(img.data, g.W, g.H, Math.max(1, Math.round(g.c * 0.25)));
      try {
        var res = jsQR(img.data, g.W, g.H, { inversionAttempts: 'attemptBoth' });
        ok = !!res && res.data === f.url;
      } catch (e) { ok = false; }
      if (badges[i]) {
        badges[i].className = 'badge ' + (ok ? 'ok' : 'bad');
        badges[i].textContent = ok ? 'Scans' : 'Hard to scan';
      }
      if (!ok) failed++;
      return ok;
    });
    var fgL = luminance(state.fg), bgL = luminance(state.bg);
    var ratio = (Math.max(fgL, bgL) + 0.05) / (Math.min(fgL, bgL) + 0.05);
    var tips = [];
    if (failed) tips.push(useFill()
      ? 'Some patterns failed the scan test. Blend the image further toward a dark pattern color.'
      : 'Some patterns failed the scan test. Use a darker pattern on a lighter background.');
    else if (ratio < 3) tips.push('Pattern and background are close in tone. Phone cameras may struggle in poor light.');
    if (!failed && fgL > bgL) tips.push('Light patterns on a dark background do not scan on every phone. Test before you print or post.');
    if (model.version > 10) tips.push('This link is long, so the code is dense. A shorter link scans from further away.');
    $('advice').textContent = tips.join(' ');
  }

  /* ---------- controls ---------- */

  function setPlaying(on) {
    playing = on;
    $('playBtn').textContent = on ? 'Pause' : 'Play';
    $('playBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function buildDests() {
    var list = $('dests');
    list.textContent = '';
    state.frames.forEach(function (f, i) {
      var li = document.createElement('li'); li.className = 'dest';
      var num = document.createElement('span'); num.className = 'n'; num.textContent = String(i + 1);
      var label = document.createElement('input');
      label.type = 'text'; label.id = 'dest-label-' + i; label.className = 'label-input'; label.value = f.label;
      label.placeholder = 'Label'; label.maxLength = 28; label.setAttribute('aria-label', 'Label for destination ' + (i + 1));
      var url = document.createElement('input');
      url.type = 'url'; url.id = 'dest-url-' + i; url.className = 'url-input'; url.value = f.url;
      url.placeholder = 'https://your-site.com/page'; url.spellcheck = false; url.autocomplete = 'off';
      url.setAttribute('aria-label', 'Link for destination ' + (i + 1));
      var rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'btn ghost rm'; rm.textContent = 'Remove';
      rm.setAttribute('aria-label', 'Remove destination ' + (i + 1));
      rm.disabled = state.frames.length <= 2;
      label.addEventListener('input', function () { state.frames[i].label = label.value; changed(true); });
      url.addEventListener('input', function () { state.frames[i].url = url.value; changed(true); });
      rm.addEventListener('click', function () { state.frames.splice(i, 1); buildDests(); changed(true); });
      li.append(num, label, url, rm);
      list.append(li);
    });
    $('addDest').disabled = state.frames.length >= MAX_DESTS;
  }

  function syncControls() {
    $('mode-' + state.mode).checked = true;
    $('url').value = state.url;
    $('variants').value = state.variants;
    $('shape-' + state.shape).checked = true;
    $('fg').value = state.fg; $('bg').value = state.bg;
    $('image-' + state.imageUse).checked = true;
    $('tint').value = state.tint;
    $('motion').value = state.motion;
    $('hold').value = state.hold; $('morph').value = state.morph;
    $('size').value = String(state.size);
    $('caption').checked = state.caption;
    buildDests();
    syncVisibility();
  }

  function syncVisibility() {
    $('sameFields').hidden = state.mode !== 'same';
    $('multiFields').hidden = state.mode !== 'multi';
    $('captionField').hidden = state.mode !== 'multi';
    $('imageOptions').hidden = !state.image;
    $('imageRemove').hidden = !state.image;
    $('imageName').textContent = state.image ? (state.imageName || 'Image added') : 'No image';
    $('tintField').hidden = state.imageUse !== 'fill';
    $('variantsOut').textContent = String(state.variants);
    $('tintOut').textContent = state.tint + '%';
    $('holdOut').textContent = Number(state.hold).toFixed(1) + ' s';
    $('morphOut').textContent = Number(state.morph).toFixed(1) + ' s';
  }

  var rebuildTimer = 0;
  /* Called after any state change. rebuild = the QR data or layout changed. */
  function changed(rebuild) {
    syncVisibility();
    persist();
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(function () {
      if (rebuild) buildModel();
      else if (model) { buildStrip(); buildTrack(); scheduleScanTest(); }
      lastDrawKey = '';
      renderStage(true);
    }, rebuild ? 120 : 0);
  }

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ }
  }

  function loadImage(dataUrl, done) {
    if (!dataUrl) { imageEl = null; done && done(); return; }
    var img = new Image();
    img.onload = function () { imageEl = img; done && done(); };
    img.onerror = function () { imageEl = null; state.image = null; done && done(); };
    img.src = dataUrl;
  }

  /* Shrink an uploaded image so it stays small enough to keep with the settings. */
  function readImageFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 640, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.naturalWidth * s));
        cv.height = Math.max(1, Math.round(img.naturalHeight * s));
        var ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        var px = ctx.getImageData(0, 0, cv.width, cv.height).data, alpha = false;
        for (var i = 3; i < px.length; i += 4) if (px[i] < 250) { alpha = true; break; }
        state.image = alpha ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.86);
        state.imageName = file.name;
        if (alpha) state.imageUse = 'logo';
        $('image-' + state.imageUse).checked = true;
        loadImage(state.image, function () { changed(true); });
      };
      img.onerror = function () { $('imageName').textContent = 'That file could not be read as an image.'; };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function bind() {
    document.querySelectorAll('input[name="mode"]').forEach(function (el) {
      el.addEventListener('change', function () { state.mode = el.value; clock = 0; changed(true); });
    });
    $('url').addEventListener('input', function () { state.url = $('url').value; changed(true); });
    $('variants').addEventListener('input', function () { state.variants = +$('variants').value; changed(true); });
    $('addDest').addEventListener('click', function () {
      if (state.frames.length >= MAX_DESTS) return;
      state.frames.push({ label: 'Destination ' + (state.frames.length + 1), url: '' });
      buildDests(); changed(true);
      $('dest-url-' + (state.frames.length - 1)).focus();
    });
    document.querySelectorAll('input[name="shape"]').forEach(function (el) {
      el.addEventListener('change', function () { state.shape = el.value; changed(false); });
    });
    $('fg').addEventListener('input', function () { state.fg = $('fg').value; changed(false); });
    $('bg').addEventListener('input', function () { state.bg = $('bg').value; changed(false); });
    PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'swatch'; b.title = p.name;
      b.setAttribute('aria-label', p.name + ' colors');
      b.style.background = 'linear-gradient(135deg, ' + p.fg + ' 0 50%, ' + p.bg + ' 50% 100%)';
      b.addEventListener('click', function () {
        state.fg = p.fg; state.bg = p.bg; $('fg').value = p.fg; $('bg').value = p.bg; changed(false);
      });
      $('presets').append(b);
    });
    $('imageFile').addEventListener('change', function () {
      var f = $('imageFile').files[0];
      if (f) readImageFile(f);
      $('imageFile').value = '';
    });
    $('imageRemove').addEventListener('click', function () {
      state.image = null; state.imageName = ''; imageEl = null; changed(true);
    });
    document.querySelectorAll('input[name="imageUse"]').forEach(function (el) {
      el.addEventListener('change', function () { state.imageUse = el.value; changed(true); });
    });
    $('tint').addEventListener('input', function () { state.tint = +$('tint').value; changed(false); });
    $('motion').addEventListener('change', function () { state.motion = $('motion').value; changed(false); });
    $('hold').addEventListener('input', function () { state.hold = +$('hold').value; changed(false); });
    $('morph').addEventListener('input', function () { state.morph = +$('morph').value; changed(false); });
    $('size').addEventListener('change', function () { state.size = +$('size').value; persist(); });
    $('caption').addEventListener('change', function () { state.caption = $('caption').checked; changed(false); });
    $('playBtn').addEventListener('click', function () { setPlaying(!playing); });
    $('panel').addEventListener('submit', function (e) { e.preventDefault(); });
    $('exportGif').addEventListener('click', exportGif);
    $('exportVideo').addEventListener('click', exportVideo);
    $('exportPng').addEventListener('click', exportPng);
    $('saveBtn').addEventListener('click', onSave);
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) $('exportVideo').hidden = true;
  }

  /* ---------- export ---------- */

  function setBusy(on, text) {
    busy = on;
    ['exportGif', 'exportVideo', 'exportPng'].forEach(function (id) { $(id).disabled = on; });
    $('progress').hidden = !on && !text;
    $('progress').textContent = text || '';
    if (!on) { lastDrawKey = ''; }
  }
  function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function fileStem() {
    var host = shortUrl(model.frames[0].url).split(/[/?#]/)[0].replace(/[^a-z0-9.-]/gi, '');
    return 'morph-qr-' + (host || 'code');
  }
  function formatBytes(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }

  function showResult(blob, name, kind, note) {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultBlob = blob; resultName = name; resultUrl = URL.createObjectURL(blob);
    var media = $('resultMedia');
    media.textContent = '';
    var el;
    if (kind === 'video') {
      el = document.createElement('video');
      el.muted = true; el.loop = true; el.autoplay = true; el.playsInline = true; el.controls = true;
    } else {
      el = document.createElement('img');
      el.alt = 'Exported QR code';
    }
    el.src = resultUrl;
    media.append(el);
    $('resultMeta').textContent = name + ' · ' + formatBytes(blob.size);
    $('saveBtn').href = resultUrl;
    $('saveBtn').setAttribute('download', name);
    $('saveNote').textContent = note || '';
    $('result').hidden = false;
    $('result').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function onSave(e) {
    if (!resultBlob) { e.preventDefault(); return; }
    if (downloadsCap) {
      e.preventDefault();
      downloadsCap.save({ filename: resultName, data: resultBlob }).then(function () {
        $('saveNote').textContent = 'Saved.';
      }, function (err) {
        if (err && err.code === 'declined') return;
        $('saveNote').textContent = 'The file could not be saved from this view. Press and hold, or right-click, the preview to save it.';
      });
    } else if (window.claude) {
      // Inside a Claude page without the save capability, plain downloads are blocked.
      $('saveNote').textContent = 'If nothing downloads, press and hold, or right-click, the preview to save it.';
    }
  }

  async function exportGif() {
    if (!model || busy) return;
    setBusy(true, 'Drawing frames…');
    try {
      var N = model.frames.length, cap = useCaption();
      var g = geometry(state.size, model.n, cap);
      var cv = document.createElement('canvas'); cv.width = g.W; cv.height = g.H;
      var ctx = cv.getContext('2d', { willReadFrequently: true });
      var steps = Math.max(2, Math.round(state.morph * 1000 / 40)), stepMs = 40;   // 25 frames a second
      var plan = [];
      for (var k = 0; k < N; k++) {
        plan.push({ a: k, b: k, t: 0, ms: N < 2 ? 1000 : state.hold * 1000 });
        if (N > 1) for (var j = 1; j < steps; j++) plan.push({ a: k, b: (k + 1) % N, t: j / steps, ms: stepMs });
      }
      function grab(f) { drawCode(ctx, g, f.a, f.b, f.t, cap); return ctx.getImageData(0, 0, g.W, g.H).data; }

      var samples = [];
      for (var s = 0; s < N; s++) {
        samples.push(grab({ a: s, b: s, t: 0 }));
        if (N > 1) samples.push(grab({ a: s, b: (s + 1) % N, t: 0.5 }));
      }
      var pal = MorphGif.buildPalette(samples);
      samples = null;
      var gif = new MorphGif.GifWriter(g.W, g.H, pal.palette);
      for (var i = 0; i < plan.length; i++) {
        gif.addFrame(pal.index(grab(plan[i])), plan[i].ms);
        if (i % 4 === 0) { $('progress').textContent = 'Encoding GIF… ' + Math.round(i / plan.length * 100) + '%'; await pause(); }
      }
      var blob = new Blob([gif.finish()], { type: 'image/gif' });
      setBusy(false, '');
      showResult(blob, fileStem() + '.gif', 'image', 'The GIF loops forever. Show it on a screen: a site, a slide, a social post or a display.');
    } catch (err) {
      setBusy(false, 'The GIF could not be made. Try a smaller size.');
    }
  }

  function exportVideo() {
    if (!model || busy) return;
    var types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    var mime = types.filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0];
    if (!mime) { $('progress').hidden = false; $('progress').textContent = 'This browser cannot record video. Use the GIF instead.'; return; }
    var N = model.frames.length, cap = useCaption();
    var g = geometry(state.size, model.n, cap);
    var cv = document.createElement('canvas'); cv.width = g.W; cv.height = g.H + (g.H % 2);
    var ctx = cv.getContext('2d');
    var total = N < 2 ? 2 : N * (state.hold + state.morph);
    var chunks = [], rec;
    try {
      rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime, videoBitsPerSecond: 5e6 });
    } catch (err) {
      $('progress').hidden = false; $('progress').textContent = 'This browser cannot record video. Use the GIF instead.'; return;
    }
    setBusy(true, 'Recording one full loop…');
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = function () {
      var ext = mime.indexOf('mp4') > -1 ? 'mp4' : 'webm';
      var blob = new Blob(chunks, { type: mime.split(';')[0] });
      setBusy(false, '');
      showResult(blob, fileStem() + '.' + ext, 'video', 'One full loop. Set it to repeat wherever you play it.');
    };
    var start = 0;
    function frame(now) {
      if (!start) { start = now; rec.start(); }
      var el = (now - start) / 1000, loc = locate(Math.min(el, total - 0.001));
      ctx.fillStyle = state.bg; ctx.fillRect(0, 0, cv.width, cv.height);
      drawCode(ctx, g, loc.a, loc.b, loc.t, cap);
      $('progress').textContent = 'Recording one full loop… ' + Math.min(100, Math.round(el / total * 100)) + '%';
      if (el < total) requestAnimationFrame(frame);
      else rec.stop();
    }
    requestAnimationFrame(frame);
  }

  function exportPng() {
    if (!model || busy) return;
    var loc = locate(clock), cap = useCaption();
    var g = geometry(Math.max(state.size, 720), model.n, cap);
    var cv = document.createElement('canvas'); cv.width = g.W; cv.height = g.H;
    drawCode(cv.getContext('2d'), g, loc.a, loc.a, 0, cap);
    cv.toBlob(function (blob) {
      if (!blob) return;
      showResult(blob, fileStem() + '-' + (loc.a + 1) + '.png', 'image', 'A still image of pattern ' + (loc.a + 1) + ', for print.');
    }, 'image/png');
  }

  /* ---------- boot ---------- */

  function adopt(saved) {
    if (!saved || typeof saved !== 'object') return;
    Object.keys(DEFAULTS).forEach(function (k) {
      if (saved[k] !== undefined && typeof saved[k] === typeof DEFAULTS[k] || (k === 'image' && typeof saved[k] === 'string')) state[k] = saved[k];
    });
    // Settings saved before the liquid motion was slowed down: bring the morph up to the pace it needs.
    if (saved.ver !== 2) { state.morph = Math.max(state.morph, DEFAULTS.morph); state.ver = 2; }
    if (!Array.isArray(state.frames) || state.frames.length < 2) state.frames = JSON.parse(JSON.stringify(DEFAULTS.frames));
    state.frames = state.frames.slice(0, MAX_DESTS).map(function (f) {
      return { label: String((f && f.label) || ''), url: String((f && f.url) || '') };
    });
  }

  function start(hot) {
    var saved = null;
    if (hot && hot.mode) saved = hot;
    else { try { saved = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { saved = null; } }
    adopt(saved);
    bind();
    syncControls();
    setPlaying(playing);
    loadImage(state.image, function () {
      buildModel();
      renderStage(true);
      requestAnimationFrame(function (t) { lastTick = t; requestAnimationFrame(tick); });
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { lastDrawKey = ''; });
    if (window.claude && window.claude.use) {
      window.claude.use('downloads').then(function (d) { downloadsCap = d; }, function () {});
    }
    if (window.claude && window.claude.hot && window.claude.hot.snapshot) {
      window.claude.hot.snapshot(function () { return state; });
    }
    // Test hook: lets automated checks render exact moments of the animation.
    window.__morphqr = {
      state: state,
      frames: function () { return model.frames.map(function (f) { return { url: f.url, label: f.label }; }); },
      scan: function () { return scanResults.slice(); },
      result: function () { return resultBlob; },
      noFilter: function (on) { forceNoFilter = on; },
      seek: function (s) { clock = s; playing = false; renderStage(true); }
    };
  }

  if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
  else start((window.claude && window.claude.hot && window.claude.hot.data) || {});
})();
