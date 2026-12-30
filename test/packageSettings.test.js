const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../package.json"), "utf8");

test("every setting is declared once and automatic switching is off by default", () => {
  const properties = JSON.parse(source).contributes.configuration.properties;
  for (const key of Object.keys(properties)) {
    // JSON.parse keeps only the last duplicate, so count the declarations in the source.
    assert.equal(source.split(`"${key}": {`).length - 1, 1, key);
  }
  assert.equal(properties["codexAccountProfiles.autoSwitch"].default, false);
});
