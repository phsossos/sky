// Aerial dive attack and web-stopping a fleeing getaway car, in the real build.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const html = await readFile("dist/index.html");
const server = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }).listen(4561);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:4561/?qa");
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.getByRole("button", { name: /^(Play|Chơi)$/ }).click();
console.log(await page.evaluate(() => {
  const g = window.__game;
  cancelAnimationFrame(g.raf);
  let t = performance.now();
  g.render = () => {};
  const sim = (s) => { for (let i = 0; i < Math.round(s / 0.033); i++) { g.frame((t += 33)); cancelAnimationFrame(g.raf); } };
  const out = [];
  const actor = (k) => [...g.actors.actors.values()].find((a) => a.view.k === k);
  for (const height of [2, 6, 10]) {
    g.body.pos = [8.5, 0, 140]; g.body.vel = [0, 0, 0]; sim(0.2);
    g.director.events.length = 0; g.director.ents.length = 0;
    g.director.create("pickpocket", 8.5, 130); sim(0.3);
    const s = actor("criminal");
    g.body.pos = [s.view.x, height, s.view.z + 7]; g.body.vel = [0, 0, 0]; g.body.mode = "air"; g.yaw = 0; g.pitch = -0.4;
    g.press("punch"); sim(0.9); g.unpress("punch");
    out.push(`aerial from ${height} m: hp ${s.view.hp} (${s.view.s})`);
    sim(0.5);
  }
  g.director.events.length = 0; g.director.ents.length = 0;
  g.body.pos = [8.5, 0, 160]; g.director.create("cartheft", 8.5, 120); sim(17);
  const car = actor("getaway");
  if (!car) return out.join("\n") + "\nno getaway";
  out.push(`getaway ${car.view.s} at speed ${car.view.v}`);
  for (let i = 0; i < 2; i++) {
    const v = car.view;
    g.body.pos = [v.x + 7, 0, v.z]; g.body.vel = [0, 0, 0]; g.yaw = Math.PI / 2; g.pitch = -0.05;
    sim(0.05); g.press("web"); sim(0.25); g.unpress("web"); sim(1);
  }
  out.push(`after two web shots: ${car.view.s}; driver ${actor("criminal")?.view.s}`);
  return out.join("\n");
}));
await browser.close();
server.close();
