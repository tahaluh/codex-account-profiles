const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { promises: fs } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { writeFakeCodex, fakeCodexEnv } = require("./fakeCodex");
const { hostRuntimeDir } = require("../bin/data-dir");

const launcher = path.resolve(__dirname, "..", "bin", "codex-account-profiles");

test("quota errors do not rotate profiles or replay user turns, even with legacy auto-switch settings", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-account-profiles-integration-"));
  let stopLauncher;
  t.after(async () => {
    await stopLauncher?.();
    await fs.rm(root, { recursive: true, force: true });
  });
  const dataDir = path.join(root, "data");
  const sharedHome = path.join(root, "shared");
  const fakeBin = path.join(root, "bin");
  const firstHome = path.join(root, "profiles", "first");
  const secondHome = path.join(root, "profiles", "second");
  const thirdHome = path.join(root, "profiles", "third");
  await Promise.all([dataDir, sharedHome, fakeBin, firstHome, secondHome, thirdHome].map((directory) => fs.mkdir(directory, { recursive: true })));
  await fs.writeFile(path.join(firstHome, "auth.json"), "{\"profile\":\"first\"}");
  await fs.writeFile(path.join(secondHome, "auth.json"), "{\"profile\":\"second\"}");
  await fs.writeFile(path.join(thirdHome, "auth.json"), "{\"profile\":\"third\"}");
  await fs.writeFile(path.join(dataDir, "accounts.json"), JSON.stringify({
    autoSwitch: true,
    startupSelectionMode: 2,
    accounts: [
      { id: "first", name: "First", codexHome: firstHome, enabled: true },
      { id: "second", name: "Second", codexHome: secondHome, enabled: true },
    ],
  }));

  await writeFakeCodex(fakeBin, `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const path = require("node:path");
function profile() {
  const auth = path.join(process.env.CODEX_HOME, "auth.json");
  try {
    const real = fs.realpathSync(auth);
    if (real.includes("third")) return "third";
    return real.includes("second") ? "second" : "first";
  } catch {
    if (process.env.CODEX_HOME.includes("third")) return "third";
    return process.env.CODEX_HOME.includes("second") ? "second" : "first";
  }
}
fs.appendFileSync(process.env.FAKE_TRACE, JSON.stringify({ profile: profile(), launch: process.argv.includes("exec") ? "exec" : "backend" }) + "\\n");
const proxyBackend = process.argv.some((arg) => arg.startsWith("sqlite_home="));
if (process.env.ELECTRON_RUN_AS_NODE) fs.writeFileSync(process.env.FAKE_ELECTRON_ENV, "leaked");
if (proxyBackend && profile() === "first" && !fs.existsSync(process.env.FAKE_FIRST_PID)) {
  fs.writeFileSync(process.env.FAKE_FIRST_PID, String(process.pid));
  if (process.platform !== "win32") {
    process.on("SIGTERM", () => setTimeout(() => process.exit(0), 150));
  }
}
if (proxyBackend && profile() !== "first") {
  const first = Number(fs.readFileSync(process.env.FAKE_FIRST_PID, "utf8"));
  try {
    process.kill(first, 0);
    fs.writeFileSync(process.env.FAKE_OVERLAP, "started before first exited");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "turn/start") fs.appendFileSync(process.env.FAKE_TRACE, JSON.stringify({ profile: profile(), turn: message.params?.scenario }) + "\\n");
  if (message.method === "account/read") process.stdout.write(JSON.stringify({ id: message.id, result: { account: { type: "chatgpt", email: profile() + "@example.invalid" } } }) + "\\n");
  if (message.method === "initialize") process.stdout.write(JSON.stringify({ id: message.id, result: {} }) + "\\n");
  if (message.method === "account/rateLimits/read") {
    const usedPercent = profile() === "first" ? 100 : 0;
    process.stdout.write(JSON.stringify({ id: message.id, result: { primary: { usedPercent } } }) + "\\n");
  }
  if (message.method === "turn/start" && message.params?.scenario === "text") {
    process.stdout.write(JSON.stringify({ method: "item/completed", params: { item: { type: "agent_message", text: "HTTP 429 means rate limit reached." } } }) + "\\n");
    process.stdout.write(JSON.stringify({ method: "turn/completed", params: { turn: {} } }) + "\\n");
  }
  if (message.method === "turn/start" && message.params?.scenario === "limit") {
    process.stderr.write("HTTP 429: Too Many Requests\\n");
    process.stdout.write(JSON.stringify({ id: message.id, error: { code: 429, message: "Quota exhausted" } }) + "\\n");
    process.stdout.write(JSON.stringify({ method: "turn/completed", params: { turn: { error: { codexErrorInfo: "usageLimitExceeded" } } } }) + "\\n");
  }
  if (message.method === "turn/start" && message.params?.scenario === "hold") {
    process.stdout.write(JSON.stringify({ id: message.id, result: { turn: { id: "held-turn", status: "inProgress" } } }) + "\\n");
  }
  if (message.method === "test/complete") {
    process.stdout.write(JSON.stringify({ method: "turn/completed", params: { turn: { id: "held-turn", status: "completed" } } }) + "\\n");
  }
  if (message.method === "test/crash" && proxyBackend && !fs.existsSync(process.env.FAKE_CRASHED)) {
    fs.writeFileSync(process.env.FAKE_CRASHED, "done");
    process.exit(7);
  }
  if (message.method === "test/ping") {
    process.stdout.write(JSON.stringify({ id: message.id, result: { profile: profile() } }) + "\\n");
  }
});
`);

  let command = process.execPath;
  let args = [launcher, "app-server"];
  if (process.platform === "win32" && process.arch === "x64") {
    const bin = path.join(dataDir, "bin");
    await fs.cp(path.dirname(launcher), bin, { recursive: true });
    command = path.join(bin, "windows-x64", "fixture", "codex-account-profiles.exe");
    await fs.mkdir(path.dirname(command), { recursive: true });
    await fs.rename(path.join(bin, "windows-x64", path.basename(command)), command);
    await fs.writeFile(path.join(bin, "windows-runtime.txt"), process.env.CODEX_TEST_ELECTRON_EXECUTABLE || process.execPath);
    args = ["app-server"];
  }
  const native = command !== process.execPath;
  const state = native ? hostRuntimeDir(dataDir, process.pid) : dataDir;
  if (native) {
    await fs.mkdir(state, { recursive: true });
    await fs.writeFile(path.join(state, "host-selection.json"), JSON.stringify({ hostPid: process.pid, writtenAt: Date.now() }));
  }
  const child = spawn(command, args, {
    env: {
      ...fakeCodexEnv(fakeBin),
      CODEX_ACCOUNT_PROFILES_DATA: dataDir,
      CODEX_SHARED_HOME: sharedHome,
      FAKE_SHARED_HOME: sharedHome,
      FAKE_TRACE: path.join(root, "trace.jsonl"),
      FAKE_FIRST_PID: path.join(root, "first-pid"),
      FAKE_OVERLAP: path.join(root, "backend-overlap"),
      FAKE_CRASHED: path.join(root, "backend-crashed"),
      FAKE_ELECTRON_ENV: path.join(root, "electron-env-leaked"),
      ELECTRON_RUN_AS_NODE: "1",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const errors = [];
  const output = [];
  child.stderr.on("data", (chunk) => errors.push(chunk.toString()));
  child.stdout.on("data", (chunk) => output.push(chunk.toString()));
  const exited = new Promise((resolve, reject) => {
    child.once("close", code => resolve(code));
    child.once("error", reject);
  });
  stopLauncher = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await exited.catch(() => undefined);
  };

  child.stdin.write(JSON.stringify({ id: 1, method: "initialize", params: {} }) + "\n");
  await waitFor(() => output.join("").includes('"id":1'), 4000, errors);
  child.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
  child.stdin.write(JSON.stringify({ id: 2, method: "account/read", params: {} }) + "\n");
  await waitFor(async () => (await currentAccount(state)) === "first", 4000, errors);
  await assert.rejects(fs.access(path.join(root, "electron-env-leaked")));
  child.stdin.write(JSON.stringify({ method: "turn/start", params: { scenario: "text" } }) + "\n");
  await delay(350);
  assert.equal(await currentAccount(state), "first");
  await assert.rejects(fs.access(path.join(state, "rate-limit-trigger.json")));

  child.stdin.write(JSON.stringify({ id: 7, method: "turn/start", params: { scenario: "limit" } }) + "\n");
  await waitFor(() => output.join("").includes('"code":429') && output.join("").includes('"usageLimitExceeded"'), 4000, errors);
  await delay(750);
  assert.equal(await currentAccount(state), "first");
  const trace = async () => (await fs.readFile(path.join(root, "trace.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
  assert.deepEqual(await trace(), [
    { profile: "first", launch: "backend" }, { profile: "first", turn: "text" }, { profile: "first", turn: "limit" },
  ]);

  const firstBackendPid = await fs.readFile(path.join(state, "codex.pid"), "utf8");
  child.stdin.write(JSON.stringify({ method: "test/crash" }) + "\n");
  await waitFor(async () => {
    try { return (await fs.readFile(path.join(state, "codex.pid"), "utf8")) !== firstBackendPid; } catch { return false; }
  }, 5000, errors);
  child.stdin.write(JSON.stringify({ id: 9, method: "test/ping" }) + "\n");
  await waitFor(() => output.join("").includes('"id":9') && output.join("").includes('"profile":"first"'), 3000, errors);

  await fs.writeFile(path.join(dataDir, "accounts.json"), JSON.stringify({
    autoSwitch: true,
    startupSelectionMode: 2,
    accounts: [
      { id: "first", name: "First", codexHome: firstHome, enabled: true },
      { id: "second", name: "Second", codexHome: secondHome, enabled: true },
      { id: "third", name: "Third", codexHome: thirdHome, enabled: true },
    ],
  }));
  child.stdin.write(JSON.stringify({ id: 10, method: "turn/start", params: { scenario: "hold" } }) + "\n");
  await waitFor(() => output.join("").includes('"id":10,"result":{"turn":{"id":"held-turn"'), 4000, errors);
  const runtimeId = JSON.parse(await fs.readFile(path.join(state, "launcher.json"), "utf8")).runtimeId;
  await fs.writeFile(path.join(state, "switch-request.json"), JSON.stringify({ accountId: "third", runtimeId }));
  await delay(750);
  assert.equal(await currentAccount(state), "first", "manual switch must wait for turn/completed");
  child.stdin.write(JSON.stringify({ method: "test/complete" }) + "\n");
  await waitFor(async () => (await currentAccount(state)) === "third", 5000, errors);
  assert.deepEqual((await trace()).filter(row => row.turn === "limit"), [{ profile: "first", turn: "limit" }]);
  const retiredPid = Number(firstBackendPid);
  assert.throws(() => process.kill(retiredPid, 0), { code: "ESRCH" });
  await assert.rejects(fs.access(path.join(root, "backend-overlap")));
  child.stdin.end();
  const shutdown = setTimeout(() => child.kill("SIGKILL"), 4000);
  try { assert.equal(await exited, 0, errors.join("")); }
  finally { clearTimeout(shutdown); }
});

async function currentAccount(dataDir) {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, "current-account.json"), "utf8")).accountId;
  } catch {
    return undefined;
  }
}

async function waitFor(predicate, timeoutMs, errors) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(25);
  }
  assert.fail(`Timed out waiting for launcher state. stderr: ${errors.join("")}`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
