# SKYTHREAD

An original first-person, line-swinging open-city superhero game for the browser, with RPG progression, multiplayer, mobile controls and English/Vietnamese UI.

The hero, suits, emblem, city and villains are original designs.

## Deploy: one Render service

Render serves both the website and multiplayer WebSocket from the same service. Netlify is not required.

See [docs/DEPLOY.md](docs/DEPLOY.md) for the complete deployment instructions.

- Website: `https://YOUR-SERVICE.onrender.com/`
- Multiplayer: `wss://YOUR-SERVICE.onrender.com/ws`
- Health: `https://YOUR-SERVICE.onrender.com/health`

The browser automatically connects to the WebSocket endpoint on the same Render hostname.

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

The Vite development server runs the frontend. In a second terminal, run the multiplayer server:

```bash
npm start
```

For local multiplayer, set `PUBLIC_WS_URL=ws://localhost:8787/ws` in `.env` before starting Vite, or use the game Settings → Network override.

## Build and run production locally

```bash
npm install --include=dev
npm run build
npm start
```

The production server serves the built `dist/` website and the `/ws` multiplayer endpoint on the same port.

## Progression persistence

Set `DATABASE_URL` to PostgreSQL in production to persist player profiles across redeploys. Without it, the local JSON fallback is for development only and may be lost on Render deploys.

## Tests

```bash
npm test
```

Additional testing and feature notes are in `docs/TESTING.md` and `docs/PROGRESSION.md`.
