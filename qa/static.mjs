// Smoke test: serves dist-netlify, starts the WebSocket server, joins two browsers to one room.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const ws = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: "8787" }, stdio: "inherit" });
const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const web = createServer(async (req, res) => {
  const p = req.url.split("?")[0];
  const file = p.startsWith("/assets/") ? p : "/index.html";
  res.writeHead(200, { "content-type": types[file.slice(file.lastIndexOf("."))] });
  res.end(await readFile("dist-netlify" + file));
}).listen(4600);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
const open = async (preset) => {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await ctx.addInitScript((p) => localStorage.setItem("skythread.settings.v1", JSON.stringify({ lang: "en", graphics: { preset: "custom", resolution: 0.5, shadows: p, textures: 0, viewDistance: p ? 1400 : 400, effects: p ? 1 : 0, aa: false, post: false, fpsLimit: 0, dynamicRes: false } })), preset);
  const page = await ctx.newPage();
  page.setDefaultTimeout(150000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)));
  await page.goto("http://localhost:4600/some/deep/link?qa=1");
  await page.waitForFunction(() => window.__game, null, { timeout: 150000 });
  return page;
};
try {
  const a = await open(2);
  console.log("render stats (high view distance, shadows):", await a.evaluate(async () => {
    const r = window.__game.renderer;
    r.info.autoReset = false;
    r.info.reset();
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const s = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    r.info.autoReset = true;
    return s;
  }));
  await a.getByRole("button", { name: "Multiplayer" }).click();
  await a.getByRole("button", { name: "Create private room" }).click();
  await a.waitForFunction(() => window.__game.net.state.room);
  const code = await a.evaluate(() => window.__game.net.state.room);
  const b = await open(0);
  await b.getByRole("button", { name: "Multiplayer" }).click();
  await b.getByPlaceholder("Room code").fill(code);
  await b.getByRole("button", { name: "Join", exact: true }).click();
  await a.waitForFunction(() => window.__game.net.state.players.length === 2);
  console.log("mode", await a.evaluate(() => window.__game.net.state.mode), "room", code, "players 2");
  await b.close();
  await a.waitForFunction(() => window.__game.net.state.players.length === 1, null, { timeout: 90000 });
  console.log("disconnect removed the second player");
} finally {
  console.log("errors:", errors.slice(0, 5));
  await browser.close();
  web.close();
  ws.kill();
}
