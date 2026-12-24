# Live visualiser

Audio-reactive visuals for live music, shown on a fine-line old tube TV. It listens through a microphone and responds to what is played. Static site, no build step. Installable to the Home Screen and works offline after the first visit.

Channels (keys 1 to 5, or the knob and buttons on the TV):

1. Rings: geometric rings
2. Sand: Chladni-style sand, 13 patterns, invert for ink on parchment
3. Game: a line-art runner that gets faster the louder you play
4. Vis: classic music-player visualisers (spectrum, scope, radial, plasma, tunnel)
5. Cozy: a flickering Edison desk lamp in line art that lights up with sound

The MENU dial opens the menu, the x closes it. Other keys: T frame on or off, P power, N next pattern, I invert (Rings and Sand), F fullscreen, D demo signal, Space hides the panel.

Files: `index.html` (page and TV cabinet), `analysis.js` (audio analysis), `scenes.js` (Rings and Sand), `retro.js` (Game, Vis, Cozy), `tv.js` (CRT screen), `app.js` (controls), `sw.js` (offline cache). `test*.js` are the analysis tests, run with `node test.js`.
