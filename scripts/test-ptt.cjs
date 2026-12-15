// Run after npm run build. Serve the built UI and synthetic responses entirely in Playwright.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {setTimeout: sleep} = require("node:timers/promises");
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
        actions.push(route.request().postDataJSON());
        return route.fulfill({json: {}});
      }
      if (url.pathname === "/api/devices") return route.fulfill({json: {devices: []}});
      if (url.pathname === "/api/status") return route.fulfill({json: {
        state: "MUTED", mode: "demo", event_id: 1, privacy_epoch: 1, capture_epoch: "a".repeat(32), settings: {},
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
      const observed = actions.splice(0);
      assert.equal(observed.length, 2);
      const [started, finished] = observed;
      assert.equal(started.action, "ptt_start");
      assert.match(started.gesture, /^[a-f0-9]{32}$/);
      assert.equal(started.capture_epoch, "a".repeat(32));
      assert.deepEqual(finished, {...started,
        action: ["Space","pointer"].includes(end) ? "ptt_stop" : "ptt_cancel"});
      assert.equal(await button.getAttribute("aria-pressed"), "false");
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});

async function eventually(read, matches, message, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const result = await read();
    if (matches(result)) return result;
    await sleep(35);
  }
  assert.fail(message);
}

async function demo(t) {
  // Keep configuration, demo audio, options and authentication strictly in this fixture.
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "siling-ptt-"));
  const ready = path.join(temporary, "ready.json");
  const child = spawn(process.env.SILING_TEST_PYTHON || process.env.PYTHON || "python",
    ["-m", "siling_voice", "serve", "--demo", "--no-browser", "--port", "0", "--ready-file", ready], {
      env: {...process.env, SILING_CONFIG_DIR: path.join(temporary, "config"),
        SILING_MODEL_DIR: path.join(temporary, "models"), SILING_API_KEY: ""},
      stdio: ["ignore", "pipe", "pipe"]
    });
  let launchError, childErrors = "";
  child.once("error", error => {launchError = error;});
  child.stdout.resume();
  child.stderr.on("data", data => {childErrors = (childErrors + data).slice(-3000);});
  let browser, release;
  const releaseGate = new Promise(resolve => {release = resolve;});
  t.after(async () => {
    release();
    try {
      if (browser) await browser.close();
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        const closed = once(child, "close");
        child.kill();
        await closed;
      }
      await fs.rm(temporary, {recursive: true, force: true});
    }
  });
  const info = await eventually(async () => {
    if (launchError) throw launchError;
    if (child.exitCode !== null) throw new Error("Demo voice service exited: " + childErrors);
    try {return JSON.parse(await fs.readFile(ready, "utf8"));}
    catch (error) {if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;}
  }, Boolean, "Demo voice service did not start", 15000);
  const headers = {Authorization: "Bearer " + info.token, "Content-Type": "application/json"};
  const status = async () => {
    const response = await fetch(info.url + "/api/status", {headers});
    assert.equal(response.status, 200);
    return response.json();
  };
  const control = action => fetch(info.url + "/api/control",
    {method: "POST", headers, body: JSON.stringify({action})});
  browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  return {browser, info, status, control, release, releaseGate};
}

test("a delayed main-window release cannot stop a new mini-window capture", {timeout: 45000}, async t => {
  const {browser, info, status, control, release, releaseGate} = await demo(t);
  const primary = await browser.newPage({viewport: {width: 540, height: 650}});
  const mini = await browser.newPage({viewport: {width: 320, height: 190}});
  const errors = [];
  let releasePayload;
  for (const page of [primary, mini]) {
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(7500);
  }
  await primary.route("**/api/control", async route => {
    const body = route.request().postDataJSON();
    if (body.action === "ptt_stop" || body.action === "ptt_cancel") {
      releasePayload ||= body;
      await releaseGate; // Delay a real browser request, not the service state.
    }
    await route.continue();
  });
  await mini.goto(info.url + "/?view=mini#token=" + info.token);
  await primary.goto(info.url + "/#token=" + info.token);
  const primaryButton = primary.getByRole("button", {name: "按住说话 / 打断", exact: true});
  const miniButton = mini.getByRole("button", {name: "按住说话", exact: true});
  const enabled = page => page.waitForFunction(() => !document.querySelector(".push-to-talk").disabled);
  await Promise.all([enabled(primary), enabled(mini)]);
  assert.equal(new URL(mini.url()).search, "?view=mini");
  assert.equal(new URL(mini.url()).hash, "");
  await primaryButton.focus();
  await primary.keyboard.down("Space");
  const initial = await eventually(status, s => s.state === "LISTENING", "main window did not start");
  // The mini view may still show its initial MUTED snapshot. Observe the
  // prior hold first, so a later MUTED label proves it consumed the new epoch.
  await mini.locator(".mini-title").filter({hasText: "正在听你说"}).waitFor();
  await primary.keyboard.up("Space");
  await eventually(async () => releasePayload, Boolean, "main window did not send its release");
  assert.equal(releasePayload.action, "ptt_stop");
  assert.equal(releasePayload.capture_epoch, initial.capture_epoch);

  // Reconnect the capture session while the old release is still in transit.
  assert.equal((await control("mute")).status, 200);
  const muted = await eventually(status, s => s.state === "MUTED" && !s.running, "capture did not stop");
  assert.notEqual(muted.capture_epoch, initial.capture_epoch);
  await eventually(() => mini.locator(".mini-title").innerText(),
    title => title.includes("麦克风已释放"), "mini window did not observe the restarted capture: " +
    await mini.locator(".mini-title").innerText());
  await mini.bringToFront();
  const miniStart = mini.waitForResponse(r => r.url().endsWith("/api/control") &&
    r.request().postDataJSON().action === "ptt_start");
  await miniButton.hover();
  await mini.mouse.down();
  const accepted = await miniStart;
  assert.equal(accepted.request().postDataJSON().capture_epoch, muted.capture_epoch);
  assert.equal(accepted.status(), 200);
  const active = await eventually(status, s => s.state === "LISTENING", "mini window did not start");
  assert.equal(active.capture_epoch, muted.capture_epoch);
  const oldResponse = primary.waitForResponse(r => r.url().endsWith("/api/control") &&
    r.request().postDataJSON().gesture === releasePayload.gesture);
  release();
  assert.equal((await oldResponse).status(), 200);
  // Let several service frames process before checking ownership of the hold.
  await sleep(140);
  const after = await status();
  assert.equal(after.state, "LISTENING");
  assert.equal(after.event_id, active.event_id);
  assert.equal(await miniButton.getAttribute("aria-pressed"), "true");
  assert.equal(await primaryButton.getAttribute("aria-pressed"), "false");
  await mini.mouse.up();
  await eventually(status, s => s.state === "IDLE", "mini release did not end its own hold");
  assert.deepEqual(errors, []);
});

for (const delayedStart of [true, false]) {
  const scenario = delayedStart ? "a delayed start acknowledgement" : "a lost stop and first fallback cancel";
  test("release ends recording despite " + scenario, {timeout: 30000}, async t => {
    const {browser, info, status, release, releaseGate} = await demo(t);
    const page = await browser.newPage();
    const errors = [], actions = [];
    page.on("pageerror", error => errors.push(error.message));
    let dropped = 0;
    await page.route("**/api/control", async route => {
      const body = route.request().postDataJSON();
      actions.push(body);
      if (body.action === "ptt_start" && delayedStart) {
        // The service has the press, but the browser has no reply yet.
        const response = await route.fetch();
        await releaseGate;
        return route.fulfill({response});
      }
      // Status polls deliberately keep succeeding. There is no reconnect
      // transition to drive a pending cancellation.
      if (!delayedStart && body.action !== "ptt_start" && dropped < 2) {
        dropped++;
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(info.url + "/#token=" + info.token);
    const button = page.getByRole("button", {name: "按住说话 / 打断", exact: true});
    await page.waitForFunction(() => !document.querySelector(".push-to-talk").disabled);
    await button.focus();
    await page.keyboard.down("Space");
    await eventually(status, s => s.state === "LISTENING", "press was not accepted");
    await page.keyboard.up("Space");
    try {
      const stopped = await eventually(status, s => s.state === "IDLE",
        "still recording 2s after release", 2000);
      assert.equal(await button.getAttribute("aria-pressed"), "false");
      const [start, ...finished] = actions;
      assert.equal(start.action, "ptt_start");
      assert.deepEqual(finished.map(a => a.action),
        delayedStart ? ["ptt_stop"] : ["ptt_stop", "ptt_cancel", "ptt_cancel"]);
      for (const action of finished) assert.deepEqual(action, {...start, action: action.action});
      if (!delayedStart) assert.equal(stopped.events.some(e => e.type === "transcript"), false);
    } finally {
      release();
    }
    await sleep(300);
    assert.equal((await status()).state, "IDLE");
    assert.equal(actions.length, delayedStart ? 2 : 4);
    assert.deepEqual(errors, []);
  });
}
