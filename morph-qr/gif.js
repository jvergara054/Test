/* Minimal animated GIF writer: median-cut palette + LZW. No dependencies. */
(function (global) {
  'use strict';

  /* Build a palette of up to 256 colors from RGBA sample frames. */
  function buildPalette(samples) {
    var counts = new Uint32Array(32768);
    var sumR = new Float64Array(32768), sumG = new Float64Array(32768), sumB = new Float64Array(32768);
    samples.forEach(function (px) {
      for (var i = 0; i < px.length; i += 4) {
        var k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
        counts[k]++; sumR[k] += px[i]; sumG[k] += px[i + 1]; sumB[k] += px[i + 2];
      }
    });
    var used = [];
    for (var k = 0; k < 32768; k++) if (counts[k]) used.push(k);

    function makeBox(keys) {
      var lo = [31, 31, 31], hi = [0, 0, 0], n = 0;
      keys.forEach(function (k) {
        var c = [k >> 10, (k >> 5) & 31, k & 31];
        for (var a = 0; a < 3; a++) { if (c[a] < lo[a]) lo[a] = c[a]; if (c[a] > hi[a]) hi[a] = c[a]; }
        n += counts[k];
      });
      var axis = 0, range = 0;
      for (var a = 0; a < 3; a++) if (hi[a] - lo[a] > range) { range = hi[a] - lo[a]; axis = a; }
      return { keys: keys, n: n, axis: axis, range: range };
    }

    var boxes = [makeBox(used)];
    while (boxes.length < 256) {
      var best = -1, score = 0;
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (b.keys.length > 1 && b.n * (b.range + 1) > score) { score = b.n * (b.range + 1); best = i; }
      }
      if (best < 0) break;
      var box = boxes[best], shift = [10, 5, 0][box.axis];
      box.keys.sort(function (p, q) { return ((p >> shift) & 31) - ((q >> shift) & 31); });
      var half = box.n / 2, acc = 0, cut = 1;
      for (var j = 0; j < box.keys.length - 1; j++) {
        acc += counts[box.keys[j]];
        cut = j + 1;
        if (acc >= half) break;
      }
      boxes.splice(best, 1, makeBox(box.keys.slice(0, cut)), makeBox(box.keys.slice(cut)));
    }

    var palette = new Uint8Array(768);
    var cache = new Int16Array(32768).fill(-1);
    boxes.forEach(function (b, idx) {
      var r = 0, g = 0, bl = 0;
      b.keys.forEach(function (k) { r += sumR[k]; g += sumG[k]; bl += sumB[k]; cache[k] = idx; });
      palette[idx * 3] = Math.round(r / b.n);
      palette[idx * 3 + 1] = Math.round(g / b.n);
      palette[idx * 3 + 2] = Math.round(bl / b.n);
    });
    var size = boxes.length;

    function nearest(r, g, b) {
      var bestI = 0, bestD = Infinity;
      for (var i = 0; i < size; i++) {
        var dr = palette[i * 3] - r, dg = palette[i * 3 + 1] - g, db = palette[i * 3 + 2] - b;
        var d = dr * dr + dg * dg + db * db;
        if (d < bestD) { bestD = d; bestI = i; }
      }
      return bestI;
    }

    /* Map an RGBA frame to palette indices. */
    function index(px) {
      var out = new Uint8Array(px.length >> 2);
      for (var i = 0, o = 0; i < px.length; i += 4, o++) {
        var k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
        var c = cache[k];
        if (c < 0) c = cache[k] = nearest(px[i], px[i + 1], px[i + 2]);
        out[o] = c;
      }
      return out;
    }

    return { palette: palette, index: index };
  }

  function GifWriter(width, height, palette) {
    this.w = width; this.h = height;
    this.bytes = [];
    var b = this.bytes;
    'GIF89a'.split('').forEach(function (ch) { b.push(ch.charCodeAt(0)); });
    b.push(width & 255, width >> 8, height & 255, height >> 8, 0xF7, 0, 0);
    for (var i = 0; i < 768; i++) b.push(palette[i]);
    // Loop forever.
    b.push(0x21, 0xFF, 0x0B);
    'NETSCAPE2.0'.split('').forEach(function (ch) { b.push(ch.charCodeAt(0)); });
    b.push(3, 1, 0, 0, 0);
  }

  GifWriter.prototype.addFrame = function (indices, delayMs) {
    var b = this.bytes, cs = Math.max(2, Math.round(delayMs / 10));
    b.push(0x21, 0xF9, 4, 0x04, cs & 255, cs >> 8, 0, 0);
    b.push(0x2C, 0, 0, 0, 0, this.w & 255, this.w >> 8, this.h & 255, this.h >> 8, 0);
    b.push(8);
    lzw(indices, b);
    b.push(0);
  };

  GifWriter.prototype.finish = function () {
    this.bytes.push(0x3B);
    return new Uint8Array(this.bytes);
  };

  function lzw(pixels, out) {
    var CLEAR = 256, EOI = 257;
    var codeSize = 9, next = 258;
    var dict = new Map();
    var acc = 0, bits = 0;
    var block = [];

    function emit(code) {
      acc |= code << bits; bits += codeSize;
      while (bits >= 8) {
        block.push(acc & 255); acc >>>= 8; bits -= 8;
        if (block.length === 255) { out.push(255); for (var i = 0; i < 255; i++) out.push(block[i]); block.length = 0; }
      }
    }

    emit(CLEAR);
    var prefix = pixels[0];
    for (var i = 1; i < pixels.length; i++) {
      var k = pixels[i], key = (prefix << 8) | k, hit = dict.get(key);
      if (hit !== undefined) { prefix = hit; continue; }
      emit(prefix);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(CLEAR); dict.clear(); next = 258; codeSize = 9;
      }
      prefix = k;
    }
    emit(prefix);
    emit(EOI);
    if (bits > 0) block.push(acc & 255);
    if (block.length) { out.push(block.length); for (var j = 0; j < block.length; j++) out.push(block[j]); }
  }

  global.MorphGif = { buildPalette: buildPalette, GifWriter: GifWriter };
})(window);
