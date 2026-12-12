// Run after npm run build. Serve the built UI and synthetic responses entirely in Playwright.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {chromium} = require("playwright");

test("main and mini hold-to-talk controls settle each gesture once", async t => {
  const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  t.after(() => browser.close());
  const dist = path.join(__dirname, "../apps/desktop/dist");
  for (const mini of [false, true]) {
    const page = await browser.newPage({viewport: mini ? {width: 320, height: 190} : {width: 540, height: 650}});
    const actions = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => sessionStorage.setItem("siling-token", "test-session"));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost:3456") return route.abort();
      if (url.pathname === "/") return route.fulfill({path: path.join(dist, "index.html")});
      if (url.pathname.startsWith("/assets/")) return route.fulfill({path: path.join(dist, url.pathname)});
      if (url.pathname === "/api/control") {
        actions.push(route.request().postDataJSON().action);
        return route.fulfill({json: {}});
      }
      if (url.pathname === "/api/devices") return route.fulfill({json: {devices: []}});
      if (url.pathname === "/api/status") return route.fulfill({json: {
        state: "MUTED", mode: "demo", event_id: 1, privacy_epoch: 1, settings: {},
        events: url.searchParams.get("after") === "0" ? [{id: 1, type: "assistant", text: "A".repeat(512) + "\n第二行"}] : [],
        tools: {pending: [], config: {apps: [], folders: []}}
      }});
      return route.abort();
    });
    await page.goto("http://localhost:3456/" + (mini ? "?view=mini" : ""));
    const button = page.getByRole("button", {name: mini ? "按住说话" : "按住说话 / 打断", exact: true});
    await button.waitFor();
    await page.waitForFunction(() => !document.querySelector(".push-to-talk").disabled);
    if (!mini) {
      const message = page.locator("article p");
      await message.waitFor();
      assert.equal(await message.evaluate(el => el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === "pre-wrap"), true);
    }
    for (const end of ["Space", "Escape", "Tab", "blur", "pointer", "pointercancel", "lostpointercapture"]) {
      await button.focus();
      const response = page.waitForResponse(r => r.url().endsWith("/api/control") &&
        r.request().postDataJSON().action !== "ptt_start");
      if (end.includes("pointer")) {
        await button.hover();
        await page.mouse.down();
        await page.mouse.move(0, 0);
        if (end !== "pointer") {
          await button.evaluate((el, type) => el.dispatchEvent(new PointerEvent(type, {
            pointerId: 1, pointerType: "mouse", bubbles: true
          })), end);
        }
        await page.mouse.up();
      } else {
        await page.keyboard.down("Space");
        await page.keyboard.down("Space");
        assert.equal(await button.getAttribute("aria-pressed"), "true");
        if (end === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        else if (end !== "Space") await page.keyboard.press(end);
        await page.keyboard.up("Space");
      }
      await (await response).finished();
      await page.waitForFunction(() => !document.querySelector(".actions button").disabled);
      assert.deepEqual(actions.splice(0), ["ptt_start", ["Space","pointer"].includes(end) ? "ptt_stop" : "cancel"]);
      assert.equal(await button.getAttribute("aria-pressed"), "false");
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});
