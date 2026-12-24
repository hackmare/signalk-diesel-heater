import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("stopped heater has independent target and measured temperature", () => {
  const snapshot = JSON.parse(
    readFileSync(new URL("../docs/example.json", import.meta.url)),
  );
  assert.equal(snapshot.apiVersion, 1);
  assert.equal(snapshot.targetC + 273.15, 291.15);
  assert.equal(snapshot.ambientC + 273.15, 293.15);
  assert.equal(snapshot.gear, null);
});
