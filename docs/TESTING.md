# Testing report

## Automated: `node --import tsx --test tests/*.test.ts` (60 tests, all passing)
Set `DATABASE_URL` to include the PostgreSQL test; it is skipped otherwise.

- **Existing:** hand mesh, arm poses, character rigs, physics, city incidents, rooms, real two-client WebSocket server.
- **Progression:** XP curve, thresholds and cap, point grants, duplicate reward keys, one-time finds, diminishing returns, skill prerequisites/level/points/reset, every skill has an effect, stat caps, forged profile rejection.
- **Movement:** air dash charges, wall launch, aerial recovery, Skyrush, locked abilities do nothing, landing classification.
- **Animation:** 30+ clips are replicated in multiplayer; sampled first-person frames keep wrists attached and within bend limits; third-person bone rotations stay finite.
- **Events:** lifecycle, wave caps, every alien class, Overlord stages, each boss mechanic, telegraph dodging, defeat, participation-based and single rewards, ability validation, revival, ring course.
- **Rooms and saves:** shared boss, forged messages ignored, late join, resume, private solo rooms, pause, server-chosen rally, unlocks surviving restart, file and PostgreSQL stores.

One assertion in `tests/city-multiplayer.test.ts` changed: the session XP is now the server profile total (which includes the civilian bonus), not the raw incident reward.

## Browser: headless Chromium with software WebGL
- Menu, play, character menu, unlock, stat upgrade, animation preview, Vietnamese, 844×390 touch layout.
- Animations and all four bosses, the mothership and an invasion viewed in game (screenshots).
- Real keys for air dash and Skyrush; falls producing normal, braced heavy and braced hero landings.
- Static build + WebSocket server + PostgreSQL with three browser clients: shared Architect fight (both heroes' damage on one health bar, identical state), late join, reload restoring XP, disconnect removal.

Screenshots in `docs/screenshots/` were staged with QA hooks (`?qa=1`): level and skills granted, clips frozen at a chosen instant, event timers skipped. They show rendering, not a played-through game.

## Not verified
- **Frame rate on real hardware.** The test machine rendered at about 2 FPS in software. Draw calls rose from about 120 (park) to 160 (first invasion wave).
- **Feel:** animation timing, camera motion, difficulty and XP pacing have not been judged in real-time play. Expect to tune boss health and damage.
- **Audio** was not listened to.
- **Real phones / iOS Safari.**
- **A boss fought to the end by browser clients.** Full fights, all stages and rewards are covered by simulation and room tests.
- **Netlify and Render deployment.** Not performed; only the builds and the server were run locally.

## Known limitations
- Animation is procedural keyframes, not motion capture. Visual quality is stylised, well short of AAA.
- Movement (including abilities) is simulated by the client. The server limits speed and validates combat, but a modified client could fake dashes, stamina, web fluid, positions within the speed limit, and therefore ring courses and finds.
- Police squads and emergency crews are simple: police fire stun shots that cannot finish an alien; medics and firefighters only marshal civilians, and are not synchronised between players.
- Ordinary civilians and traffic are local to each player. Distant pedestrians are low-detail instances.
- Aliens use direct steering, not pathfinding; they are built for the open park arenas.
- One server instance only; rooms and live events are lost on restart (profiles are not).


## Render single-service packaging revision
- The Render Blueprint now builds the Vite frontend into `dist/` and starts one Node process that serves both the website and `/ws` WebSocket endpoint.
- Same-origin WebSocket URL selection, static asset serving, SPA fallback and `/health` readiness checks were added.
- The Render YAML and `package.json` were parsed/validated locally. A full dependency install and Vite production build were **not verified in this environment** because `npm install` timed out while reaching the package registry. Confirm the Render build log after pushing this revision.
