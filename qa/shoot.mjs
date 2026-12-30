// Usage: npx vite build -c qa/vite.config.ts && node qa/shoot.mjs turntable poses arms-idle ...
// (requires playwright installed in /tmp/qa, or set PLAYWRIGHT)
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT ?? "/tmp/qa/node_modules/playwright/index.mjs");
const server = createServer(async (req, res) => {
  const path = req.url === "/" ? "/index.html" : req.url.split("?")[0];
  try {
    const data = await readFile("/tmp/qa/viewer" + path);
    res.writeHead(200, { "content-type": path.endsWith(".js") ? "text/javascript" : "text/html" });
    res.end(data);
  } catch { res.writeHead(404).end(); }
}).listen(4555);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 1500)));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:4555/");
await page.waitForFunction(() => document.title === "ready", null, { timeout: 90000 });
await mkdir("qa/shots", { recursive: true });
for (const name of process.argv.slice(2)) {
  await page.evaluate((n) => window.shot(n), name);
  await page.locator("canvas").screenshot({ path: `qa/shots/${name}.png`, timeout: 90000 });
  console.log("shot", name);
}
await browser.close();
server.close();
