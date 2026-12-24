import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocketServer } from "ws";
import plugin from "../dist/index.js";

const demo = JSON.parse(
  readFileSync(new URL("../docs/example.json", import.meta.url)),
);
const token = randomUUID();
const prefix = "environment.heaters.demo.";
async function until(check) {
  const end = Date.now() + 7000;
  while (!check()) {
    if (Date.now() > end) assert.fail("Timed out waiting for plugin state");
    await wait(15);
  }
}
function host(t, extra = {}) {
  const old = process.env.DIESEL_HEATER_TOKEN;
  delete process.env.DIESEL_HEATER_TOKEN;
  const deltas = [],
    errors = [],
    statuses = [],
    handlers = new Map(),
    routes = new Map();
  const instance = plugin({
    ...extra,
    setPluginError: (message) => errors.push(message),
    setPluginStatus: (message) => statuses.push(message),
    handleMessage: (id, delta) => deltas.push({ id, delta }),
    registerPutHandler: (context, path, fn) =>
      handlers.set(path, { context, fn }),
  });
  instance.registerWithRouter({ get: (path, fn) => routes.set(path, fn) });
  t.after(() => {
    instance.stop();
    if (old === undefined) delete process.env.DIESEL_HEATER_TOKEN;
    else process.env.DIESEL_HEATER_TOKEN = old;
  });
  async function get(path = "/heaters", id = "demo") {
    let status, body;
    await routes.get(path)(
      { params: { id } },
      {
        status(code) {
          status = code;
          return {
            json(value) {
              body = value;
            },
          };
        },
      },
    );
    return { status, body };
  }
  return { instance, deltas, errors, statuses, handlers, get };
}
async function setup(
  t,
  writable = false,
  extra = {},
  options = {},
  burst = [],
) {
  const ctx = host(t, extra);
  process.env.DIESEL_HEATER_TOKEN = token;
  const requests = [],
    clients = [];
  const fixture = {
    snapshots: [structuredClone(demo)],
    result: { status: "verified" },
    code: 200,
  };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    requests.push({
      url: req.url,
      method: req.method,
      auth: req.headers.authorization,
      body: raw ? JSON.parse(raw) : null,
    });
    if (req.url === "/v1/heaters") {
      if (clients.length === 1 && burst.length) {
        burst.forEach((s, i) => send(i + 1, s));
        await wait(150);
      }
      return res.end(JSON.stringify(fixture.snapshots));
    }
    res.writeHead(fixture.code).end(JSON.stringify(fixture.result));
  });
  const ws = new WebSocketServer({ server, path: "/v1/events" });
  ws.on("connection", (socket, req) =>
    clients.push({ socket, auth: req.headers.authorization }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    for (const c of clients) c.socket.terminate();
    ws.close();
    server.closeAllConnections();
    server.close();
  });
  const port = server.address().port;
  ctx.instance.start({
    port,
    ...options,
    ...(writable ? { allowControl: true } : {}),
  });
  await until(() => ctx.statuses.length === 1);
  function send(sequence, data, type = "snapshot") {
    clients
      .at(-1)
      .socket.send(
        JSON.stringify({ sequence, data, type, heaterId: data.heaterId }),
      );
  }
  return { ...ctx, port, requests, clients, fixture, send };
}

test("manifest, schema defaults, missing credentials and repeatable stop/start", async (t) => {
  const { instance, handlers, get, errors } = host(t);
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url)),
  );
  assert.equal(instance.id, pkg.name);
  assert.ok(pkg.keywords.includes("signalk-node-server-plugin"));
  assert.ok(pkg.keywords.includes("signalk-webapp"));
  const schema = JSON.parse(JSON.stringify(instance.schema));
  assert.equal(schema.type, "object");
  assert.equal(schema.properties.allowControl.default, false);
  assert.equal(schema.properties.port.default, 8765);
  instance.start({});
  instance.stop();
  instance.stop();
  instance.start({});
  assert.equal(errors.length, 2);
  assert.equal(handlers.size, 0);
  assert.deepEqual((await get()).body, {
    writable: false,
    healthy: false,
    heaters: [],
  });
});

test("read-only default, authenticated transports, SI deltas and cleared fault", async (t) => {
  const { clients, requests, handlers, get, deltas, send } = await setup(t);
  assert.equal(clients[0].auth, "Bearer " + token);
  assert.equal(requests[0].auth, "Bearer " + token);
  assert.equal(handlers.size, 0);
  assert.equal((await get()).body.writable, false);
  assert.equal(deltas[0].id, "signalk-diesel-heater");
  const values = () =>
    Object.fromEntries(
      deltas.at(-1).delta.updates[0].values.map((v) => [v.path, v.value]),
    );
  assert.equal(values()[prefix + "ambientTemperature"], 293.15);
  assert.equal(values()[prefix + "bodyTemperature"], 309.15);
  assert.equal(values()[prefix + "supplyVoltage"], 25.5);
  assert.equal(values()[prefix + "gear"], null);
  assert.equal(values()[prefix + "lastObserved"], demo.observedAt);
  const alert = "notifications.environment.heaters.demo";
  send(1, { ...demo, state: "fault", fault: 3, targetC: null });
  await until(() => deltas.length === 2);
  assert.equal(values()[alert].state, "alert");
  assert.equal(values()[prefix + "targetTemperature"], null);
  send(2, { ...demo, activeProfile: "Away" });
  await until(() => deltas.length === 3);
  assert.equal(values()[prefix + "activeProfile"], "Away");
  assert.equal(values()[alert], null);
  assert.equal(values()[prefix + "cleaningDue"], null);
  send(3, {
    ...demo,
    maintenance: {
      phase: "idle",
      runningSeconds: 360000,
      lastCleanedAt: null,
      reminderDue: true,
    },
  });
  await until(() => deltas.length === 4);
  assert.equal(values()[prefix + "cleaningDue"], true);
  assert.equal(values()[alert], null);
  assert.ok(!JSON.stringify([deltas, await get()]).includes(token));
});

test("device isolation, rejected and unknown actions, profile conflict and routed history", async (t) => {
  const { get, handlers, send, deltas, requests, fixture } = await setup(
    t,
    true,
  );
  send(1, { ...demo, heaterId: "aft" });
  await until(() => deltas.length === 2);
  const run = (path, value) =>
    new Promise((resolve) => {
      const { context, fn } = handlers.get(path);
      assert.equal(context, "vessels.self");
      const res = fn(context, path, value, resolve);
      if (res.state !== "PENDING") resolve(res);
    });
  assert.equal((await run(prefix + "stop", true)).statusCode, 403);
  assert.equal((await run(prefix + "targetTemperature", NaN)).statusCode, 400);
  assert.equal((await get("/heaters/:id/profile", "other")).status, 404);
  assert.equal(requests.length, 1);
  fixture.result = { status: "rejected", reason: "incompatible mode" };
  const target = "environment.heaters.aft.targetTemperature";
  assert.equal((await run(target, 294.15)).statusCode, 409);
  const req = requests.at(-1);
  assert.equal(req.url, "/v1/heaters/aft/commands");
  assert.equal(req.method, "POST");
  assert.equal(req.body.value, 21);
  assert.equal(req.body.operation, "setTargetC");
  assert.ok(Date.parse(req.body.expiresAt) > Date.now());
  fixture.result = { status: "unknown" };
  assert.equal((await run(target, 294.15)).statusCode, 502);
  assert.notEqual(requests.at(-1).body.requestId, req.body.requestId);
  fixture.result = [{ type: "snapshot", data: demo }];
  assert.deepEqual((await get("/heaters/:id/history")).body, fixture.result);
  assert.equal(requests.at(-1).url, "/v1/heaters/demo/history?limit=900");
  fixture.result = { active: "Default", items: [], revision: 0 };
  assert.deepEqual((await get("/heaters/:id/profiles")).body, fixture.result);
  assert.equal(requests.at(-1).url, "/v1/heaters/demo/profiles");
  const activate = { action: "activate", name: "Working", revision: 1 };
  assert.equal((await run(prefix + "profiles", activate)).statusCode, 200);
  assert.deepEqual(requests.at(-1).body, activate);
  fixture.code = 409;
  const profile = { revision: 1, enabled: false };
  assert.equal((await run(prefix + "profile", profile)).statusCode, 409);
  assert.equal(requests.at(-1).method, "PUT");
  assert.deepEqual(requests.at(-1).body, profile);
  fixture.code = 503;
  assert.equal((await get("/heaters/:id/profile")).status, 503);
  assert.equal(requests.filter((q) => q.method === "POST").length, 2);
});

test("restart in read-only mode blocks old handlers and ignores previous socket", async (t) => {
  const { instance, port, clients, statuses, handlers, requests } = await setup(
    t,
    true,
  );
  const path = prefix + "targetTemperature";
  const old = handlers.get(path);
  const closed = once(clients[0].socket, "close");
  instance.stop();
  await closed;
  instance.start({ port });
  await until(() => statuses.length === 2);
  assert.equal(old.fn(old.context, path, 291.15).statusCode, 503);
  assert.equal(requests.length, 2);
});

test("a sequence gap marks observations stale and resynchronizes from HTTP", async (t) => {
  const {
    clients,
    errors,
    send,
    fixture,
    get,
    requests,
    statuses,
    handlers,
    deltas,
  } = await setup(t, true);
  send(1, { heaterId: "demo", status: "missed" }, "command");
  await until(() => errors.some((s) => s.includes("missed")));
  fixture.snapshots = [
    {
      ...demo,
      targetC: 20,
      health: {
        controllerRestarts: 1,
        controllerStartedAt: new Date().toISOString(),
      },
    },
  ];
  send(3, { ...demo, targetC: 31 });
  await until(() => errors.includes("Controller disconnected"));
  const stale = (await get()).body;
  assert.equal(stale.healthy, false);
  assert.equal(stale.heaters[0].connected, false);
  const path = prefix + "targetTemperature";
  assert.equal(
    handlers.get(path).fn("vessels.self", path, 290.15).statusCode,
    503,
  );
  await until(() => statuses.length === 2);
  assert.equal(clients.length, 2);
  assert.match(
    deltas
      .at(-1)
      .delta.updates[0].values.find(
        (v) => v.path === "notifications.environment.heaterHealth.demo",
      ).value.message,
    /Controller restarted/,
  );
  assert.equal((await get()).body.heaters[0].targetC, 20);
  assert.deepEqual(
    requests.map((r) => r.method),
    ["GET", "GET"],
  );
});

test("default metadata describes every published heater field once per device", async (t) => {
  const calls = new Map();
  const { send, deltas } = await setup(t, false, {
    async setDefaultMetadata(path, info) {
      calls.set(path, [...(calls.get(path) || []), info]);
      return false; // The server may already have an operator preference.
    },
  });
  await until(() => calls.size === 29);
  for (const { path } of deltas[0].delta.updates[0].values.filter((v) =>
    v.path.startsWith(prefix),
  )) {
    const [meta] = calls.get(path);
    assert.ok(meta.displayName.includes("demo"));
    assert.ok(meta.description.length);
    const units = path.endsWith("RunTime")
      ? "s"
      : path.endsWith("Temperature")
        ? "K"
        : path.endsWith("Voltage")
          ? "V"
          : undefined;
    assert.equal(meta.units, units);
  }
  send(1, demo);
  send(2, { ...demo, heaterId: "aft" });
  await until(() => calls.size === 58);
  assert.ok(
    calls.get("environment.heaters.aft.state")[0].displayName.includes("aft"),
  );
  for (const list of calls.values()) assert.equal(list.length, 1);
});

test("metadata storage failure does not interrupt the data stream", async (t) => {
  const { errors, deltas, send } = await setup(t, false, {
    async setDefaultMetadata() {
      throw Error("Storage failure");
    },
  });
  await until(() => errors.some((x) => x.includes("metadata")));
  send(1, demo);
  await until(() => deltas.length === 2);
});

test("large startup burst preserves independent heater IDs and optional labels", async (t) => {
  const burst = Array.from({ length: 300 }, (_, i) => ({
    ...demo,
    heaterId: "unit_" + i,
  }));
  const labels = burst.map(({ heaterId }) => ({ heaterId, name: "Cabin" }));
  const { get, handlers, requests, instance } = await setup(
    t,
    true,
    {},
    { heaterNames: labels },
    burst,
  );
  assert.equal(instance.schema.properties.heaterNames.maxItems, undefined);
  const { heaters } = (await get()).body;
  assert.equal(heaters.length, 301);
  assert.equal(
    heaters.find((d) => d.heaterId === "unit_299").displayName,
    "Cabin",
  );
  assert.equal(
    heaters.find((d) => d.heaterId === "demo").displayName,
    undefined,
  );
  const path = "environment.heaters.unit_299.targetTemperature";
  const { context, fn } = handlers.get(path);
  const result = await new Promise((resolve) => {
    const r = fn(context, path, 294.15, resolve);
    if (r.state !== "PENDING") resolve(r);
  });
  assert.equal(result.statusCode, 200);
  assert.equal(requests.at(-1).url, "/v1/heaters/unit_299/commands");
});
test("invalid or repeated heater labels stop configuration before connecting", async (t) => {
  const { instance, errors } = host(t);
  process.env.DIESEL_HEATER_TOKEN = token;
  const a = { heaterId: "demo", name: "Cabin" };
  for (const heaterNames of [
    [a, a],
    [{ ...a, name: " " }],
    [{ name: "Unknown" }],
    {},
  ])
    instance.start({ heaterNames });
  assert.equal(errors.length, 4);
});
test("removed heaters cannot receive commands after reconnect", async (t) => {
  const { get, clients, fixture, handlers, statuses } = await setup(t, true);
  fixture.snapshots = [{ ...demo, heaterId: "aft" }];
  clients[0].socket.close();
  await until(() => statuses.length === 2);
  assert.deepEqual(
    (await get()).body.heaters.map((d) => d.heaterId),
    ["aft"],
  );
  const path = prefix + "targetTemperature";
  assert.equal(
    handlers.get(path).fn("vessels.self", path, 290.15).statusCode,
    503,
  );
  assert.equal((await get("/heaters/:id/profile", "demo")).status, 404);
});

test("watchdog distinguishes a stalled scanner from a completed scan and clears on recovery", async (t) => {
  const { send, deltas, get } = await setup(t);
  const alert = () =>
    deltas
      .at(-1)
      .delta.updates[0].values.find(
        (v) => v.path === "notifications.environment.heaters.demo",
      ).value;
  send(1, {
    ...demo,
    connected: false,
    linkIssue: "discovery_start_timeout",
    consecutiveFailures: 2,
  });
  await until(() => deltas.length === 2);
  assert.match(alert().message, /discovery stalled/);
  const status = (await get()).body;
  assert.equal(status.healthy, true);
  assert.equal(status.heaters[0].consecutiveFailures, 2);
  assert.match(status.heaters[0].linkMessage, /discovery stalled/);
  send(2, { ...demo, connected: false, linkIssue: "device_not_seen" });
  await until(() => deltas.length === 3);
  assert.match(alert().message, /Scan completed/);
  send(3, demo);
  await until(() => deltas.length === 4);
  assert.equal(alert(), null);
});
test("silent socket closes and reconnects without issuing commands", async (t) => {
  const { clients, requests, errors, statuses, get } = await setup(t, true);
  clients[0].socket.pong = () => {};
  await wait(5500);
  await until(() => errors.includes("Controller disconnected"));
  assert.equal(
    (await get()).body.heaters[0].linkMessage,
    "Controller disconnected",
  );
  await until(() => statuses.length === 2);
  assert.equal((await get()).body.healthy, true);
  assert.ok(requests.every((r) => r.method === "GET"));
});

test("Bluetooth service failures and restarts publish independently of heater alarms", async (t) => {
  const { send, deltas, get } = await setup(t);
  const values = () =>
    Object.fromEntries(
      deltas.at(-1).delta.updates[0].values.map((v) => [v.path, v.value]),
    );
  const alert = "notifications.environment.heaterHealth.demo";
  const at = new Date().toISOString();
  const h = {
    heaterId: "demo",
    controllerStartedAt: at,
    controllerRestarts: 0,
    bluetoothRestarts: 0,
    at,
    lastIssue: "bluetooth_down",
    lastIssueAt: at,
  };
  send(1, { ...h, event: "bluetooth_down", bluetoothState: "down" }, "health");
  await until(() => deltas.length === 2);
  assert.match(values()[alert].message, /Bluetooth service stopped/);
  assert.equal(values()["notifications.environment.heaters.demo"], null);
  send(
    2,
    { ...h, event: "bluetooth_active", bluetoothState: "active" },
    "health",
  );
  await until(() => deltas.length === 3);
  assert.equal(values()[alert], null);
  send(
    3,
    {
      ...h,
      event: "bluetooth_restart",
      bluetoothState: "active",
      bluetoothRestarts: 1,
      bluetoothRestartAt: at,
    },
    "health",
  );
  await until(() => deltas.length === 4);
  assert.match(values()[alert].message, /Bluetooth service restarted/);
  assert.equal(values()[prefix + "bluetoothRestarts"], 1);
  assert.equal(values()[prefix + "lastIssue"], "bluetooth_down");
  assert.equal((await get()).body.heaters[0].health.event, "bluetooth_restart");
});
