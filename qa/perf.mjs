// Frame cost of the living city per preset: CPU time per update and draw calls / triangles per frame.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const html = await readFile("dist/index.html");
const server = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }).listen(4559);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:4559/?qa");
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.getByRole("button", { name: /^(Play|Chơi)$/ }).click();
const presets = { battery: [10, 450, 0.3], balanced: [26, 900, 1], ultra: [44, 2000, 1] };
for (const [name, [npcs, viewDistance, effects]] of Object.entries(presets)) {
  const r = await page.evaluate(([name, npcs, viewDistance, effects]) => {
    const g = window.__game;
    cancelAnimationFrame(g.raf);
    g.apply({ ...g.settings, graphics: { ...g.settings.graphics, preset: name, npcs, viewDistance, effects, post: false, shadows: name === "battery" ? 0 : 1, dynamicRes: false, fpsLimit: 0, resolution: 1 } });
    g.body.pos = [8.5, 0, 140];
    let t = performance.now();
    const draw = g.render.bind(g);
    g.render = () => {};
    for (let i = 0; i < 90; i++) { g.frame((t += 33)); cancelAnimationFrame(g.raf); }
    const start = performance.now();
    for (let i = 0; i < 200; i++) { g.frame((t += 33)); cancelAnimationFrame(g.raf); }
    const cpu = (performance.now() - start) / 200;
    g.render = draw;
    g.renderer.info.autoReset = false;
    g.renderer.info.reset();
    g.frame((t += 33));
    cancelAnimationFrame(g.raf);
    const info = g.renderer.info;
    return { cpuMsPerFrame: +cpu.toFixed(2), calls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, people: g.crowd.list.length };
  }, [name, npcs, viewDistance, effects]);
  console.log(name, JSON.stringify(r));
}
await browser.close();
server.close();
