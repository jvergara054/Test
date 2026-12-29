/* Morph QR engine: builds the patterns and draws any moment of the animation.
   No interface code. The host passes E = { state, model, image }:
     state  { shape, fg, bg, motion, tint, imageUse, hold, morph }
     model  the object returned by makeModel()
     image  an <img> to use as fill or logo, or null
   The page must contain the #goo SVG filter for the fast liquid path (it falls back without it). */
window.createMorphEngine = function (E) {
  'use strict';

  var QUIET = 4;                 // quiet-zone modules on each side
  var $ = function (id) { return document.getElementById(id); };
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function ease(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function useLogo() { return !!E.image && E.state.imageUse === 'logo'; }
  function useFill() { return !!E.image && E.state.imageUse === 'fill'; }

  /* entries: [{ url, label, mask? }]. Every pattern is forced to the same QR version so the grid
     stays the same size and only the modules change. Throws if a link is too long. */
  function makeModel(entries, ecl) {
    var version = 1;
    entries.forEach(function (e) {
      version = Math.max(version, QRCode.create(e.url, { errorCorrectionLevel: ecl }).version);
    });
    var frames = entries.map(function (e) {
      var q = QRCode.create(e.url, { errorCorrectionLevel: ecl, version: version, maskPattern: e.mask });
      return { mods: q.modules.data, url: e.url, label: e.label };
    });
    var n = version * 4 + 17;
    return { n: n, version: version, frames: frames, reserved: reservedMap(n) };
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

  function geometry(W, n, caption) {
    var c = Math.floor(W / (n + QUIET * 2));
    var q = c * n, o = Math.round((W - q) / 2);
    var capH = caption ? Math.round(W * 0.12) : 0;
    return { W: W, H: W + capH, c: c, q: q, o: o, capH: capH };
  }

  /* On/off amount for every module while morphing from frame a to b at time t (0..1). */
  function moduleValues(a, b, t) {
    var n = E.model.n, A = E.model.frames[a].mods, B = E.model.frames[b].mods, res = E.model.reserved;
    var v = new Float32Array(n * n);
    var d = delays(n, E.state.motion), spread = E.state.motion === 'melt' ? 0 : E.state.motion === 'liquid' ? 0.45 : 0.6;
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
    if (!E.model.plans) E.model.plans = {};
    if (E.model.plans[key]) return E.model.plans[key];
    var n = E.model.n, A = E.model.frames[a].mods, B = E.model.frames[b].mods, res = E.model.reserved;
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
    return (E.model.plans[key] = { delay: delay, sx: sx, sy: sy, seed: seed });
  }

  function liquidField(a, b, t) {
    var n = E.model.n, A = E.model.frames[a].mods, B = E.model.frames[b].mods, res = E.model.reserved;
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
    var n = E.model.n, c = g.c, o = g.o, shape = E.state.shape, p = new Path2D();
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
    var cover = E.state.shape === 'dots' ? 0.8 : 1;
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
    oc.fillStyle = E.state.fg;
    oc.fillRect(0, 0, g.W, g.W);
    if (useFill()) {
      oc.globalCompositeOperation = 'source-atop';
      oc.globalAlpha = 1 - E.state.tint / 100;
      drawImageFit(oc, E.image, g.o, g.o, g.q, g.q, true);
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
      ctx.fillStyle = E.state.fg;
      ctx.fillRect(g.o, g.o, g.q, g.q);
      ctx.globalAlpha = 1 - E.state.tint / 100;
      drawImageFit(ctx, E.image, g.o, g.o, g.q, g.q, true);
      ctx.restore();
    } else {
      ctx.fillStyle = E.state.fg;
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
    var n = E.model.n;
    ctx.globalAlpha = 1;
    ctx.fillStyle = E.state.bg;
    ctx.fillRect(0, 0, g.W, g.H);

    var path = null;
    if (E.state.motion === 'liquid' && t > 0 && t < 1) drawLiquid(ctx, g, liquidField(a, b, t), t);
    else path = buildPath(moduleValues(a, b, t), g);
    if (path) inkPath(ctx, g, path);

    if (useLogo()) {
      var k = logoCells(n), s = g.o + ((n - k) / 2) * g.c, size = k * g.c, pad = g.c * 0.6;
      ctx.save();
      var clip = new Path2D();
      clip.roundRect(s + pad, s + pad, size - pad * 2, size - pad * 2, E.state.shape === 'square' ? 0 : g.c);
      ctx.clip(clip);
      drawImageFit(ctx, E.image, s + pad, s + pad, size - pad * 2, size - pad * 2, false);
      ctx.restore();
    }

    if (caption && g.capH) {
      var la = E.model.frames[a].label, lb = E.model.frames[b].label;
      ctx.fillStyle = E.state.fg;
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
    var N = E.model.frames.length;
    if (N < 2) return { a: 0, b: 0, t: 0, pos: 0, total: 1 };
    var seg = E.state.hold + E.state.morph, total = N * seg;
    var pos = ((time % total) + total) % total;
    var k = Math.min(N - 1, Math.floor(pos / seg)), local = pos - k * seg;
    if (local < E.state.hold) return { a: k, b: k, t: 0, pos: pos, total: total };
    return { a: k, b: (k + 1) % N, t: (local - E.state.hold) / E.state.morph, pos: pos, total: total };
  }

  return {
    makeModel: makeModel, geometry: geometry, drawCode: drawCode, locate: locate,
    useLogo: useLogo, useFill: useFill, clamp01: clamp01, ease: ease,
    noFilter: function (on) { forceNoFilter = on; }
  };
};
