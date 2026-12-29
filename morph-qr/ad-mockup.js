/* Screen ad mock-up: runs the Morph QR engine inside a drawn station or mall scene. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var DESTS = [
    { label: 'The new scent', url: 'https://example.com/tidal' },
    { label: '20% off today', url: 'https://example.com/tidal/offer' },
    { label: 'A free sample', url: 'https://example.com/tidal/sample' }
  ];
  var state = { shape: 'rounded', fg: '#1b0b1f', bg: '#ffffff', motion: 'liquid', tint: 45, imageUse: 'fill', hold: 3, morph: 2.4 };
  var model = null;
  var engine = createMorphEngine({ state: state, get model() { return model; }, image: null });
  model = engine.makeModel(DESTS, 'M');

  var ad = $('adCode'), big = $('bigCode');
  var adCtx = ad.getContext('2d'), bigCtx = big.getContext('2d');
  var playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clock = 0, last = 0, drawnKey = '', shownOffer = -1, nowKey = '';

  function shortUrl(u) { return u.replace(/^https?:\/\//i, ''); }

  /* Static parts: offer lines on the ad, timeline, frame strip, destination list. */
  DESTS.forEach(function (d, i) {
    var s = document.createElement('span');
    s.textContent = d.label;
    $('offer').append(s);

    var unit = document.createElement('span'); unit.className = 'unit';
    var h = document.createElement('span'); h.className = 'seg-h'; h.style.flex = String(state.hold);
    var m = document.createElement('span'); m.className = 'seg-m'; m.style.flex = String(state.morph);
    unit.append(h, m);
    $('track').insertBefore(unit, $('playhead'));

    var li = document.createElement('li'), cv = document.createElement('canvas');
    var g = engine.geometry(200, model.n, false);
    cv.width = cv.height = g.W;
    engine.drawCode(cv.getContext('2d'), g, i, i, 0, false);
    var text = document.createElement('div'), b = document.createElement('b'), code = document.createElement('code');
    b.textContent = (i + 1) + '. ' + d.label;
    code.textContent = shortUrl(d.url);
    text.append(b, code);
    li.append(cv, text);
    $('dests').append(li);
  });

  var MOMENTS = [
    { t: 0, to: 0, name: 'Holds still', note: 'Scannable. Opens "' + DESTS[0].label + '".', still: true },
    { t: 0.2, to: 1, name: 'Softens', note: 'Corners round off and neighbours join.' },
    { t: 0.36, to: 1, name: 'Pools', note: 'Whole regions run together into blobs.' },
    { t: 0.55, to: 1, name: 'Flows', note: 'Ink moves to where the next pattern needs it.' },
    { t: 0.8, to: 1, name: 'Sets', note: 'Blobs tighten back toward a grid.' },
    { t: 0, to: 1, from: 1, name: 'Holds still', note: 'Scannable. Opens "' + DESTS[1].label + '".', still: true }
  ];
  MOMENTS.forEach(function (mo, i) {
    var li = document.createElement('li'), cv = document.createElement('canvas');
    if (mo.still) li.className = 'still';
    var g = engine.geometry(320, model.n, false);
    cv.width = cv.height = g.W;
    var a = mo.from === undefined ? 0 : mo.from;
    engine.drawCode(cv.getContext('2d'), g, a, mo.to, mo.t, false);
    var time = document.createElement('time'), b = document.createElement('b'), span = document.createElement('span');
    var secs = i === MOMENTS.length - 1 ? state.morph : mo.t * state.morph;
    time.textContent = (i === 0 ? '' : '+') + secs.toFixed(1) + ' s';
    b.textContent = mo.name;
    span.textContent = mo.note;
    li.append(cv, time, b, span);
    $('strip').append(li);
  });

  function render(force) {
    var loc = engine.locate(clock);
    var key = loc.a + ':' + loc.b + ':' + loc.t.toFixed(4);
    $('playhead').style.left = (loc.pos / loc.total * 100).toFixed(2) + '%';
    if (!force && key === drawnKey) return;
    drawnKey = key;

    var gBig = engine.geometry(big.width, model.n, false);
    engine.drawCode(bigCtx, gBig, loc.a, loc.b, loc.t, false);
    // The screen in the scene shows the same picture, scaled down.
    adCtx.imageSmoothingQuality = 'high';
    adCtx.drawImage(big, 0, 0, big.width, big.height, 0, 0, ad.width, ad.height);

    var showing = loc.t < 0.5 ? loc.a : loc.b;
    if (showing !== shownOffer) {
      shownOffer = showing;
      Array.prototype.forEach.call($('offer').children, function (el, i) { el.classList.toggle('on', i === showing); });
    }
    var holding = loc.t === 0, nk = (holding ? 'h' : 'm') + loc.a;
    if (nk !== nowKey) {
      nowKey = nk;
      $('now').dataset.state = holding ? 'hold' : 'morph';
      $('nowText').textContent = holding ? 'Scannable now, opens' : 'Changing to the next pattern';
      $('nowUrl').textContent = holding ? shortUrl(model.frames[loc.a].url) : '';
    }
  }

  function tick(now) {
    if (playing) clock += Math.min(0.1, (now - last) / 1000);
    last = now;
    render(false);
    requestAnimationFrame(tick);
  }

  function setPlaying(on) {
    playing = on;
    $('playBtn').textContent = on ? 'Pause' : 'Play';
    $('playBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  var hasPhoto = false;
  function setPlace(place) {
    $('scene').dataset.place = place;
    $('placeStation').setAttribute('aria-pressed', place === 'station' ? 'true' : 'false');
    $('placeMall').setAttribute('aria-pressed', place === 'mall' ? 'true' : 'false');
    $('placePhoto').setAttribute('aria-pressed', place === 'photo' ? 'true' : 'false');
    $('photoTools').hidden = place !== 'photo';
    $('ownPhoto').hidden = place !== 'photo' || !hasPhoto;
    $('scene').classList.toggle('no-photo', !hasPhoto);
    placeKiosk(place === 'photo');
  }
  /* In photo mode the sliders place the screen; the drawn scenes use their built-in position. */
  function placeKiosk(custom) {
    var s = $('scene').style;
    if (!custom) { s.removeProperty('--kx'); s.removeProperty('--ky'); s.removeProperty('--kh'); return; }
    s.setProperty('--kx', $('kX').value + '%');
    s.setProperty('--ky', $('kY').value + '%');
    s.setProperty('--kh', $('kSize').value + '%');
  }
  $('placePhoto').addEventListener('click', function () { setPlace('photo'); });
  ['kSize', 'kX', 'kY'].forEach(function (id) { $(id).addEventListener('input', function () { placeKiosk(true); }); });
  $('photoTools').addEventListener('submit', function (e) { e.preventDefault(); });
  $('photoFile').addEventListener('change', function () {
    var file = $('photoFile').files[0];
    if (!file) return;
    var img = $('ownPhoto'), old = img.src;
    img.onload = function () { hasPhoto = true; if (old && old.indexOf('blob:') === 0) URL.revokeObjectURL(old); setPlace('photo'); };
    img.onerror = function () { hasPhoto = false; setPlace('photo'); };
    img.src = URL.createObjectURL(file);
  });
  $('playBtn').addEventListener('click', function () { setPlaying(!playing); });
  $('placeStation').addEventListener('click', function () { setPlace('station'); });
  $('placeMall').addEventListener('click', function () { setPlace('mall'); });

  // Keep the chosen place and play state across page updates.
  paintStation($('stationArt'));

  var hot = window.claude && window.claude.hot;
  function start(saved) {
    if (saved && saved.place && saved.place !== 'photo') setPlace(saved.place);
    if (saved && saved.clock) clock = saved.clock;
    setPlaying(saved && saved.playing !== undefined ? saved.playing : playing);
    render(true);
    requestAnimationFrame(function (t) { last = t; requestAnimationFrame(tick); });
    if (hot && hot.snapshot) hot.snapshot(function () { return { place: $('scene').dataset.place, playing: playing, clock: clock }; });
  }
  window.__mock = { seek: function (s) { clock = s; setPlaying(false); render(true); } };
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
