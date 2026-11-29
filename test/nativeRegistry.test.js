const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { readNativeRegistry } = require("../bin/native-registry");

test("cold start waits for a replacement bundled CLI when the old installation is gone", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-registry-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "accounts.json");
  const old = { cliFallback: path.join(root, "old", "codex.exe"), accounts: [{ id: "synthetic" }] };
  await fs.writeFile(file, JSON.stringify(old));
  const reading = readNativeRegistry(root, { waitMs: 1000, pollMs: 5 });
  const next = { ...old, cliFallback: path.join(root, "codex.exe") };
  await fs.writeFile(next.cliFallback, "");
  const staging = path.join(root, "pending.json");
  await fs.writeFile(staging, JSON.stringify(next));
  await fs.rename(staging, file);
  assert.deepEqual(await reading, next);

  await fs.writeFile(file, JSON.stringify(old));
  assert.deepEqual(await readNativeRegistry(root, { waitMs: 20, pollMs: 5 }), old);
  await fs.writeFile(file, JSON.stringify({ cliFallback: null }));
  assert.deepEqual(await readNativeRegistry(root), { cliFallback: null });
});
