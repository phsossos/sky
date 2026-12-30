// First-person punch, heavy strike, climbing, dodge and Vietnamese HUD.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const html = await readFile("dist/index.html");
const server = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }).listen(4560);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:4560/?qa");
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.getByRole("button", { name: /^(Play|Chơi)$/ }).click();
await page.evaluate(() => {
  const g = window.__game;
  cancelAnimationFrame(g.raf);
  const draw = g.render.bind(g);
  g.apply({ ...g.settings, graphics: { ...g.settings.graphics, post: false, shadows: 1, dynamicRes: false, fpsLimit: 0, resolution: 1 }, timeOfDay: "noon" });
  let t = performance.now();
  window.sim = (s) => { g.render = () => {}; const n = Math.max(1, Math.round(s / 0.04)); for (let i = 0; i < n; i++) { t += 40; if (i === n - 1) g.render = draw; g.frame(t); cancelAnimationFrame(g.raf); } };
  g.body.pos = [8.5, 0, 140]; g.yaw = 0; g.pitch = -0.1; window.sim(1);
});
const shot = (n) => page.screenshot({ path: `qa/shots/${n}.png`, timeout: 120000 });
console.log(await page.evaluate(() => {
  const g = window.__game;
  g.director.events.length = 0; g.director.ents.length = 0;
  g.director.create("pickpocket", 8.5, 137);
  window.sim(0.3);
  const s = [...g.actors.actors.values()].find((a) => a.view.k === "criminal");
  g.body.pos = [s.view.x, 0, s.view.z + 1.8]; g.yaw = 0; g.pitch = -0.2;
  g.press("punch"); window.sim(0.14); g.unpress("punch");
  return `punch -> ${s.view.s} hp ${s.view.hp}`;
}));
await shot("fp-punch");
console.log(await page.evaluate(() => {
  const g = window.__game;
  window.sim(0.5);
  g.press("heavy"); window.sim(0.4); g.unpress("heavy");
  const s = [...g.actors.actors.values()].find((a) => a.view.k === "criminal");
  return `heavy -> ${s.view.s} hp ${s.view.hp}`;
}));
await shot("fp-heavy");
console.log(await page.evaluate(() => {
  const g = window.__game;
  window.sim(1);
  const before = [...g.body.pos];
  g.press("dodge"); window.sim(0.3); g.unpress("dodge");
  return `dodge moved ${Math.hypot(g.body.pos[0] - before[0], g.body.pos[2] - before[2]).toFixed(1)} m`;
}));
console.log(await page.evaluate(() => {
  const g = window.__game;
  g.director.events.length = 0; g.director.ents.length = 0;
  const box = g.city.boxes.find((b) => b.minY === 0 && b.style === 0 && b.maxY < 40 && b.maxY > 18);
  g.body.pos = [box.minX - 0.6, 10, (box.minZ + box.maxZ) / 2]; g.body.vel = [0, 0, 0]; g.body.mode = "air";
  g.yaw = -Math.PI / 2; g.pitch = 0.1;
  g.edges.add("KeyE"); g.keys.add("KeyW"); window.sim(0.8);
  return `climb mode ${g.body.mode} y ${g.body.pos[1].toFixed(1)}`;
}));
await shot("fp-climb");
await page.evaluate(() => { const g = window.__game; g.keys.clear(); g.apply({ ...g.settings, lang: "vi" }); g.body.pos = [8.5, 0, 140]; g.yaw = 0; g.pitch = 0; window.sim(1); });
await browser.close();
server.close();
