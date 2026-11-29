const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const test = require("node:test");
const { writeFakeCodex, fakeCodexEnv } = require("./fakeCodex");
const { hostRuntimeDir } = require("../bin/data-dir");

async function arrange(t, { preference, startupSelectionMode = 2 } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-startup-rpc-"));
  const data = path.join(root, "data");
  const bin = path.join(data, "bin");
  const mock = path.join(root, "mock");
  const shared = path.join(root, "shared");
  const trace = path.join(root, "trace");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.cp(path.join(__dirname, "../bin"), bin, { recursive: true });
  await fs.mkdir(path.join(shared, "sessions"), { recursive: true });
  await fs.writeFile(path.join(shared, "config.toml"), 'model = "synthetic-model"\n');
  const history = path.join(shared, "sessions", "fixture.jsonl");
  await fs.writeFile(history, '{"id":"saved","text":"Synthetic saved conversation"}\n');
  await fs.mkdir(mock);
  const accounts = await Promise.all(["first", "second"].map(async id => {
    const codexHome = path.join(root, id);
    await fs.mkdir(codexHome);
    return { id, codexHome, enabled: true, email: id + "@example.invalid" };
  }));
  await fs.writeFile(path.join(data, "accounts.json"), JSON.stringify({ accounts, startupSelectionMode }));
  const runtime = hostRuntimeDir(data, process.pid);
  await fs.mkdir(runtime, { recursive: true });
  await fs.writeFile(path.join(runtime, "host-selection.json"),
    JSON.stringify({ hostPid: process.pid, writtenAt: Date.now(), accountId: preference }));
  await writeFakeCodex(mock, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const log = row => fs.appendFileSync(process.env.TEST_TRACE, JSON.stringify(row) + "\\n");
if (process.argv.includes("exec")) {
  log({method:"startup-probe"});
  setTimeout(() => process.exit(1), 3500);
} else {
  const home = process.env.CODEX_HOME;
  const seen = new Set();
  let queue = Promise.resolve();
  const send = message => process.stdout.write(JSON.stringify(message) + "\\n");
  require("node:readline").createInterface({input:process.stdin}).on("line", line => {
    const m = JSON.parse(line);
    log({ method:m.method, params:m.method === "initialized" ? m.params : undefined });
    queue = queue.then(async () => {
      let result = {};
      if (m.method === "initialize") await new Promise(resolve => setTimeout(resolve, 350));
      if (m.method === "initialized") {
        send({method:"config/ready",params:{source:"backend"}});
        return;
      }
      if (m.method === "config/read") {
        const sqliteHome = process.argv.find(arg => arg.startsWith("sqlite_home="));
        result = {config:fs.readFileSync(path.join(home,"config.toml"),"utf8"),sqliteHome:JSON.parse(sqliteHome.slice("sqlite_home=".length))};
      }
      if (m.method === "thread/list" || m.method === "thread/read") {
        const saved = JSON.parse(fs.readFileSync(path.join(home,"sessions","fixture.jsonl"),"utf8"));
        result = m.method === "thread/list" ? {data:[saved]} : {thread:saved};
      }
      if (m.method === "model/list") result = {data:[{id:"synthetic-model"}]};
      if (m.method === "account/read") {
        if (String(m.id).startsWith("codex-account-profiles-internal-")) await new Promise(resolve => setTimeout(resolve, 1600));
        result = {account:{type:"chatgpt",email:path.basename(home)+"@example.invalid"}};
      }
      if (m.method === "turn/start") {
        if (["config/read","thread/list","thread/read","model/list"].some(method => !seen.has(method))) {
          send({id:m.id,error:{code:-32603,message:"Synthetic composer loading"}});
          return;
        }
        result = {turn:{id:"synthetic-turn",status:"completed"}};
      }
      seen.add(m.method);
      if (m.id !== undefined) send({id:m.id,result});
    }).catch(error => process.exitCode=1);
  });
}
`);

  let command = process.execPath;
  let args = [path.join(bin, "codex-account-profiles"), "app-server"];
  if (process.platform === "win32" && process.arch === "x64") {
    command = path.join(bin, "windows-x64", "test", "codex-account-profiles.exe");
    await fs.mkdir(path.dirname(command), { recursive: true });
    await fs.rename(path.join(bin, "windows-x64", path.basename(command)), command);
    await fs.writeFile(path.join(bin, "windows-runtime.txt"), process.execPath);
    args = ["app-server"];
  }
  const env = { ...fakeCodexEnv(mock), CODEX_HOME: path.join(root, "default"), CODEX_SHARED_HOME: shared,
    CODEX_ACCOUNT_PROFILES_DATA: data, TEST_TRACE: trace };
  for (const key of ["CODEX_ACCOUNT_PROFILES_ACCOUNT_ID", "CODEX_ACCOUNT_PROFILES_NATIVE_INTEGRATION",
    "CODEX_ACCOUNT_PROFILES_LAUNCHER_PID", "CODEX_ACCOUNT_PROFILES_HOST_PID",
    "CODEX_ACCOUNT_PROFILES_HOST_STARTED_AT"]) delete env[key];
  const child = spawn(command, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const closed = once(child, "close");
  const messages = [];
  let diagnostics = "";
  readline.createInterface({ input: child.stdout }).on("line", line => messages.push(JSON.parse(line)));
  child.stderr.on("data", chunk => { diagnostics += chunk; });
  let id = 0;
  const send = message => child.stdin.write(JSON.stringify(message) + "\n");
  async function waitFor(predicate, timeoutMs = 2500) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const result = messages.find(predicate);
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.fail("Timed out waiting for a client RPC frame: " + diagnostics);
  }
  async function request(method, params, timeoutMs) {
    const requested = ++id;
    send({ id: requested, method, params });
    const response = await waitFor(frame => frame.id === requested, timeoutMs);
    assert.equal(response.error, undefined, JSON.stringify(response.error));
    return response.result;
  }
  async function close() {
    child.stdin.end();
    const deadline = setTimeout(() => child.kill(), 1200);
    try { await closed; } finally { clearTimeout(deadline); }
  }
  return { request, send, waitFor, close, trace, shared, runtime, history };
}

test("a managed cold start reaches initialize while startup probes stand in for a slow network", async t => {
  const client = await arrange(t);
  try {
    await client.request("initialize", {}, 3000);
    const log = await fs.readFile(client.trace, "utf8");
    assert.doesNotMatch(log, /startup-probe|account\/rateLimits\/read/);
  } finally { await client.close(); }
});

test("the selected backend forwards the complete client bootstrap and preserves synthetic history and a turn", async t => {
  const client = await arrange(t, { preference: "second" });
  try {
    await client.request("initialize", {});
    client.send({ method: "initialized", params: { from: "client" } });
    assert.deepEqual((await client.waitFor(frame => frame.method === "config/ready")).params, { source: "backend" });
    const config = await client.request("config/read", {});
    assert.match(config.config, /synthetic-model/);
    assert.equal(config.sqliteHome, client.shared);
    assert.equal((await client.request("thread/list", {})).data[0].id, "saved");
    assert.equal((await client.request("thread/read", { threadId: "saved" })).thread.text, "Synthetic saved conversation");
    assert.equal((await client.request("model/list", {})).data[0].id, "synthetic-model");
    assert.equal((await client.request("turn/start", { threadId: "saved", input: [] })).turn.status, "completed");
    assert.equal((await client.request("account/read", {})).account.email, "second@example.invalid");
    const rows = (await fs.readFile(client.trace, "utf8")).trim().split("\n").map(JSON.parse);
    assert.deepEqual(rows.map(row => row.method),
      ["initialize", "initialized", "config/read", "thread/list", "thread/read", "model/list", "turn/start", "account/read"]);
    assert.deepEqual(rows[1].params, { from: "client" });
    const owned = JSON.parse(await fs.readFile(path.join(client.runtime, "launcher.json"), "utf8"));
    assert.equal(owned.hostPid, process.pid);
    assert.equal(owned.accountId, "second");
    assert.match(await fs.readFile(client.history, "utf8"), /Synthetic saved conversation/);
  } finally { await client.close(); }
});
