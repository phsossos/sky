// Usage: node qa/shoot.mjs pose:view ...   (requires playwright installed in /tmp/qa)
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
if (process.argv[2] === "sheet") {
  await page.setViewportSize({ width: 1600, height: 1400 });
  await page.evaluate(() => window.sheet());
  await page.screenshot({ path: "qa/shots/pose-sheet.png" });
}
for (const arg of process.argv.slice(2).filter((a) => a !== "sheet")) {
  const [pose, view = "fp"] = arg.split(":");
  await page.evaluate(([p, v]) => window.shot(p, v), [pose, view]);
  await page.screenshot({ path: `qa/shots/${pose}-${view}.png` });
  console.log("shot", pose, view);
}
await browser.close();
server.close();
