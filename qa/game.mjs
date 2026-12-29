// Drives the running game (QA_URL, default :3111) and captures screenshots. Usage: node qa/game.mjs [scenario]
import { mkdir } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const URL_ = process.env.QA_URL ?? "http://localhost:3111/?qa=1";
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
const open = async ({ lite = false, ...opts } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  await ctx.addInitScript(() => {
    const g = sessionStorage.getItem("lite") || JSON.parse(localStorage.getItem("skythread.settings.v1") ?? "null");
    if (!g) localStorage.setItem("skythread.settings.v1", JSON.stringify({ lang: "en", graphics: { preset: "high", resolution: 1, shadows: 2, textures: 1, viewDistance: 1400, effects: 1, aa: true, post: true, fpsLimit: 0, dynamicRes: false } }));
  });
  if (lite) await ctx.addInitScript(() => localStorage.setItem("skythread.settings.v1", JSON.stringify({ lang: "en", graphics: { preset: "custom", resolution: 0.5, shadows: 0, textures: 0, viewDistance: 350, effects: 0, aa: false, post: false, fpsLimit: 0, dynamicRes: false } })));
  const page = await ctx.newPage();
  page.setDefaultTimeout(150000);
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && errors.push(m.text().slice(0, 600)));
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(URL_);
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await page.waitForTimeout(5000);
  return page;
};
await mkdir("qa/shots", { recursive: true });
const shot = async (page, name) => { await page.screenshot({ path: `qa/shots/${name}.png` }); console.log("shot", name); };
const { scenarios } = await import("./scenarios.mjs");
await scenarios[process.argv[2] ?? "tour"]({ open, shot });
console.log("console errors:", [...new Set(errors)].slice(0, 8));
await browser.close();
