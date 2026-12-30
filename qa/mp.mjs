// Two real browsers + the real server: shared incident, remote hero, screenshots.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const html = await readFile("dist/index.html");
const web = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }).listen(4557);
const relay = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: "8799" } });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const open = async () => {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.goto("http://localhost:4557/?qa");
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await page.evaluate(() => {
    const g = window.__game;
    cancelAnimationFrame(g.raf);
    const draw = g.render.bind(g);
    g.apply({ ...g.settings, graphics: { ...g.settings.graphics, preset: "custom", resolution: 1, shadows: 0, post: false, dynamicRes: false, fpsLimit: 0, npcs: 14, viewDistance: 500 }, timeOfDay: "noon" });
    g.render = () => {};
    // real-time ticking without drawing, so both clients stay responsive on a software GPU
    window.ticker = setInterval(() => { g.frame(performance.now()); cancelAnimationFrame(g.raf); }, 66);
    window.snap = () => { g.render = draw; g.frame(performance.now() + 20); cancelAnimationFrame(g.raf); g.render = () => {}; };
    g.net.connect("Player", "tidewater", "ws://localhost:8799/ws");
  });
  await page.getByRole("button", { name: /^(Play|Chơi)$/ }).click();
  return page;
};
const a = await open(), b = await open();
await a.waitForTimeout(800);
await a.evaluate(() => window.__game.net.send({ t: "create", public: true }));
await a.waitForFunction(() => window.__game.net.state.room);
const code = await a.evaluate(() => window.__game.net.state.room);
await b.evaluate((c) => { window.__game.apply({ ...window.__game.settings, suit: "nightshade" }); window.__game.net.send({ t: "join", code: c }); }, code);
await b.waitForFunction(() => window.__game.net.state.room);
// land both on the same pavement
const place = (p, z, yaw) => p.evaluate(([z, yaw]) => { const g = window.__game; g.body.pos = [8.5, 62, 40]; g.body.vel = [0, 0, 0]; g.yaw = yaw; g.pitch = -0.1; window.goal = [8.5, 0, z]; }, [z, yaw]);
await place(a, 40, Math.PI);
await place(b, 46, 0);
for (const p of [a, b]) await p.evaluate(() => new Promise((done) => {
  const g = window.__game;
  const walk = setInterval(() => {
    const d = window.goal.map((v, i) => v - g.body.pos[i]);
    const l = Math.hypot(...d);
    if (l < 1) { clearInterval(walk); g.body.pos = [...window.goal]; done(); return; }
    g.body.pos = g.body.pos.map((v, i) => v + (d[i] / l) * Math.min(l, 6));
    g.body.vel = [0, 0, 0];
  }, 100);
}));
console.log("waiting for a shared incident");
await a.waitForFunction(() => window.__game.actors.state?.events.length, null, { timeout: 40000 });
await a.waitForTimeout(1200);
const read = (p) => p.evaluate(() => ({ ids: window.__game.actors.state.events.map((e) => `${e.id}:${e.type}`), ents: window.__game.actors.state.ents.map((e) => `${e.i}:${e.k}`), others: window.__game.net.state.players.length }));
console.log("A", JSON.stringify(await read(a)));
console.log("B", JSON.stringify(await read(b)));
await a.evaluate(() => window.snap());
await a.screenshot({ path: "qa/shots/multiplayer.png", timeout: 120000 });
// take player A to the scene and capture the response
await a.evaluate(() => {
  const g = window.__game;
  const e = g.actors.state.events[0];
  window.goal = [e.x, 0, e.z + 9];
  return new Promise((done) => {
    const walk = setInterval(() => {
      const d = window.goal.map((v, i) => v - g.body.pos[i]);
      const l = Math.hypot(...d);
      if (l < 1) { clearInterval(walk); done(); return; }
      g.body.pos = g.body.pos.map((v, i) => v + (d[i] / l) * Math.min(l, 7));
      g.body.vel = [0, 0, 0];
      g.yaw = 0;
    }, 100);
  });
});
await a.waitForFunction(() => window.__game.actors.state.ents.some((e) => e.k === "police"), null, { timeout: 40000 }).catch(() => console.log("no police yet"));
await a.waitForTimeout(1500);
await a.evaluate(() => {
  const g = window.__game;
  const cop = g.actors.state.ents.find((e) => e.k === "copcar");
  if (cop) { const e = g.actors.state.events[0]; const dx = cop.x - e.x > 0 ? -1 : 1; g.body.pos = [cop.x + dx * 11, 0, cop.z + 5]; g.yaw = Math.atan2(-(cop.x - g.body.pos[0]), -(cop.z - g.body.pos[2])); g.pitch = -0.05; }
  window.snap();
});
await a.screenshot({ path: "qa/shots/police-response.png", timeout: 120000 });
await browser.close();
relay.kill();
web.close();
console.log("done");
