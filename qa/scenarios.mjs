const run = (page, fn, arg) => page.evaluate(fn, arg);
export const scenarios = {
  async tour({ open, shot }) {
    const page = await open();
    await shot(page, "game-menu");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await run(page, () => window.__game.debug.place(0, 75, 200, 0, -0.35));
    await page.waitForTimeout(700);
    await run(page, () => window.__game.debug.hold("KeyR", true));
    await page.waitForTimeout(2500);
    await shot(page, "game-swing");
    console.log(await run(page, () => window.__game.debug.state()));
    await run(page, () => window.__game.debug.hold("KeyR", false));
    await run(page, () => window.__game.debug.place(90.5, 1, 40, 0, 0.05));
    await page.waitForTimeout(5000);
    await shot(page, "game-street");
    console.log(await run(page, () => window.__game.debug.state()));
  },
};
scenarios.probe = async ({ open }) => {
  const page = await open();
  console.log(await page.evaluate(() => {
    const e = window.__game;
    const h = e.hero.group;
    let meshes = [];
    h.traverse((o) => o.isMesh && meshes.push([o.type, o.visible, o.geometry.getAttribute("position").count, o.geometry.index?.count]));
    const bones = [];
    h.traverse((o) => o.isBone && bones.push([o.name, o.quaternion.w, o.position.y]));
    return JSON.stringify({ pos: h.position, cam: e.camera.position, meshes, bones: bones.slice(0, 4), timers: e.timers, lift: e.hero.lift, tilt: e.hero.tiltGroup.rotation.x, ty: e.hero.tiltGroup.position.y });
  }));
};
scenarios.climb = async ({ open, shot }) => {
  const page = await open();
  await shot(page, "game-menu");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  // stand in the street east of a facade and grab it
  const at = await page.evaluate(() => {
    const e = window.__game;
    const b = e.city.boxes.find((b) => b.minY === 0 && b.style === 0 && b.maxY > 30 && Math.abs(b.minX) < 500 && Math.abs(b.minZ) < 500);
    e.debug.place(b.minX - 0.7, 14, (b.minZ + b.maxZ) / 2, -Math.PI / 2, 0.1);
    return b;
  });
  await page.evaluate(() => window.__game.debug.hold("KeyE", true));
  await page.waitForTimeout(6000);
  console.log(at.minX, await page.evaluate(() => window.__game.debug.state()));
  await shot(page, "game-wall");
};
scenarios.multi = async ({ open, shot }) => {
  const a = await open({ lite: true, viewport: { width: 960, height: 540 } });
  await a.getByRole("button", { name: "Multiplayer" }).click();
  await a.getByRole("button", { name: "Create public room" }).click({ timeout: 150000 });
  await a.waitForFunction(() => window.__game.net.state.room, null, { timeout: 150000 });
  const code = await a.evaluate(() => window.__game.net.state.room);
  console.log("room", code);
  // late joiner with a phone viewport, Vietnamese UI
  const b = await open({ lite: true, viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  console.log("B buttons:", await b.evaluate(() => [...document.querySelectorAll("button")].map((e) => e.textContent).join("|")));
  await b.locator("button.lang").click();
  await shot(b, "mobile-menu-vi");
  await b.getByRole("button", { name: "Chơi mạng" }).click();
  await b.locator(".players button").first().click({ timeout: 150000 });
  await b.waitForFunction(() => window.__game.net.state.room, null, { timeout: 150000 });
  await a.waitForFunction(() => window.__game.net.state.players.length === 2, null, { timeout: 150000 });
  console.log("both in room; players seen by B:", await b.evaluate(() => window.__game.net.state.players.length));
  // put B in front of A and verify A renders B at that position
  const spot = await a.evaluate(() => window.__game.debug.state().pos);
  await b.evaluate((p) => window.__game.debug.place(p[0] + 0.6, p[1], p[2] - 4, Math.PI, 0), spot);
  await a.evaluate(() => window.__game.debug.place(...window.__game.debug.state().pos, 0, -0.1));
  await b.waitForTimeout(9000);
  console.log("B at", await b.evaluate(() => window.__game.debug.state().pos));
  console.log("A sees", await a.evaluate(() => JSON.stringify([...window.__game.remotes.values()].map((r) => r.body.group.position))));
  await shot(a, "multi-a");
  await shot(b, "mobile-play");
  await b.setViewportSize({ width: 390, height: 844 });
  await b.waitForTimeout(3000);
  await shot(b, "mobile-portrait");
  await b.close();
  await a.waitForTimeout(3000);
  console.log("after B closed, A sees", await a.evaluate(() => window.__game.net.state.players.map((p) => [p.name, p.away])));
};
