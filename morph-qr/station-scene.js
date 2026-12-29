/* Paints a New York subway platform for the ad mock-up: the view across the tracks from a side
   platform, modelled on a local stop on the Broadway line. Everything is drawn; no photo is used. */
window.paintStation = function (canvas) {
  'use strict';
  var W = 1920, H = 1080;
  canvas.width = W; canvas.height = H;
  var out = canvas.getContext('2d');

  // Repeatable randomness, so the scene looks the same on every visit.
  var seed = 20240216;
  function rnd() { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  function layer() { var c = document.createElement('canvas'); c.width = W; c.height = H; return c; }

  var LIGHTS = [[250, 650], [910, 1310], [1570, 1960]];   // fluorescent runs, x from..to
  var WALL_TOP = 150, WALL_BOTTOM = 628, EDGE = 768;      // far wall, platform edge

  /* ----- far side: ceiling, tiled wall, tracks, columns between the tracks ----- */
  var far = layer(), f = far.getContext('2d');

  // Ceiling: dark concrete with cross beams and conduit.
  var cg = f.createLinearGradient(0, 0, 0, WALL_TOP);
  cg.addColorStop(0, '#07080a'); cg.addColorStop(1, '#16181a');
  f.fillStyle = cg; f.fillRect(0, 0, W, WALL_TOP + 4);
  for (var bx = -60; bx < W; bx += 330) {
    f.fillStyle = '#0b0c0e'; f.fillRect(bx, 0, 46, WALL_TOP - 8);
    f.fillStyle = 'rgba(255,255,255,.05)'; f.fillRect(bx + 44, 0, 2, WALL_TOP - 8);
  }
  f.fillStyle = '#23262a'; f.fillRect(0, 96, W, 5); f.fillRect(0, 108, W, 3);

  // Wall: white glazed tile in running bond, brighter under the lights, grimy toward the track.
  for (var ty = WALL_TOP, row = 0; ty < WALL_BOTTOM; ty += 15, row++) {
    var depth = (ty - WALL_TOP) / (WALL_BOTTOM - WALL_TOP);
    for (var tx = row % 2 ? -15 : 0; tx < W; tx += 30) {
      var lit = 0;
      LIGHTS.forEach(function (L) { var cx = (L[0] + L[1]) / 2, d = Math.abs(tx - cx) / 520; lit = Math.max(lit, 1 - d); });
      var v = 150 + 62 * Math.max(0, lit) - 70 * depth * depth + (rnd() - 0.5) * 16;
      f.fillStyle = 'rgb(' + Math.round(v * 0.985) + ',' + Math.round(v) + ',' + Math.round(v * 0.94) + ')';
      f.fillRect(tx + 1, ty + 1, 28.4, 13.4);
    }
  }
  // Grout shows as the gaps; tint it.
  f.globalCompositeOperation = 'destination-over';
  f.fillStyle = '#6f736c'; f.fillRect(0, WALL_TOP, W, WALL_BOTTOM - WALL_TOP);
  f.globalCompositeOperation = 'source-over';

  // Water stains and soot.
  for (var s = 0; s < 46; s++) {
    var sx = rnd() * W, sw = 6 + rnd() * 30, sh = 80 + rnd() * 330;
    var sg = f.createLinearGradient(0, WALL_TOP + 60, 0, WALL_TOP + 60 + sh);
    sg.addColorStop(0, 'rgba(60,52,40,0)'); sg.addColorStop(0.3, 'rgba(60,52,40,' + (0.05 + rnd() * 0.1) + ')'); sg.addColorStop(1, 'rgba(60,52,40,0)');
    f.fillStyle = sg; f.fillRect(sx, WALL_TOP + 60, sw, sh);
  }

  // Mosaic frieze: a coloured band of small tesserae with a border, as on the 1910s stations.
  function mosaic(x, y, w, h, base, spread) {
    for (var my = y; my < y + h; my += 5) for (var mx = x; mx < x + w; mx += 5) {
      var j = (rnd() - 0.5) * spread;
      f.fillStyle = 'rgb(' + Math.round(base[0] + j) + ',' + Math.round(base[1] + j) + ',' + Math.round(base[2] + j) + ')';
      f.fillRect(mx, my, 4.3, 4.3);
    }
  }
  f.fillStyle = '#3d3a33'; f.fillRect(0, 196, W, 64);
  mosaic(0, 198, W, 10, [196, 164, 84], 34);
  mosaic(0, 210, W, 36, [38, 74, 110], 26);
  mosaic(0, 248, W, 10, [196, 164, 84], 34);
  for (var dx = 40; dx < W; dx += 160) { mosaic(dx, 218, 40, 20, [176, 62, 48], 30); mosaic(dx + 12, 223, 16, 10, [214, 196, 150], 24); }

  // Name tablets in mosaic.
  function tablet(x, y, w, h, text) {
    f.fillStyle = '#2c2a26'; f.fillRect(x - 6, y - 6, w + 12, h + 12);
    mosaic(x, y, w, h, [205, 190, 140], 30);
    mosaic(x + 10, y + 10, w - 20, h - 20, [150, 52, 40], 26);
    mosaic(x + 20, y + 20, w - 40, h - 40, [30, 62, 98], 24);
    f.fillStyle = '#ece6d4';
    f.font = '700 ' + Math.round(h * 0.4) + 'px Georgia, "Times New Roman", serif';
    f.textAlign = 'center'; f.textBaseline = 'middle';
    f.fillText(text, x + w / 2, y + h / 2 + 2, w - 70);
    // Break the lettering into tesserae.
    f.fillStyle = 'rgba(30,62,98,.55)';
    for (var gx = x + 20; gx < x + w - 20; gx += 5) f.fillRect(gx + 4.3, y + 20, 0.7, h - 40);
    for (var gy = y + 20; gy < y + h - 20; gy += 5) f.fillRect(x + 20, gy + 4.3, w - 40, 0.7);
  }
  tablet(1010, 318, 420, 120, '23RD STREET');
  tablet(-190, 318, 420, 120, '23RD STREET');

  // Light falling on the wall, and shadow under the ceiling.
  LIGHTS.forEach(function (L) {
    var cx = (L[0] + L[1]) / 2, g = f.createRadialGradient(cx, WALL_TOP, 20, cx, WALL_TOP + 60, 520);
    g.addColorStop(0, 'rgba(235,245,255,.22)'); g.addColorStop(1, 'rgba(235,245,255,0)');
    f.fillStyle = g; f.fillRect(cx - 560, WALL_TOP, 1120, WALL_BOTTOM - WALL_TOP);
  });
  var sh = f.createLinearGradient(0, WALL_TOP, 0, WALL_TOP + 50);
  sh.addColorStop(0, 'rgba(0,0,0,.6)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  f.fillStyle = sh; f.fillRect(0, WALL_TOP, W, 50);
  var low = f.createLinearGradient(0, WALL_BOTTOM - 150, 0, WALL_BOTTOM);
  low.addColorStop(0, 'rgba(10,10,8,0)'); low.addColorStop(1, 'rgba(10,10,8,.62)');
  f.fillStyle = low; f.fillRect(0, WALL_BOTTOM - 150, W, 150);

  // Track bed: ballast gloom, running rails, the covered third rail.
  var tg = f.createLinearGradient(0, WALL_BOTTOM, 0, EDGE);
  tg.addColorStop(0, '#0c0c0b'); tg.addColorStop(0.5, '#171512'); tg.addColorStop(1, '#070707');
  f.fillStyle = tg; f.fillRect(0, WALL_BOTTOM, W, EDGE - WALL_BOTTOM);
  for (var k = 0; k < 900; k++) { f.fillStyle = 'rgba(' + (60 + rnd() * 50) + ',' + (52 + rnd() * 40) + ',' + (40 + rnd() * 30) + ',.25)'; f.fillRect(rnd() * W, WALL_BOTTOM + 8 + rnd() * (EDGE - WALL_BOTTOM - 30), 2 + rnd() * 3, 1.5); }
  [[650, 0.5], [676, 0.6], [716, 0.75], [744, 0.9]].forEach(function (r) {
    f.fillStyle = 'rgba(150,158,165,' + r[1] * 0.75 + ')'; f.fillRect(0, r[0], W, 2.2);
    f.fillStyle = 'rgba(0,0,0,.7)'; f.fillRect(0, r[0] + 2.2, W, 3);
  });
  f.fillStyle = '#2b2620'; f.fillRect(0, 697, W, 7);
  f.fillStyle = 'rgba(190,170,120,.25)'; f.fillRect(0, 697, W, 1.5);

  // Steel columns between the two tracks: riveted I-beams, dark green-black.
  for (var cx2 = 96; cx2 < W; cx2 += 232) {
    var cw = 30;
    var col = f.createLinearGradient(cx2, 0, cx2 + cw, 0);
    col.addColorStop(0, '#0b0f0e'); col.addColorStop(0.25, '#1e2725'); col.addColorStop(0.5, '#101514'); col.addColorStop(1, '#070909');
    f.fillStyle = col; f.fillRect(cx2, 100, cw, 600);
    f.fillStyle = '#060808'; f.fillRect(cx2 - 5, 100, 5, 600); f.fillRect(cx2 + cw, 100, 5, 600);
    f.fillStyle = 'rgba(160,175,170,.16)'; f.fillRect(cx2 + 6, 100, 1.5, 600);
    for (var ry = 130; ry < 690; ry += 28) { f.fillStyle = 'rgba(170,185,180,.22)'; f.fillRect(cx2 - 3.5, ry, 2, 2); f.fillRect(cx2 + cw + 1.5, ry, 2, 2); }
    f.fillStyle = '#080a0a'; f.fillRect(cx2 - 12, 100, cw + 24, 16);          // cap plate
    f.fillStyle = '#4a4a46'; f.fillRect(cx2 - 14, 690, cw + 28, 12);          // concrete footing
    // Station plate on every other column.
    if (((cx2 - 96) / 232) % 2 === 1) {
      f.fillStyle = '#0a0a0a'; f.fillRect(cx2 + 2, 360, cw - 4, 62);
      f.fillStyle = '#e8e8e4'; f.font = '700 19px "Helvetica Neue", Helvetica, Arial, sans-serif'; f.textAlign = 'center'; f.textBaseline = 'middle';
      f.fillText('23', cx2 + cw / 2, 382); f.font = '700 12px "Helvetica Neue", Helvetica, Arial, sans-serif'; f.fillText('St', cx2 + cw / 2, 404);
    }
  }

  // Light fixtures with bloom.
  LIGHTS.forEach(function (L) {
    f.fillStyle = '#2a2d30'; f.fillRect(L[0] - 10, 112, L[1] - L[0] + 20, 12);
    var bl = f.createLinearGradient(0, 96, 0, 190);
    bl.addColorStop(0, 'rgba(220,235,255,0)'); bl.addColorStop(0.32, 'rgba(225,238,255,.5)'); bl.addColorStop(1, 'rgba(225,238,255,0)');
    f.fillStyle = bl; f.fillRect(L[0] - 60, 96, L[1] - L[0] + 120, 94);
    f.fillStyle = '#f6fbff'; f.fillRect(L[0], 124, L[1] - L[0], 7);
  });

  // Hanging direction sign: black, white rule, white lettering, route discs.
  f.fillStyle = '#3a3d40'; f.fillRect(1290, 100, 3, 52); f.fillRect(1690, 100, 3, 52);
  f.fillStyle = '#0b0b0c'; f.fillRect(1250, 150, 484, 74);
  f.fillStyle = '#f2f2f0'; f.fillRect(1250, 156, 484, 3);
  f.font = '700 27px "Helvetica Neue", Helvetica, Arial, sans-serif'; f.textAlign = 'left'; f.textBaseline = 'middle';
  f.fillText('Downtown & Brooklyn', 1378, 194);
  [['R', 1288], ['W', 1340]].forEach(function (b) {
    f.fillStyle = '#fccc0a'; f.beginPath(); f.arc(b[1], 193, 21, 0, Math.PI * 2); f.fill();
    f.fillStyle = '#111'; f.font = '700 26px "Helvetica Neue", Helvetica, Arial, sans-serif'; f.textAlign = 'center'; f.fillText(b[0], b[1], 195);
  });

  // The far side sits slightly out of focus, as it would behind a subject on the near platform.
  out.fillStyle = '#000'; out.fillRect(0, 0, W, H);
  if (typeof out.filter === 'string') { out.filter = 'blur(2.2px)'; out.drawImage(far, 0, 0); out.filter = 'none'; }
  else out.drawImage(far, 0, 0);

  /* ----- near side: platform edge, floor, the column beside the camera ----- */
  var n = out;

  // Rubbing board and the yellow tactile strip with its rows of domes.
  n.fillStyle = '#8f8a7c'; n.fillRect(0, EDGE - 4, W, 6);
  var yg = n.createLinearGradient(0, EDGE + 2, 0, EDGE + 58);
  yg.addColorStop(0, '#b98f12'); yg.addColorStop(0.4, '#e2b41c'); yg.addColorStop(1, '#c79a14');
  n.fillStyle = yg; n.fillRect(0, EDGE + 2, W, 56);
  for (var r2 = 0; r2 < 4; r2++) {
    var dy = EDGE + 10 + r2 * 13, step = 17 + r2 * 2.2, rad = 3 + r2 * 0.5;
    for (var ddx = (r2 % 2) * step / 2; ddx < W; ddx += step) {
      n.fillStyle = 'rgba(90,64,0,.5)'; n.beginPath(); n.ellipse(ddx + 1, dy + 1.6, rad, rad * 0.55, 0, 0, Math.PI * 2); n.fill();
      n.fillStyle = 'rgba(255,226,110,.85)'; n.beginPath(); n.ellipse(ddx, dy, rad, rad * 0.55, 0, 0, Math.PI * 2); n.fill();
    }
  }
  for (var w2 = 0; w2 < 70; w2++) { n.fillStyle = 'rgba(40,30,10,' + (0.08 + rnd() * 0.16) + ')'; n.beginPath(); n.ellipse(rnd() * W, EDGE + 8 + rnd() * 46, 10 + rnd() * 46, 3 + rnd() * 7, 0, 0, Math.PI * 2); n.fill(); }

  // Concrete floor: worn, speckled, stained with old gum, with joints running to a vanishing point.
  var FLOOR = EDGE + 58;
  var fg = n.createLinearGradient(0, FLOOR, 0, H);
  fg.addColorStop(0, '#5d564c'); fg.addColorStop(0.5, '#4a443c'); fg.addColorStop(1, '#2c2823');
  n.fillStyle = fg; n.fillRect(0, FLOOR, W, H - FLOOR);
  for (var p = 0; p < 16000; p++) {
    var py = FLOOR + Math.pow(rnd(), 0.8) * (H - FLOOR), sc = 0.6 + (py - FLOOR) / (H - FLOOR) * 1.8, tone = rnd() < 0.5 ? '20,18,15' : '150,142,128';
    n.fillStyle = 'rgba(' + tone + ',' + (0.05 + rnd() * 0.12) + ')'; n.fillRect(rnd() * W, py, sc * (1 + rnd() * 2), sc * 0.7);
  }
  for (var g2 = 0; g2 < 90; g2++) {
    var gy2 = FLOOR + 6 + rnd() * (H - FLOOR), gs = 0.5 + (gy2 - FLOOR) / (H - FLOOR) * 1.6;
    n.fillStyle = 'rgba(18,16,14,' + (0.25 + rnd() * 0.35) + ')'; n.beginPath(); n.ellipse(rnd() * W, gy2, gs * (5 + rnd() * 9), gs * (2 + rnd() * 3), rnd(), 0, Math.PI * 2); n.fill();
  }
  n.strokeStyle = 'rgba(15,13,11,.55)'; n.lineWidth = 2;
  for (var jx = -2400; jx <= 4400; jx += 400) { n.beginPath(); n.moveTo(960 + (jx - 960) * 0.36, FLOOR); n.lineTo(jx, H + 40); n.stroke(); }
  n.beginPath(); n.moveTo(0, FLOOR + 92); n.lineTo(W, FLOOR + 92); n.stroke();
  // Sheen from the lights on the worn concrete.
  LIGHTS.forEach(function (L) {
    var lx = (L[0] + L[1]) / 2, rg = n.createRadialGradient(lx, FLOOR + 40, 10, lx, FLOOR + 60, 420);
    rg.addColorStop(0, 'rgba(210,225,240,.13)'); rg.addColorStop(1, 'rgba(210,225,240,0)');
    n.save(); n.translate(0, FLOOR + 40); n.scale(1, 0.42); n.translate(0, -(FLOOR + 40)); n.fillStyle = rg; n.fillRect(lx - 520, FLOOR - 400, 1040, 1300); n.restore();
  });

  // The platform column beside the camera: a wide riveted I-beam in dark blue, with its black station band.
  var X = 118, CW = 104;
  var pc = n.createLinearGradient(X, 0, X + CW, 0);
  pc.addColorStop(0, '#0a1322'); pc.addColorStop(0.3, '#1c3152'); pc.addColorStop(0.55, '#12223b'); pc.addColorStop(1, '#070d18');
  n.fillStyle = pc; n.fillRect(X, 0, CW, 930);
  n.fillStyle = '#060b14'; n.fillRect(X - 16, 0, 16, 934); n.fillRect(X + CW, 0, 16, 934);
  n.fillStyle = 'rgba(140,175,225,.16)'; n.fillRect(X + 22, 0, 3, 930);
  for (var rv = 20; rv < 920; rv += 46) {
    n.fillStyle = 'rgba(150,185,235,.28)';
    n.beginPath(); n.arc(X - 8, rv, 3.2, 0, Math.PI * 2); n.arc(X + CW + 8, rv, 3.2, 0, Math.PI * 2); n.fill();
  }
  n.fillStyle = '#0a0a0b'; n.fillRect(X - 16, 300, CW + 32, 150);
  n.fillStyle = '#ecebe6'; n.fillRect(X - 16, 300, CW + 32, 5);
  n.font = '700 62px "Helvetica Neue", Helvetica, Arial, sans-serif'; n.textAlign = 'center'; n.textBaseline = 'middle';
  n.fillText('23', X + CW / 2, 366); n.font = '700 30px "Helvetica Neue", Helvetica, Arial, sans-serif'; n.fillText('St', X + CW / 2, 418);
  for (var ch = 0; ch < 60; ch++) { n.fillStyle = 'rgba(' + (rnd() < 0.5 ? '4,7,12' : '70,95,135') + ',' + (0.2 + rnd() * 0.3) + ')'; n.fillRect(X - 14 + rnd() * (CW + 28), 500 + rnd() * 420, 2 + rnd() * 9, 1 + rnd() * 5); }
  var cs = n.createRadialGradient(X + CW / 2, 934, 10, X + CW / 2, 934, 190);
  cs.addColorStop(0, 'rgba(0,0,0,.6)'); cs.addColorStop(1, 'rgba(0,0,0,0)');
  n.save(); n.translate(0, 934); n.scale(1, 0.22); n.translate(0, -934); n.fillStyle = cs; n.fillRect(X - 200, 700, 520, 470); n.restore();

  /* ----- camera: colour cast, vignette, grain ----- */
  n.globalCompositeOperation = 'multiply';
  n.fillStyle = 'rgb(226,236,228)'; n.fillRect(0, 0, W, H);       // the green of old fluorescent tubes
  n.globalCompositeOperation = 'source-over';
  var vg = n.createRadialGradient(W * 0.48, H * 0.52, H * 0.35, W * 0.5, H * 0.5, H * 1.05);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.62)');
  n.fillStyle = vg; n.fillRect(0, 0, W, H);
  var grain = n.getImageData(0, 0, W, H), d = grain.data;
  for (var i = 0; i < d.length; i += 4) { var nz = (rnd() - 0.5) * 22; d[i] += nz; d[i + 1] += nz; d[i + 2] += nz; }
  n.putImageData(grain, 0, 0);
};
