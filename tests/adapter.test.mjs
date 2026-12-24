import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import plugin from "../dist/index.js";

test("controller snapshot, WebSocket, Signal K PUT and disconnect", async (t) => {
  const snap = JSON.parse(
    readFileSync(new URL("../docs/example.json", import.meta.url)),
  );
  snap.capabilities.operations = ["setTargetC"];
  const packets = [],
    puts = new Map(),
    bodies = [];
  const app = {
    handleMessage: (_, delta) => packets.push(delta.updates[0].values),
    registerPutHandler: (_, path, fn) => puts.set(path, fn),
    setPluginStatus() {},
    setPluginError() {},
  };
  const heater = plugin(app);
  const server = createServer(async (req, res) => {
    assert.equal(
      req.headers.authorization,
      "Bearer " + process.env.DIESEL_HEATER_TOKEN,
    );
    if (req.method === "GET") return res.end(JSON.stringify([snap]));
    let data = "";
    for await (const part of req) data += part;
    bodies.push(JSON.parse(data));
    res.end(JSON.stringify({ status: "verified" }));
  });
  const ws = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    heater.stop();
    ws.close();
    server.closeAllConnections();
    server.close();
  });
  process.env.DIESEL_HEATER_TOKEN = "z".repeat(48);
  const open = once(ws, "connection");
  heater.start({ port: server.address().port, allowControl: true });
  const [client] = await open;
  async function until(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await delay(10);
    }
    assert.fail("Timed out");
  }
  await until(() => packets.length);
  const path = "environment.heaters.demo.targetTemperature";
  const get = () => packets.at(-1).find((p) => p.path === path).value;
  assert.equal(get(), 291.15);
  client.send(
    JSON.stringify({
      type: "snapshot",
      sequence: 5,
      data: { ...snap, targetC: 20 },
    }),
  );
  await until(() => get() === 293.15);
  const done = await new Promise((resolve) =>
    assert.equal(
      puts.get(path)("vessels.self", path, 290.15, resolve).state,
      "PENDING",
    ),
  );
  assert.equal(done.statusCode, 200);
  assert.equal(bodies[0].value, 17);
  assert.equal(puts.get(path)("vessels.self", path, 290.5).statusCode, 400);
  client.close();
  await until(() => get() === null);
  assert.equal(puts.get(path)("vessels.self", path, 290.15).statusCode, 503);
  assert.equal(bodies.length, 1);
});
