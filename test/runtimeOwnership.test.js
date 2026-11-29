const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { writeFakeCodex, fakeCodexEnv } = require("./fakeCodex");
const { hostRuntimeDir, launcherHost } = require("../bin/data-dir");
const { writeJsonAtomic } = require("../dist/fsUtils");
const { ownedLauncher, confirmedAccount, evaluateSwitch } = require("../dist/switchState");

const windows = process.platform === "win32" && process.arch === "x64";
const read = async (dir, file) => JSON.parse(await fs.readFile(path.join(dir, file), "utf8"));
async function eventually(check, diagnostics = () => "") {
  const until = Date.now() + 6000;
  while (Date.now() < until) {
    try { const result = await check(); if (result) return result; } catch {}
    await delay(20);
  }
  assert.fail("Timed out waiting for the synthetic app-server. " + diagnostics());
}

async function arrange(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-window-owner-"));
  const data = path.join(root, "data");
  const bin = path.join(data, "bin");
  const shared = path.join(root, "shared");
  const mock = path.join(root, "fake-bin");
  const children = [];
  t.after(async () => {
    for (const host of children) {
      if (host.exitCode !== null || host.signalCode !== null) continue;
      const exited = once(host, "exit");
      if (host.connected) host.disconnect();
      await exited.catch(() => undefined);
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.cp(path.join(__dirname, "../bin"), bin, { recursive: true });
  await fs.mkdir(path.join(shared, "sessions"), { recursive: true });
  await fs.mkdir(mock);
  const history = path.join(shared, "sessions", "synthetic.jsonl");
  await fs.writeFile(history, '{"text":"shared synthetic history"}');
  const accounts = [];
  for (const id of ["first", "second", "mismatch"]) {
    const codexHome = path.join(root, id);
    await fs.mkdir(codexHome);
    accounts.push({ id, codexHome, email: id + "@example.invalid", enabled: true });
  }
  await writeJsonAtomic(path.join(data, "accounts.json"), { accounts, accountRequestTimeoutSeconds: 2 });
  // A legacy root selection and stale confirmation must be irrelevant to both windows.
  await writeJsonAtomic(path.join(data, "selection.json"), { accountId: "mismatch" });
  await writeJsonAtomic(path.join(data, "current-account.json"), { accountId: "mismatch", startedAt: Date.now() });
  await writeFakeCodex(mock, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const home = process.env.CODEX_HOME;
const name = path.basename(home);
const email = (name === 'mismatch' ? 'different' : name) + '@example.invalid';
const send = (message, result) => console.log(JSON.stringify({ id: message.id, result }));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send(msg, {});
  if (msg.method === 'account/read') setTimeout(() => send(msg, { account: { type: 'chatgpt', email, planType: 'plus' } }), 150);
  if (msg.method === 'thread/start' || msg.method === 'thread/resume') send(msg, { thread: { id: 'synthetic-thread' } });
  if (msg.method === 'thread/read') send(msg, { thread: { id: msg.params.threadId,
    saved: JSON.parse(fs.readFileSync(path.join(home, 'sessions', 'synthetic.jsonl'), 'utf8')).text } });
});
`);
  const exe = path.join(bin, "windows-x64", "fixture", "codex-account-profiles.exe");
  if (windows) {
    await fs.mkdir(path.dirname(exe), { recursive: true });
    await fs.rename(path.join(bin, "windows-x64", "codex-account-profiles.exe"), exe);
    await fs.writeFile(path.join(bin, "windows-runtime.txt"), process.env.CODEX_TEST_ELECTRON_EXECUTABLE || process.execPath);
  }
  async function launch(native, preference) {
    const host = fork(path.join(__dirname, "runtimeHost.js"), [], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
    children.push(host);
    const started = Date.now();
    const dir = hostRuntimeDir(data, host.pid);
    const events = [];
    host.on("message", event => events.push(event));
    const diagnostics = () => events.filter(event => event.type === "error" || event.type === "stderr").map(JSON.stringify).join("\n");
    const env = { ...fakeCodexEnv(mock), CODEX_SHARED_HOME: shared, CODEX_HOME: path.join(root, "isolated-home"),
      CODEX_ACCOUNT_PROFILES_DATA: data, VSCODE_IPC_HOOK_CLI: "same-inherited-hook" };
    for (const key of ["CODEX_ACCOUNT_PROFILES_INSTANCE", "CODEX_ACCOUNT_PROFILES_ACCOUNT_ID", "CODEX_ACCOUNT_PROFILES_HOST_PID",
      "CODEX_ACCOUNT_PROFILES_HOST_STARTED_AT", "CODEX_ACCOUNT_PROFILES_LAUNCHER_PID", "CODEX_ACCOUNT_PROFILES_NATIVE_INTEGRATION"]) delete env[key];
    host.send({ type: "launch", command: native ? exe : process.execPath,
      args: native ? ["app-server"] : [path.join(bin, "codex-account-profiles"), "app-server"], env });
    const spawn = await eventually(() => events.find(event => event.type === "spawn"), diagnostics);
    const messages = () => events.filter(event => event.type === "rpc").map(event => event.message);
    const send = message => host.send({ type: "rpc", message });
    let id = 0;
    function rpc(method, params) {
      const request = ++id;
      send({ id: request, method, params });
      return eventually(() => messages().find(message => message.id === request), diagnostics);
    }
    const init = rpc("initialize", {});
    await delay(100); // launcher starts before profile extension publishes the workspace selection
    assert.equal(messages().length, 0);
    await writeJsonAtomic(path.join(dir, "host-selection.json"), { hostPid: host.pid, writtenAt: Date.now(), accountId: preference });
    assert.ok((await init).result);
    const runtime = await read(dir, "launcher.json");
    assert.equal(runtime.hostPid, host.pid);
    assert.equal(runtime.accountId, undefined); // initialize is not account verification
    assert.equal(native ? spawn.pid !== runtime.pid : spawn.pid === runtime.pid, true);
    assert.equal(ownedLauncher(runtime, host.pid, started, pid => { process.kill(pid, 0); return true; })?.runtimeId, runtime.runtimeId);
    if (!native) send({ method: "initialized" });
    const email = await rpc("account/read", {});
    assert.equal(email.result.account.email, preference + "@example.invalid");
    return { host, dir, runtime, rpc, messages, events };
  }
  return { data, history, launch };
}

test("direct proxy uses its extension-host PID, including before activation", async (t) => {
  const fixture = await arrange(t);
  const client = await fixture.launch(false, "second");
  const actual = await read(client.dir, "launcher.json");
  assert.equal(confirmedAccount(actual, await read(client.dir, "current-account.json")).accountId, "second");
  assert.equal((await read(fixture.data, "current-account.json")).accountId, "mismatch");
  assert.deepEqual(launcherHost({ CODEX_ACCOUNT_PROFILES_HOST_PID: "912" }, 42), { hostPid: 42, hostStartedAt: undefined });
});

test("Windows EXE keeps two windows isolated and confirms the account behind account/read", { skip: !windows }, async (t) => {
  const fixture = await arrange(t);
  const [a, b] = await Promise.all([fixture.launch(true, "first"), fixture.launch(true, "second")]);
  assert.notEqual(a.dir, b.dir);
  assert.notEqual(a.runtime.runtimeId, b.runtime.runtimeId);
  assert.equal(ownedLauncher(b.runtime, a.host.pid, 0, () => true), undefined);
  const switchTo = async (accountId, runtimeId, requestId) => {
    const requestedAt = Date.now();
    await writeJsonAtomic(path.join(a.dir, "switch-request.json"), { accountId, runtimeId, requestId, requestedAt });
    return { accountId, runtimeId, requestId, requestedAt };
  };
  const thread = await a.rpc("thread/start", {});
  assert.equal(thread.result.thread.id, "synthetic-thread");
  await switchTo("second", b.runtime.runtimeId, "other-window");
  await delay(600);
  await assert.rejects(fs.access(path.join(a.dir, "switch-result.json")));
  assert.equal((await a.rpc("account/read", {})).result.account.email, "first@example.invalid");
  const request = await switchTo("second", a.runtime.runtimeId, "same-window");
  const result = await eventually(async () => {
    const value = await read(a.dir, "switch-result.json");
    if (value.requestId === request.requestId) return value;
  });
  assert.equal(result.success, true);
  assert.ok(a.messages().some(message => message.method === "account/updated" && message.params.authMode === "chatgpt"));
  assert.equal((await a.rpc("account/read", {})).result.account.email, "second@example.invalid");
  assert.equal((await b.rpc("account/read", {})).result.account.email, "second@example.invalid");
  assert.equal((await a.rpc("thread/read", { threadId: "synthetic-thread" })).result.thread.saved, "shared synthetic history");

  const bad = await switchTo("mismatch", a.runtime.runtimeId, "bad-identity");
  const failure = await eventually(async () => {
    const value = await read(a.dir, "switch-result.json");
    if (value.requestId === bad.requestId) return value;
  });
  const live = await read(a.dir, "launcher.json");
  const active = confirmedAccount(live, await read(a.dir, "current-account.json"));
  assert.equal(failure.success, false);
  assert.match(evaluateSwitch(bad, active, failure, live, undefined).error, /expected authorization/);
  assert.equal(active.accountId, "second");
  assert.equal((await a.rpc("account/read", {})).result.account.email, "second@example.invalid");

  a.host.send({ type: "stop" });
  const closed = await eventually(() => a.events.find(event => event.type === "close"));
  assert.equal(closed.code, 0);
  const restarted = await fixture.launch(true, "second");
  assert.notEqual(restarted.dir, a.dir);
  assert.equal((await restarted.rpc("thread/read", { threadId: "synthetic-thread" })).result.thread.saved, "shared synthetic history");
  assert.equal((await fs.readFile(fixture.history, "utf8")), '{"text":"shared synthetic history"}');
});
