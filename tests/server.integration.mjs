import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Only run against the isolated Signal K server created by plugin-ci.
test("installed plugin serves its read-only API and dashboard without a controller", async () => {
  const url = new URL(process.env.SIGNALK_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  async function get(path) {
    const res = await fetch(new URL(path, url), {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, 200, path);
    return res;
  }
  const id = "signalk-diesel-heater";
  const plugins = await (await get("/skServer/plugins")).json();
  assert.ok(plugins.some((p) => p.packageName === id));
  const status = await (await get("/plugins/" + id + "/heaters")).json();
  assert.deepEqual(status, { writable: false, healthy: false, heaters: [] });
  const spec = await (await get("/skServer/openapi/plugins/" + id)).json();
  assert.equal(spec.servers[0].url, "/plugins/" + id);
  assert.equal(
    spec.paths["/heaters/{id}/profile"].get.operationId,
    "getHeaterProfile",
  );
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const iconUrl = new URL(
    manifest.signalk.appIcon,
    new URL("/" + id + "/", url),
  );
  const icon = await get(iconUrl.pathname);
  assert.match(icon.headers.get("content-type"), /^image\/svg\+xml/);
  const dashboard = await (await get("/" + id + "/index.html")).text();
  assert.match(dashboard, /<title>Diesel heaters<\/title>/);
  assert.match(
    await (await get("/" + id + "/app.js")).text(),
    /signalk-diesel-heater\/heaters/,
  );
});
