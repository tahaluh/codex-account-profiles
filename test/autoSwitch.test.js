const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");
const { writeFakeCodex, fakeCodexEnv } = require("./fakeCodex");
const { hostRuntimeDir } = require("../bin/data-dir");

// Synthetic Codex: "first" has no quota left, "second" is partly used, "third" is untouched.
const FAKE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const profile = path.basename(fs.existsSync(path.join(process.env.CODEX_HOME, "auth.json"))
  ? path.dirname(fs.realpathSync(path.join(process.env.CODEX_HOME, "auth.json"))) : process.env.CODEX_HOME);
const log = row => fs.appendFileSync(process.env.TEST_TRACE, JSON.stringify({ profile, ...row }) + "\\n");
if (process.argv.includes("exec")) {
  log({ method: "exec", prompt: process.argv.at(-1) });
  process.exit(0);
}
const send = message => process.stdout.write(JSON.stringify(message) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const m = JSON.parse(line);
  if (m.method === "account/rateLimits/read" || m.method === "turn/start") log({ method: m.method });
  if (m.method === "initialize") send({ id: m.id, result: {} });
  if (m.method === "account/read") send({ id: m.id, result: { account: { type: "chatgpt", email: profile + "@example.invalid" } } });
  if (m.method === "account/rateLimits/read") send({ id: m.id, result: { primary: { usedPercent: { first: 100, second: 50, third: 0 }[profile] } } });
  if (m.method === "turn/start") {
    send({ id: m.id, error: { code: 429, message: "Quota exhausted" } });
    send({ method: "turn/completed", params: { turn: { error: { codexErrorInfo: "usageLimitExceeded" } } } });
  }
});
`;

async function arrange(t, registry, { managed = true, preference } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-auto-switch-"));
  let stop;
  t.after(async () => {
    await stop?.();
    await fs.rm(root, { recursive: true, force: true });
  });
  const data = path.join(root, "data");
  const mock = path.join(root, "mock");
  const shared = path.join(root, "shared");
  const trace = path.join(root, "trace.jsonl");
  await Promise.all([data, mock, shared].map(directory => fs.mkdir(directory, { recursive: true })));
  const accounts = await Promise.all(["first", "second", "third"].map(async id => {
    const codexHome = path.join(root, "profiles", id);
    await fs.mkdir(codexHome, { recursive: true });
    await fs.writeFile(path.join(codexHome, "auth.json"), "{}");
    return { id, codexHome, enabled: true, email: id + "@example.invalid" };
  }));
  const writeRegistry = values => fs.writeFile(path.join(data, "accounts.json"), JSON.stringify({ accounts, ...values }));
  await writeRegistry(registry);
  await writeFakeCodex(mock, FAKE);
  const bin = managed ? path.join(data, "bin") : path.resolve(__dirname, "../bin");
  if (managed) await fs.cp(path.resolve(__dirname, "../bin"), bin, { recursive: true });
  const state = managed ? hostRuntimeDir(data, process.pid) : data;
  if (managed) {
    await fs.mkdir(state, { recursive: true });
    await fs.writeFile(path.join(state, "host-selection.json"),
      JSON.stringify({ hostPid: process.pid, writtenAt: Date.now(), accountId: preference }));
  }
  const env = { ...fakeCodexEnv(mock), HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, "default"),
    CODEX_SHARED_HOME: shared, CODEX_ACCOUNT_PROFILES_DATA: data, TEST_TRACE: trace };
  for (const key of ["CODEX_ACCOUNT_PROFILES_ACCOUNT_ID", "CODEX_ACCOUNT_PROFILES_INSTANCE", "VSCODE_IPC_HOOK_CLI"]) delete env[key];
  const child = spawn(process.execPath, [path.join(bin, "codex-account-profiles"), "app-server"], { env, stdio: ["pipe", "pipe", "pipe"] });
  const closed = once(child, "close");
  stop = async () => {
    child.stdin.end();
    const deadline = setTimeout(() => child.kill("SIGKILL"), 4000);
    try { await closed; } finally { clearTimeout(deadline); }
  };
  const messages = [];
  let diagnostics = "";
  createInterface({ input: child.stdout }).on("line", line => messages.push(JSON.parse(line)));
  child.stderr.on("data", chunk => { diagnostics += chunk; });
  async function eventually(check) {
    const until = Date.now() + 8000;
    while (Date.now() < until) {
      try { const result = await check(); if (result) return result; } catch {}
      await delay(20);
    }
    assert.fail("Timed out waiting for the launcher. " + diagnostics);
  }
  let id = 0;
  async function request(method, params = {}) {
    const requested = ++id;
    child.stdin.write(JSON.stringify({ id: requested, method, params }) + "\n");
    return eventually(() => messages.find(message => message.id === requested));
  }
  const rows = async () => (await fs.readFile(trace, "utf8").catch(() => "")).split("\n").filter(Boolean).map(JSON.parse);
  const read = async file => JSON.parse(await fs.readFile(path.join(state, file), "utf8"));
  return { request, eventually, rows, read, state, writeRegistry, messages };
}

test("auto-switch applies only while enabled and never resends the rejected turn", async t => {
  const client = await arrange(t, {}, { preference: "first" });
  await client.request("initialize");
  await client.request("account/read");
  assert.equal((await client.request("turn/start")).error.code, 429);
  await delay(800);
  assert.equal((await client.read("current-account.json")).accountId, "first");
  assert.equal((await client.rows()).filter(row => row.method === "account/rateLimits/read").length, 0);
  for (const file of ["rate-limit-trigger.json", "turn-finished.json", "auto-switch.json"]) {
    await assert.rejects(fs.access(path.join(client.state, file)));
  }

  await client.writeRegistry({ autoSwitch: true });
  assert.equal((await client.request("turn/start")).error.code, 429);
  // Only a profile with its full quota qualifies: "third", never the half-used "second".
  await client.eventually(async () => (await client.read("current-account.json")).accountId === "third");
  const event = await client.eventually(() => client.read("auto-switch.json"));
  assert.deepEqual([event.previousId, event.accountId], ["first", "third"]);
  await delay(500);
  assert.deepEqual((await client.rows()).filter(row => row.method === "turn/start").map(row => row.profile), ["first", "first"]);
  assert.equal((await client.rows()).filter(row => row.method === "exec").length, 0);
});

for (const [name, registry, expected, probes] of [
  ["off: no probe, no quota read, first profile", { startupSelectionMode: 2 }, "first", []],
  ["on, mode 1: quota reads only", { autoSwitch: true, startupSelectionMode: 1 }, "third", []],
  ["on, mode 2: probe prompt for every profile", { autoSwitch: true, startupSelectionMode: 2, startupProbePrompt: "Synthetic probe" }, "third",
    ["first", "second", "third"]],
]) {
  test(`standalone startup ${name}`, async t => {
    const client = await arrange(t, registry, { managed: false });
    await client.request("initialize");
    await client.eventually(async () => (await client.read("current-account.json")).accountId === expected);
    const rows = await client.rows();
    const sent = rows.filter(row => row.method === "exec");
    assert.deepEqual(sent.map(row => row.profile), probes);
    assert.ok(sent.every(row => row.prompt === "Synthetic probe"));
    assert.equal(rows.some(row => row.method === "account/rateLimits/read"), Boolean(registry.autoSwitch));
  });
}

test("Native Integration never probes during startup, even with auto-switch enabled", async t => {
  const client = await arrange(t, { autoSwitch: true, startupSelectionMode: 2 });
  await client.request("initialize");
  assert.deepEqual(await client.rows(), []);
});
