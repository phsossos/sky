// Mobile landscape: layout, combat cluster, real multitouch (stick + swing + look) via CDP.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const html = await readFile("dist/index.html");
const server = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }).listen(4558);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:4558/?qa");
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.evaluate(() => {
  const g = window.__game;
  cancelAnimationFrame(g.raf);
  const draw = g.render.bind(g);
  g.apply({ ...g.settings, graphics: { ...g.settings.graphics, post: false, shadows: 0, dynamicRes: false, fpsLimit: 0 }, timeOfDay: "noon" });
  let t = performance.now();
  window.sim = (s) => {
    g.render = () => {};
    const n = Math.max(1, Math.round(s / 0.05));
    for (let i = 0; i < n; i++) { t += 50; if (i === n - 1) g.render = draw; g.frame(t); cancelAnimationFrame(g.raf); }
  };
});
await page.getByRole("button", { name: /^(Play|Chơi)$/ }).tap();
await page.evaluate(() => {
  const g = window.__game;
  g.body.pos = [8.5, 0, 140]; g.yaw = 0; g.pitch = -0.08; window.sim(1);
  g.director.events.length = 0; g.director.ents.length = 0;
  g.director.create("disturbance", 8.5, 131);
  window.sim(1.5);
});
await page.waitForTimeout(400);
await page.evaluate(() => window.sim(0.1));
await page.screenshot({ path: "qa/shots/mobile-combat.png", timeout: 120000 });
const buttons = await page.evaluate(() => [...document.querySelectorAll(".touch .tbtn, .touch .stick")].map((e) => { const r = e.getBoundingClientRect(); return { n: e.className, x: r.x, y: r.y, w: r.width, h: r.height }; }));
const overlaps = [];
for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) {
  const a = buttons[i], b = buttons[j];
  const d = Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2);
  if (d < (a.w + b.w) / 2) overlaps.push(`${a.n} / ${b.n}: ${Math.round(d)}`);
  }
console.log("buttons", buttons.length, "overlaps", JSON.stringify(overlaps), "offscreen", buttons.filter((b) => b.x < 0 || b.y < 0 || b.x + b.w > 844 || b.y + b.h > 390).length);
// three simultaneous touches: joystick forward, swing held, camera drag
const cdp = await ctx.newCDPSession(page);
const centre = (cls) => { const b = buttons.find((x) => x.n.split(" ").includes(cls)); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
await page.evaluate(() => { const g = window.__game; g.director.events.length = 0; g.director.ents.length = 0; g.body.pos = [0, 55, 230]; g.body.vel = [0, 0, -12]; g.body.mode = "air"; g.yaw = 0; g.pitch = 0.2; window.sim(0.2); });
const stick = centre("stick"), swing = centre("swing"), look = { x: 500, y: 100 };
const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
await touch("touchStart", [{ ...stick, id: 1 }]);
await touch("touchStart", [{ ...stick, id: 1 }, { ...swing, id: 2 }]);
await touch("touchStart", [{ ...stick, id: 1 }, { ...swing, id: 2 }, { ...look, id: 3 }]);
await touch("touchMove", [{ x: stick.x, y: stick.y - 45, id: 1 }, { ...swing, id: 2 }, { x: look.x + 30, y: look.y, id: 3 }]);
const r = await page.evaluate(() => { const g = window.__game; const yaw = g.yaw; window.sim(1); return { stickY: g.touch.y.toFixed(2), held: [...g.touch.held], mode: g.body.mode, speed: Math.hypot(...g.body.vel).toFixed(1), yaw: yaw.toFixed(3) }; });
console.log("multitouch", JSON.stringify(r));
await page.screenshot({ path: "qa/shots/mobile-swing.png", timeout: 120000 });
await touch("touchEnd", []);
console.log("released", JSON.stringify(await page.evaluate(() => { const g = window.__game; window.sim(0.1); return { mode: g.body.mode, held: [...g.touch.held], stick: g.touch.y }; })));
await browser.close();
server.close();
