# Testing report

## Automated (`node --import tsx --test tests/*.test.ts`, 14 tests)

- Hand mesh, both sides: single connected surface, no holes, normalised weights, every bone used.
- Fingers share skin only in the web space next to the knuckles.
- Every pose, plus 3000 random orientations: wrist bend and forearm twist within limits, wrist stays attached.
- Physics: city determinism, landing, swing rope length and momentum, climb and vault, zip, ceiling crawl, two minutes of random play checking for clipping (a small tolerance is allowed).
- Rooms: private rooms hidden, late join, teleport rejection, resume, expiry.
- Real WebSocket server with two clients: join, snapshots, disconnect, health check.

## Browser (headless Chromium, software WebGL)

- Hand poses screenshotted: a first-person contact sheet of all 18 library poses, plus extra angles for some.
- In game: menu, high swing, street level, wall grip, desktop two-player view, phone-sized touch layout, Vietnamese menu, portrait rotate prompt.
- Two browsers over the HTTP relay: room join and matching remote position.
- Static Netlify bundle + WebSocket server: deep link, join by code, disconnect removal, no console errors.
- Scene load at 1400 m view distance with shadows: about 390 draw calls and 2 million triangles.

Scripts: `qa/shoot.mjs` (after `npx vite build -c qa/vite.config.ts`), `qa/game.mjs`, `qa/static.mjs`. They expect Playwright in `/tmp/qa` or a `PLAYWRIGHT` path.

## Not verified

- **Frame rate on real hardware.** The test machine had no GPU (1–3 FPS in software), so performance and the preset recommendations are untuned.
- **Real phones and iOS Safari.** Touch and portrait were emulated. Real multitouch, orientation lock and fullscreen were not tried.
- **Audio** was never listened to.
- **Feel** of swinging, camera and animation blending in real time: only physics tests and still frames.
- Layout editor dragging, suit switching in a live match, reconnect after a dropped network in a browser.
- Deployment on actual Netlify/Render accounts.

## Known limitations

- Visual quality is a stylised browser game, well short of a AAA title. Facades are procedural shaders; up close, windows are flat.
- Animation is procedural (pose targets and code cycles), not motion capture. Remote and menu characters are simpler than the first-person arms.
- Custom box collision instead of Rapier. Roof domes, cones, cables, water towers and trees have no collision.
- Streaming is visibility culling by distance plus frustum culling. The city is generated at load. No occlusion culling or true mesh LOD.
- "Ambient occlusion" is height-based darkening; reflections are a sky environment map.
- The server validates movement speed and bounds but does not simulate physics, so it is not cheat-proof. No player-to-player collision or combat; punching only kicks up dust.
- No pedestrians; traffic is decorative and passes through the player.
- Weather and time of day are per player, not synchronised.
- The HTTP relay needs a single server instance.
