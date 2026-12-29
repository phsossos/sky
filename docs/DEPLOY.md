# Deployment: Netlify (frontend) + Render (multiplayer server)

Push the repository to GitHub, then do the steps in this order.

## 1. Render: WebSocket server

1. Render dashboard → **New → Blueprint** → select the repository (`render.yaml` is picked up).
   - Manual alternative: New Web Service, Node, build `npm ci --include=dev`, start `node --import tsx server/index.ts`, health check `/health`.
2. Set `ALLOWED_ORIGINS` to your Netlify origin, e.g. `https://your-site.netlify.app` (comma-separate several). `*` allows any origin.
3. Deploy, then open `https://<service>.onrender.com/health`. It should return `{"ok":true,...}`.

Render provides `PORT`; the server binds `0.0.0.0:$PORT`. The WebSocket path is `/ws`.

Keep **one instance**: rooms are held in memory. A restart or redeploy clears all rooms. Free instances sleep when idle, so the first connection can take a while; the client keeps retrying.

## 2. Netlify: frontend

1. **Add new site → Import** the repository (`netlify.toml` supplies the build command, publish directory `dist-netlify`, and SPA fallback).
2. Add the environment variable `VITE_WS_URL=wss://<service>.onrender.com/ws`.
3. Deploy. If you change the variable, redeploy: it is baked in at build time.
4. Go back to Render and make sure `ALLOWED_ORIGINS` matches the final Netlify URL.

Players can also override the server URL in **Settings → Network**.

## Verify

Open the site on two devices, create a room on one, join with the code on the other.

## Running the Next.js app instead

`npm run build && npm start` serves the same game. `/api/health` needs `DATABASE_URL` (PostgreSQL); the game itself stores nothing in the database. Without `NEXT_PUBLIC_WS_URL` multiplayer uses the in-process HTTP relay `/api/mp`, which works only on a single long-running instance and has higher latency.

Nothing here has been deployed to your Netlify or Render accounts. The configuration was verified by building the static bundle and running the server locally.
