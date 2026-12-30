# Deploy SKYTHREAD on Render (website + multiplayer together)

This configuration runs the browser game and the multiplayer WebSocket server in **one Render Web Service**. Netlify is not required.

## 1. Push the project to GitHub

Commit the complete repository, including `render.yaml`, `package.json`, `vite.config.ts`, `server/index.ts`, `src/` and `index.html`.

Do not restore an old `package-lock.json` from an earlier version of this project. This source package runs `npm install --package-lock=false` so a stale lockfile from an older iteration cannot interfere with the current `package.json`.

## 2. Create or update the Render service

1. Open Render Dashboard → **New** → **Blueprint**.
2. Select the GitHub repository `phsossos/sky`.
3. Render reads `render.yaml` and creates/updates the `skythread-server` Web Service.
4. Check the service settings:
   - Runtime: Node
   - Build Command: `npm install --package-lock=false --include=dev --no-audit --no-fund && npm run build`
   - Start Command: `npm start`
   - Health Check Path: `/health`
   - Instance count: one instance (room and world state are currently held in memory).
5. Deploy the service.

The Node process serves both:
- Website: `https://YOUR-SERVICE.onrender.com/`
- Multiplayer WebSocket: `wss://YOUR-SERVICE.onrender.com/ws`
- Health check: `https://YOUR-SERVICE.onrender.com/health`

The frontend automatically derives the WebSocket URL from the same Render hostname. No Netlify URL or `VITE_WS_URL` is needed.

## 3. Verify the deployment

Open `https://YOUR-SERVICE.onrender.com/health`. A healthy service should return JSON with `ok: true` and `frontend: true`.

Then open the root URL on two browsers/devices. Create a multiplayer room on one and join it from the other. Confirm that both clients connect and see each other.

If `/health` returns `frontend: false`, the Vite build did not generate `dist/index.html`; inspect the Render build log. If the page loads but multiplayer does not connect, inspect the browser console and Render logs for `/ws` errors.

## 4. Player progression persistence

The game can start without a database, but the fallback JSON file is not durable on Render's default ephemeral filesystem. To keep levels, XP, skills and stats across restarts/redeploys:

1. Create a PostgreSQL database (Render PostgreSQL or another PostgreSQL provider).
2. Copy its connection string into the Render Web Service environment variable `DATABASE_URL`.
3. Redeploy the Web Service.
4. Open `/health` and check that `progress` reports `postgres`.

Never put `DATABASE_URL` in a browser-visible variable such as `VITE_*` or `NEXT_PUBLIC_*`.

## 5. Important operational notes

- Render provides `PORT`; the server listens on `0.0.0.0:$PORT`.
- Keep one service instance while rooms and live event state are stored in memory. Multiple instances would create separate worlds unless shared state is introduced.
- Free instances may sleep when idle; the first visit after inactivity can take longer while the service wakes.
- This repository's Render configuration does not deploy automatically to an account you do not control. GitHub connection and deployment must be completed in your Render dashboard.
