// Drives the production build (dist/index.html) in headless Chromium with a deterministic clock.
// Usage: npm run build && node qa/play.mjs [desktop|mobile]
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const html = await readFile("dist/index.html");
const server = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }).listen(4556);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const mobile = process.argv[2] === "mobile";
const ctx = await browser.newContext(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on("console", (m) => m.type() === "error" && !m.text().includes("font") && console.log("console:", m.text().slice(0, 600)));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:4556/?qa");
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await mkdir("qa/shots", { recursive: true });
await page.evaluate(() => {
  const g = window.__game;
  cancelAnimationFrame(g.raf);
  const draw = g.render.bind(g);
  let t = performance.now();
  g.apply({ ...g.settings, graphics: { ...g.settings.graphics, preset: "custom", resolution: 1, shadows: 1, post: false, aa: true, dynamicRes: false, fpsLimit: 0, npcs: 28, viewDistance: 700, effects: 1 }, timeOfDay: "noon" });
  // advance `seconds` of game time, rendering only the final frame
  window.sim = (seconds, step = 0.05) => {
    g.render = () => {};
    const n = Math.max(1, Math.round(seconds / step));
    for (let i = 0; i < n; i++) {
      t += step * 1000;
      if (i === n - 1) g.render = draw;
      g.frame(t);
      cancelAnimationFrame(g.raf);
    }
  };
});
const shot = async (name) => {
  await page.screenshot({ path: `qa/shots/${mobile ? "mobile-" : ""}${name}.png`, timeout: 120000 });
  console.log("shot", name);
};
const run = (fn, arg) => page.evaluate(fn, arg);
await run(() => window.sim(1.5));
await shot("menu");
await page.getByRole("button", { name: /^(Play|Chơi)$/ }).click();
// onto the pavement of the avenue at x = 0
await run(() => {
  const g = window.__game;
  g.body.pos = [8.5, 0, 140];
  g.body.vel = [0, 0, 0];
  g.yaw = 0.12;
  g.pitch = -0.04;
  window.sim(9);
});
await shot("street");
const info = await run(() => ({ people: window.__game.crowd.list.length, drawn: window.__game.crowd.list.filter((c) => c.person).length, cars: window.__game.traffic.sim.cars.length, calls: window.__game.renderer.info.render.calls, tris: window.__game.renderer.info.render.triangles }));
console.log("street", JSON.stringify(info));

await run(() => {
  const g = window.__game;
  g.director.events.length = 0;
  g.director.ents.length = 0;
  g.director.create("disturbance", 8.5, 128);
  g.yaw = 0.05;
  g.pitch = -0.08;
  window.sim(0.6);
});
await shot("incident");
await run(() => window.sim(2.2));
await shot("fight");
// punch the nearest suspect a few times
const combat = await run(() => {
  const g = window.__game;
  const face = () => {
    const t = [...g.actors.actors.values()].filter((a) => a.view.k === "criminal" && !["down", "webbed", "surrender", "captured"].includes(a.view.s))
      .sort((a, b) => Math.hypot(a.view.x - g.body.pos[0], a.view.z - g.body.pos[2]) - Math.hypot(b.view.x - g.body.pos[0], b.view.z - g.body.pos[2]))[0];
    if (!t) return null;
    const dx = t.view.x - g.body.pos[0], dz = t.view.z - g.body.pos[2], d = Math.hypot(dx, dz);
    if (d > 2.2) g.body.pos = [t.view.x - (dx / d) * 1.9, 0, t.view.z - (dz / d) * 1.9];
    g.yaw = Math.atan2(-dx, -dz);
    g.pitch = -0.16;
    return t;
  };
  const first = face();
  const hp = first.view.hp;
  g.press("punch");
  window.sim(0.1);
  g.unpress("punch");
  window.sim(0.05);
  return { before: hp, after: first.view.hp, state: first.view.s, face: (window.face = face, true) };
});
console.log("combat", JSON.stringify(combat));
await shot("combat");
await run(() => {
  const g = window.__game;
  window.face();
  g.press("web");
  window.sim(0.35);
  g.unpress("web");
  g.press("web");
  window.sim(0.1);
});
await run(() => { const g = window.__game; g.unpress("web"); window.sim(1.0); g.press("web"); window.sim(0.4); g.unpress("web"); });
await shot("restraint");
// step back and let the police handle the rest
await run(() => {
  const g = window.__game;
  g.body.pos = [8.5, 0, 150];
  g.yaw = 0;
  g.pitch = -0.08;
  window.sim(17);
});
await shot("police");
console.log("scene", await run(() => JSON.stringify({ ev: window.__game.director.view().events, ents: window.__game.director.view().ents.map((e) => `${e.k}:${e.s}`), xp: window.__game.xp })));

// swinging
const swing = await run(() => {
  const g = window.__game;
  g.body.pos = [0, 55, 230];
  g.body.vel = [0, 0, -12];
  g.body.mode = "air";
  g.yaw = 0;
  g.pitch = 0.22;
  window.sim(0.2);
  const marker = g.marker.style.display;
  g.press("swing");
  g.touch.y = 1;
  window.sim(1.1);
  return { marker, mode: g.body.mode, speed: Math.hypot(...g.body.vel).toFixed(1), y: g.body.pos[1].toFixed(1), z: g.body.pos[2].toFixed(1) };
});
console.log("swing", JSON.stringify(swing));
await shot("swing");
console.log("chain", await run(() => {
  const g = window.__game;
  let attaches = 0, last = false, maxSpeed = 0, minY = 999;
  for (let i = 0; i < 80; i++) {
    window.sim(0.1);
    const on = g.body.mode === "swing";
    if (on && !last) attaches++;
    last = on;
    maxSpeed = Math.max(maxSpeed, Math.hypot(...g.body.vel));
    minY = Math.min(minY, g.body.pos[1]);
  }
  g.unpress("swing");
  g.touch.y = 0;
  window.sim(0.2);
  return JSON.stringify({ attaches, maxSpeed: maxSpeed.toFixed(1), minY: minY.toFixed(1), z: g.body.pos[2].toFixed(0) });
}));
await browser.close();
server.close();
