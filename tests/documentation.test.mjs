import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import plugin from "../dist/index.js";

const read = (file) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
const manifest = JSON.parse(read("package.json"));
test("the package includes App Store assets, setup guidance and version history", () => {
  const instance = plugin({});
  assert.equal(instance.name, manifest.signalk.displayName);
  assert.ok(manifest.author && manifest.homepage && manifest.bugs.url);
  assert.ok(manifest.keywords.includes("signalk-category-hardware"));
  assert.ok(manifest.files.includes("CHANGELOG.md"));
  assert.ok(read("CHANGELOG.md").includes("## " + manifest.version));
  assert.ok(manifest.files.includes("public"));
  assert.match(
    read("public/" + manifest.signalk.appIcon),
    /<svg.*width="256".*height="256"/,
  );
  for (const [key, option] of Object.entries(instance.schema.properties)) {
    assert.ok(option.description && option.title);
    assert.ok(read("README.md").includes(key));
  }
});
test("OpenAPI covers exactly the registered read routes and resolves schema references", () => {
  const p = plugin({});
  const spec = JSON.parse(JSON.stringify(p.getOpenApi()));
  assert.equal(spec.info.version, manifest.version);
  const routes = [];
  p.registerWithRouter({
    get: (path) => routes.push(path.replace(":id", "{id}")),
  });
  assert.deepEqual(Object.keys(spec.paths).sort(), routes.sort());
  for (const [path, methods] of Object.entries(spec.paths)) {
    assert.deepEqual(Object.keys(methods), ["get"]);
    assert.ok(methods.get.responses["200"].content["application/json"].schema);
    assert.ok(read("docs/interface.md").includes(path));
  }
  for (const [, key] of JSON.stringify(spec).matchAll(
    /"#\/components\/schemas\/(\w+)"/g,
  ))
    assert.ok(spec.components.schemas[key]);
});
