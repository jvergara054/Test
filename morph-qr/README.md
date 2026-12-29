# Morph QR

A maker for animated QR codes that morph between patterns. Everything runs in the browser; there is no build step and no server.

Open `index.html`, or serve the folder with any static host (GitHub Pages works).

## Modes

- **One destination** – every pattern encodes the same link. The patterns differ because each uses a different QR mask, so the code changes shape but always opens the same page.
- **A destination per pattern** – each pattern encodes its own link (main site, a discount page, a sign-up page). Whichever pattern is on screen when someone scans decides where they land.

All patterns are forced to the same QR version so the grid stays the same size and only the modules morph.

## Look

- Shapes: square, rounded (joined corners), dots.
- Pattern and background colors, with presets.
- An image, used either as a fill for the dark modules or as a center logo (the logo switches error correction to level H).

## Motion

Liquid (the pattern melts into large pooled blobs, changes while molten as ink flows between neighbors, then sets into the next pattern), ripple, sweep, scatter and melt. Each pattern holds still between morphs so it can be scanned.

## Scan test

Every pattern is decoded in the page with jsQR after each change. A pattern that cannot be read is flagged before export.

## Export

- GIF (loops forever), video (MP4 or WebM, one loop), PNG of the current pattern.

## Screen ad mock-up

`ad-mockup.html` shows the code running on a portrait ad screen in a drawn train station or mall, with a close-up, a frame-by-frame strip of one change, and the page each pattern opens. The brand and links in it are placeholders.

## Files

- `engine.js` – builds the patterns and draws any moment of the animation; shared by the app and the mock-up
- `ad-mockup.html`, `ad-mockup.js` – the screen ad mock-up
- `station-scene.js` – paints the New York subway platform behind the screen (drawn in code, not a photo)

- `app.js` – the maker's interface: settings, preview, scan test, export
- `gif.js` – small GIF encoder (median-cut palette + LZW)
- `vendor/qrcode.js` – [node-qrcode](https://github.com/soldair/node-qrcode) 1.5.1 browser build (MIT)
- `vendor/jsQR.js` – [jsQR](https://github.com/cozmo/jsQR) 1.4.0 (Apache-2.0)
