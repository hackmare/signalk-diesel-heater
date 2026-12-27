// Integration test with an actual controller process and a small Signal K host stub.
import { chromium } from "playwright-core";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import plugin from "../dist/index.js";
import { setTimeout as delay } from "node:timers/promises";

const tmp = mkdtempSync(tmpdir() + "/heaters-");
const reserve = createServer();
reserve.listen(0, "127.0.0.1");
await once(reserve, "listening");
const port = reserve.address().port;
await new Promise((done) => reserve.close(done));
process.env.DIESEL_HEATER_TOKEN = randomUUID();
writeFileSync(
  tmp + "/test.json",
  JSON.stringify({
    token: process.env.DIESEL_HEATER_TOKEN,
    port,
    database: tmp + "/test.sqlite",
    heaters: {
      first: { connector: "simulator" },
      second: { connector: "simulator" },
      ...Object.fromEntries(
        Array.from({ length: 10 }, (_, i) => [
          "other_" + i,
          { connector: "simulator" },
        ]),
      ),
    },
  }),
  { mode: 0o600 },
);
const proc = spawn(
  "python3",
  ["-m", "diesel_heater_controller", "serve", tmp + "/test.json"],
  { cwd: "../diesel-heater-controller", stdio: "inherit" },
);
const routes = new Map(),
  actions = new Map();
const p = plugin({
  handleMessage() {},
  registerPutHandler(_, path, fn) {
    actions.set(path, fn);
  },
  setPluginStatus() {},
  setPluginError(msg) {
    console.log(msg);
  },
});
p.registerWithRouter({ get: (path, fn) => routes.set(path, fn) });
const pending = new Map();
const host = createServer(async (req, res) => {
  const path = req.url;
  if (["/", "/app.js", "/style.css"].includes(path)) {
    res.setHeader(
      "Content-Type",
      path === "/"
        ? "text/html"
        : path.endsWith(".js")
          ? "text/javascript"
          : "text/css",
    );
    return res.end(
      readFileSync("public" + (path === "/" ? "/index.html" : path)),
    );
  }
  const reply = (data) => res.end(JSON.stringify(data));
  if (path.startsWith("/plugins/")) {
    const route = path.slice("/plugins/signalk-diesel-heater".length);
    const id = route.split("/")[2];
    return routes.get(id ? route.replace("/" + id + "/", "/:id/") : route)(
      { params: { id } },
      {
        status(code) {
          res.statusCode = code;
          return { json: reply };
        },
      },
    );
  }
  if (pending.has(path)) return reply(pending.get(path));
  if (req.method === "PUT") {
    const href = "/signalk/v1/requests/" + randomUUID();
    const key = path.split("/self/")[1].split("/").join(".");
    let body = "";
    for await (const part of req) body += part;
    const result = actions.get(key)(
      "vessels.self",
      key,
      JSON.parse(body).value,
      (done) => pending.set(href, done),
    );
    if (result.state === "PENDING") {
      res.statusCode = 202;
      pending.set(href, result);
      reply({ ...result, href });
    } else reply(result);
    return;
  }
  res.writeHead(404).end();
});
let browser;
try {
  host.listen(0, "127.0.0.1");
  await once(host, "listening");
  const url = "http://127.0.0.1:" + port + "/v1/heaters/second/profile";
  const headers = {
    Authorization: "Bearer " + process.env.DIESEL_HEATER_TOKEN,
    "Content-Type": "application/json",
  };
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw Error("Simulator exited");
    const ready = await fetch(url, { headers }).catch(() => null);
    if (ready?.ok) {
      await ready.json();
      break;
    }
    if (i === 99) throw Error("Simulator did not start");
    await delay(100);
  }
  p.start({
    port,
    allowControl: true,
    heaterNames: [{ heaterId: "second", name: "Aft cabin" }],
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ timezoneId: "Asia/Tokyo" });
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e);
  });
  page.setDefaultTimeout(12000);
  async function view(name) {
    await page.locator(".view-nav [data-view=" + name + "]").click();
    assert(await page.locator("#view-" + name).isVisible());
    assert.equal(await page.locator(".view:not([hidden])").count(), 1);
  }
  const heaterApi = "**/plugins/signalk-diesel-heater/heaters";
  await page.route(heaterApi, (route) => route.fulfill({ status: 401 }), {
    times: 1,
  });
  await page.goto("http://127.0.0.1:" + host.address().port);
  const login = page.getByRole("link", { name: "Sign in to Signal K" });
  await login.waitFor();
  assert.equal(await login.getAttribute("href"), "/admin/#/login?redirect=%2F");
  await page.route(
    heaterApi,
    async (route) => {
      const res = await route.fetch();
      const state = await res.json();
      Object.assign(state.heaters[0], {
        connected: false,
        linkMessage: "Bluetooth discovery stalled during startup",
        consecutiveFailures: 2,
      });
      await route.fulfill({ json: state });
    },
    { times: 1 },
  );
  await page
    .getByText(/Bluetooth discovery stalled.*Failed attempts: 2/)
    .waitFor();
  assert(await page.locator("[data-op=targetTemperature]").isDisabled());
  await page.getByText(/Simulator · Controls available/).waitFor();
  assert.equal(await page.locator("#device option").count(), 12);
  assert.equal(
    await page.locator("#device option[value=second]").textContent(),
    "Aft cabin (second)",
  );
  await page.selectOption("#device", "second");
  await page.waitForFunction(
    () =>
      document.querySelector("#device").value === "second" &&
      !document.querySelector("#actions").disabled,
  );
  const snapshots = await (
    await fetch(url.replace("/second/profile", ""), { headers })
  ).json();
  await view("diagnostics");
  if (snapshots.find((s) => s.heaterId === "second").health) {
    await page
      .locator("#healthLog")
      .getByText(/controller start/)
      .first()
      .waitFor();
    assert.match(
      await page.locator("#healthSummary").textContent(),
      /Controller restarts 0/,
    );
  } else {
    assert(await page.locator("#healthPanel").isHidden());
  }
  await view("overview");
  await page.fill("#temperature", "20");
  await page.click("#targetUp");
  assert.equal(await page.inputValue("#temperature"), "21");
  const before = await (
    await fetch(url.replace("/profile", ""), { headers })
  ).json();
  assert.notEqual(before.targetC, 21);
  assert(await page.locator("#gearControl").isHidden());
  await page.click("[data-op=targetTemperature]");
  await page.getByText(/second · Verified/).waitFor();
  await page.getByText("21 °C", { exact: true }).waitFor();
  await page.click("[data-op=start]");
  await page.getByText(/second · Verified start/).waitFor();
  await page
    .locator('[data-op=mode][value=thermostat][aria-pressed="true"]')
    .waitFor();
  assert.equal(
    await page
      .locator("[data-op=mode][value=thermostat]")
      .getAttribute("aria-pressed"),
    "true",
  );
  if (process.env.DIESEL_HEATER_PREVIEW_DIR) {
    await page.setViewportSize({ width: 1200, height: 850 });
    await page.screenshot({
      path: process.env.DIESEL_HEATER_PREVIEW_DIR + "/heater-overview.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: process.env.DIESEL_HEATER_PREVIEW_DIR + "/heater-mobile.png",
      fullPage: false,
    });
    await page.setViewportSize({ width: 1200, height: 850 });
  }
  await page.click("[data-op=stop]");
  await page.getByText(/second · Verified stop/).waitFor();
  await view("schedule");
  assert.equal(await page.inputValue("#zone"), "UTC");
  assert.match(
    await page.locator("#zone option").first().textContent(),
    /Local · Asia\/Tokyo/,
  );
  await page.selectOption("#zone", "America/New_York");
  await page.click("#add");
  await page.click("#once");
  const at = page.locator(".at");
  assert.equal(await at.getAttribute("type"), "datetime-local");
  for (const [time, warning] of [
    ["2024-03-10T02:30", /does not exist/],
    ["2024-11-03T01:30", /occurs twice/],
  ]) {
    await at.fill(time);
    await page.click("#profile button:not([type])");
    await page.getByText(warning).waitFor();
  }
  await at.fill("2024-07-01T21:15");
  await page.fill(".until", "2024-07-02T00:15");
  await page.fill("#pause", "2024-01-12T06:30");
  await page.selectOption("#zone", "UTC");
  assert.equal(await at.inputValue(), "2024-07-02T01:15");
  assert.equal(await page.inputValue("#pause"), "2024-01-12T11:30");
  assert.equal(await page.inputValue(".time"), "07:00");
  await page.selectOption("#zone", "America/Vancouver");
  assert.equal(await at.inputValue(), "2024-07-01T18:15");
  await page.setViewportSize({ width: 375, height: 850 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.click("#profile button:not([type])");
  await page.getByText("Profile saved").waitFor();
  await page.reload();
  assert(await page.locator("#view-schedule").isVisible());
  await view("overview");
  await page.getByText("18 °C", { exact: true }).waitFor();
  await page.selectOption("#device", "second");
  await page.getByText("21 °C", { exact: true }).waitFor();
  await view("schedule");
  await page.getByText("Revision 1").waitFor();
  const plan = page.locator("#plan");
  await plan.getByText(/Disabled · America\/Vancouver/).waitFor();
  assert.match(await plan.textContent(), /07:00 · 20 °C/);
  assert.match(await plan.textContent(), /2024-07-01 18:15:00/);
  assert.equal(await plan.locator("svg path").count(), 1);
  // A concurrent editor changes the profile between our read and save.
  const latest = await (await fetch(url, { headers })).json();
  assert.equal(latest.zone, "America/Vancouver");
  assert.equal(latest.entries[1].until, "2024-07-02T04:15:00.000Z");
  assert.equal(latest.entries[1].at, "2024-07-02T01:15:00.000Z");
  assert.equal(latest.overrideUntil, "2024-01-12T11:30:00.000Z");
  assert.equal(await at.inputValue(), "2024-07-01T18:15");
  assert.equal(await page.inputValue("#pause"), "2024-01-12T03:30");
  await page.click("#repeatPower");
  await page.locator(".at").last().fill("2027-02-15T09:00");
  await page.selectOption(".unit", "months");
  await page.fill(".through", "2027-09-15T12:00");
  await page.click("#runPeriod");
  await page.locator(".at").nth(2).fill("2027-02-16T09:00");
  await page.locator(".at").nth(3).fill("2027-02-16T12:00");
  await page.click("#weeklyPower");
  await page.locator(".time").last().fill("18:00");
  await page.locator(".end").first().fill("11:00");
  await page.click("#profile button:not([type])");
  await plan.getByText(/Every month/).waitFor();
  const saved = await (await fetch(url, { headers })).json();
  assert.equal(saved.entries.find((e) => e.every).unit, "months");
  assert.equal(saved.entries.find((e) => e.end).end, "11:00");
  assert.equal(saved.entries.filter((e) => e.action).length, 4);
  assert.equal(saved.entries.filter((e) => e.action === "start").length, 1);
  const other = await fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify({ ...saved, entries: [] }),
  });
  assert.equal(other.status, 200);
  await page.click("#profile button:not([type])");
  await page.getByText(/Profile changed/).waitFor();
  await page.click("#reload");
  await page.getByText("Revision " + (saved.revision + 1)).waitFor();
  assert.equal(await page.locator("#entries .entry").count(), 0);
  await view("history");
  await page.waitForSelector("canvas");
  await view("schedule");
  await plan.getByText("No saved changes").waitFor();
  const updated = await other.json();
  const due = new Date(Date.now() + 3000).toISOString();
  const scheduled = await fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      ...updated,
      enabled: true,
      zone: "UTC",
      entries: [
        { at: due, targetC: 19 },
        { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00", targetC: 19 },
      ],
    }),
  });
  assert.equal(scheduled.status, 200);
  await page.click("#reload");
  await plan.getByText(/Enabled · UTC/).waitFor();
  await view("history");
  await page
    .locator("#log")
    .getByText(/Scheduled .*setTargetC 19 .*verified/)
    .waitFor({ timeout: 25000 });
  await page
    .locator("#charts")
    .getByText(/Gold = verified/)
    .waitFor();
  for (const width of [375, 1200]) {
    await page.setViewportSize({ width, height: 850 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.route(
    "**/plugins/signalk-diesel-heater/heaters",
    async (route) => {
      const response = await route.fetch();
      const state = await response.json();
      state.heaters = state.heaters.filter((d) => d.heaterId !== "second");
      await route.fulfill({ response, json: state });
    },
  );
  await page.waitForFunction(
    () =>
      document.querySelector("#device").value === "" &&
      document.querySelector("#actions").disabled,
  );
  assert.equal(await page.locator("#measurements").textContent(), "");
  assert.equal(await page.locator("#zone").isDisabled(), true);
  await page.selectOption("#device", "first");
  await view("maintenance");
  await page.getByText(/No cleaning recorded/).waitFor();
  assert(await page.locator("#begin").isDisabled());
  await view("schedule");
  await plan.getByText("No saved changes").waitFor();
  await view("overview");
  await page.click("[data-op=start]");
  await page.getByText(/first · Verified start/).waitFor();
  await page.click("[data-op=mode][value=gear]");
  await page.locator("#gearControl").waitFor();
  assert(await page.locator("#targetControl").isHidden());
  await view("maintenance");
  await page.getByText(/Ready · Return to gear 4/).waitFor();
  assert.equal(await page.inputValue("#minutes"), "20");
  assert.equal(await page.inputValue("#interval"), "100");
  await page.fill("#interval", "12");
  await page.fill("#minutes", "1");
  await page.click("#saveCycle");
  await page.getByText(/Settings saved/).waitFor();
  await page.getByText(/Every 12 operating hours/).waitFor();
  await page.reload();
  await page.getByText(/Ready · Return to gear 4/).waitFor();
  assert.equal(await page.inputValue("#interval"), "12");
  assert.equal(await page.inputValue("#minutes"), "1");
  assert(await page.locator("#begin").isDisabled());
  await page.check("#attended");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.click("#begin");
  assert(await page.locator("#end").isHidden());
  page.on("dialog", (dialog) => dialog.accept());
  await page.click("#begin");
  await page.getByText(/s remaining/).waitFor();
  await view("overview");
  assert(await page.locator("#maintenanceAlert").isVisible());
  await page.locator("#maintenanceAlert button").click();
  await page.click("#end");
  await page.getByText(/Ready · Return to gear 4/).waitFor();
  assert(!(await page.isChecked("#attended")));
  assert.equal(await page.inputValue("#minutes"), "1");
  await page.check("#attended");
  await page.click("#begin");
  await page.getByText(/s remaining/).waitFor();
  await page.reload();
  await page.getByText(/s remaining/).waitFor();
  await page.getByText(/Gear 4 restored/).waitFor({ timeout: 75000 });
  await page.click("#complete");
  await page.getByText(/Last confirmed cleaning/).waitFor();
  await page.getByText(/0 h 0 min since confirmed/).waitFor();
  await page.click("#tbPreset");
  assert.equal(await page.inputValue("#minutes"), "20");
  assert.equal(await page.inputValue("#interval"), "100");
  assert(await page.locator("#begin").isDisabled());
  const beforeCleaning = await (
    await fetch(url.replace("second/profile", "first"), { headers })
  ).json();
  if (beforeCleaning.maintenance?.thermostatStart) {
    await view("overview");
    await page.click("[data-op=mode][value=thermostat]");
    await page.locator("#targetControl").waitFor();
    const firstProfileUrl = url.replace("second/profile", "first/profile");
    const firstProfile = await (
      await fetch(firstProfileUrl, { headers })
    ).json();
    const cleaningDue = new Date(Date.now() + 6000).toISOString();
    const scheduleResponse = await fetch(firstProfileUrl, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        ...firstProfile,
        enabled: true,
        zone: "UTC",
        entries: [{ at: cleaningDue, targetC: 23 }],
      }),
    });
    assert.equal(scheduleResponse.status, 200);
    const cleaningProfile = await scheduleResponse.json();
    await view("maintenance");
    await page.fill("#minutes", "1");
    await page.fill("#interval", "12");
    await page.getByText(/Ready · Return to thermostat/).waitFor();
    await page.check("#attended");
    assert(!(await page.locator("#begin").isDisabled()));
    await page.click("#begin");
    await page.getByText(/s remaining · Return to thermostat/).waitFor();
    const active = await (
      await fetch(url.replace("second/profile", "first"), { headers })
    ).json();
    assert.equal(active.mode, "gear");
    assert.equal(active.gear, 10);
    assert.equal(active.maintenance.previousScheduleEnabled, true);
    assert(Date.now() < Date.parse(cleaningDue));
    await delay(Math.max(0, Date.parse(cleaningDue) - Date.now() + 500));
    const during = await (
      await fetch(url.replace("second/profile", "first"), { headers })
    ).json();
    assert.equal(during.gear, 10);
    await page.click("#end");
    await page.getByText(/Ready · Return to thermostat/).waitFor();
    const restored = await (
      await fetch(url.replace("second/profile", "first"), { headers })
    ).json();
    assert.equal(restored.mode, "thermostat");
    assert.equal(restored.targetC, 23);
    assert.deepEqual(
      await (await fetch(firstProfileUrl, { headers })).json(),
      cleaningProfile,
    );
    assert.equal(
      restored.autoStartStop,
      active.maintenance.previousAutoStartStop,
    );
  }
  if (beforeCleaning.maintenance?.offStart) {
    await view("overview");
    await page.click("[data-op=stop]");
    await page.getByText(/first · Verified stop/).waitFor();
    await view("maintenance");
    await page.getByText(/Ready · Start, warm up for 5 min/).waitFor();
    await page.check("#attended");
    assert(!(await page.locator("#begin").isDisabled()));
    await page.click("#begin");
    await page.getByText(/Warm-up · 5 min remaining before HH10/).waitFor();
    const warming = await (
      await fetch(url.replace("second/profile", "first"), { headers })
    ).json();
    assert.equal(warming.maintenance.phase, "warming");
    assert.equal(warming.maintenance.returnOff, true);
    assert.equal(warming.mode, "thermostat");
    assert.equal(warming.gear, null);
    await page.click("#end");
    await page.getByText(/Ready · Start, warm up for 5 min/).waitFor();
    const stopped = await (
      await fetch(url.replace("second/profile", "first"), { headers })
    ).json();
    assert.equal(stopped.state, "off");
    assert.equal(stopped.maintenance.phase, "idle");
  }
  await view("schedule");
  if (beforeCleaning.maintenance?.thermostatStart) {
    // The schedule was saved via the API, so reload the dashboard's edit revision.
    await page.click("#reload");
    await page.locator("#entries .entry").first().waitFor();
  }
  await page.fill("#newName", "Away");
  await page.click("#newProfile");
  await page.getByText(/Profile created/).waitFor();
  assert.equal(await page.inputValue("#profileChoice"), "Away");
  assert.match(await page.textContent("#activeProfile"), /Default/);
  await page.click("#activateWeekly");
  await page.fill("#calendar .time", "08:00");
  await page.click("#activateRepeat");
  await page.fill("#calendar .at", "2030-02-01T06:00");
  await page.selectOption("#calendar .unit", "months");
  await page.click("#profile button:not([type])");
  await page.getByText(/Profile saved/).waitFor();
  await page.click("#activateProfile");
  await page.getByText(/Profile activated/).waitFor();
  await page.getByText(/Active profile · Away/).waitFor();
  await page.fill("#newName", "Weekend");
  await page.click("#copyProfile");
  await page.getByText(/Profile created/).waitFor();
  assert.equal(await page.locator("#calendar .entry").count(), 0);
  await page.selectOption("#profileChoice", "Away");
  assert.equal(await page.locator("#calendar .entry").count(), 2);
  assert(await page.locator("#deleteProfile").isDisabled());
  await page.setViewportSize({ width: 375, height: 850 });
  for (const name of [
    "overview",
    "schedule",
    "history",
    "maintenance",
    "diagnostics",
  ]) {
    await view(name);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name,
    );
  }
  assert.deepEqual(errors, []);
  console.log("Twelve-device browser integration passed");
} finally {
  await browser?.close();
  p.stop();
  host.closeAllConnections();
  host.close();
  if (proc.exitCode === null && proc.signalCode === null) {
    const exited = once(proc, "exit");
    proc.kill();
    await exited;
  }
  rmSync(tmp, { recursive: true, force: true });
}
