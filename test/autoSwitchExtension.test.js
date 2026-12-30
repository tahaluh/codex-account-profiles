const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { writeFakeCodex, fakeCodexEnv } = require("./fakeCodex");
const { hostRuntimeDir } = require("../bin/data-dir");

test("the extension probes and follows automatic switches only when autoSwitch is on", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-auto-extension-"));
  const data = path.join(root, "data");
  const mock = path.join(root, "mock");
  const trace = path.join(root, "trace");
  await Promise.all([data, mock].map(directory => fs.mkdir(directory, { recursive: true })));
  const accounts = await Promise.all(["first", "second"].map(async (id, priority) => {
    const codexHome = path.join(root, id);
    await fs.mkdir(codexHome);
    return { id, name: id, codexHome, enabled: true, priority };
  }));
  await writeFakeCodex(mock, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const profile = path.basename(process.env.CODEX_HOME);
const send = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const m = JSON.parse(line);
  if (m.method === "initialize") send(m.id, {});
  if (m.method === "account/rateLimits/read") {
    fs.appendFileSync(process.env.TEST_TRACE, profile + "\\n");
    send(m.id, { rateLimits: { primary: { usedPercent: profile === "first" ? 90 : 10 } } });
  }
});
`);
  const originalEnv = { ...process.env };
  Object.assign(process.env, fakeCodexEnv(mock), { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, "default"),
    CODEX_SHARED_HOME: path.join(root, "shared"), TEST_TRACE: trace });

  const settings = {};
  const commands = {};
  const terminals = [];
  const prompts = [];
  const intervals = [];
  let picks = 0;
  const disposable = { dispose() {} };
  const vscode = {
    workspace: {
      getConfiguration: () => ({
        get: (key, fallback) => key in settings ? settings[key] : fallback,
        inspect: () => undefined,
        update: async () => {},
      }),
      onDidChangeConfiguration: () => disposable,
    },
    extensions: { getExtension: () => undefined, onDidChange: () => disposable },
    window: {
      createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }),
      registerWebviewViewProvider: () => disposable,
      showWarningMessage: async () => undefined,
      showInformationMessage: async message => { prompts.push(message); return message.startsWith("Use Codex account") ? "Switch" : undefined; },
      showQuickPick: async choices => { picks++; return choices[0]; },
      createTerminal: options => { terminals.push(options); return { show() {}, sendText() {}, creationOptions: options }; },
    },
    commands: { registerCommand: (name, run) => { commands[name] = run; return disposable; }, executeCommand: async () => {} },
    env: { shell: "/bin/sh" },
    StatusBarAlignment: { Left: 1 }, ConfigurationTarget: { Global: 1 },
  };
  const load = Module._load;
  Module._load = function (request, ...args) { return request === "vscode" ? vscode : load.call(this, request, ...args); };
  const realInterval = global.setInterval;
  global.setInterval = (run, ms) => { intervals.push({ run, ms }); return { unref() {} }; };
  const memento = initial => {
    const values = { ...initial };
    return { get: (key, fallback) => key in values ? values[key] : fallback, update: async (key, value) => { values[key] = value; } };
  };
  const context = {
    globalState: memento({ "codexAccountProfiles.accounts": accounts, "codexAccountProfiles.nativeIntegrationPrompted": true }),
    workspaceState: memento(),
    globalStorageUri: { fsPath: data },
    storageUri: { fsPath: path.join(root, "workspace") },
    extensionPath: path.resolve(__dirname, ".."),
    extension: { id: "tahaluh.tahaluh-codex-account-switcher" },
    subscriptions: [],
  };
  const extension = require("../dist/extension");
  t.after(async () => {
    await extension.deactivate();
    Module._load = load;
    global.setInterval = realInterval;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await delay(200);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  extension.activate(context);
  const probed = async () => (await fs.readFile(trace, "utf8").catch(() => "")).split("\n").filter(Boolean);
  const monitor = async () => { for (const timer of intervals.filter(timer => timer.ms === 5000)) timer.run(); await delay(400); };
  await delay(300);

  const dir = hostRuntimeDir(data, process.pid);
  const now = Date.now();
  const write = (name, value) => fs.writeFile(path.join(dir, name), JSON.stringify(value));
  await fs.mkdir(dir, { recursive: true });
  await write("launcher.json", { pid: process.pid, hostPid: process.pid, runtimeId: "run", accountId: "second", startedAt: now, updatedAt: now });
  await write("current-account.json", { accountId: "second", runtimeId: "run", startedAt: now });
  await write("auto-switch.json", { accountId: "second", previousId: "first", runtimeId: "run" });
  const selected = async () => JSON.parse(await fs.readFile(path.join(dir, "host-selection.json"), "utf8")).accountId;

  // Off (the default): manual pick, no quota reads, and runtime events are left alone.
  await commands["codexAccountProfiles.startCodex"]();
  await monitor();
  assert.equal(picks, 1);
  assert.equal(terminals.at(-1).env.CODEX_ACCOUNT_PROFILES_ACCOUNT_ID, "first");
  assert.deepEqual(await probed(), []);
  assert.equal(await selected(), undefined);
  await fs.access(path.join(dir, "auto-switch.json"));

  settings.autoSwitch = true;
  await commands["codexAccountProfiles.startCodex"]();
  assert.equal(picks, 1);
  assert.equal(terminals.at(-1).env.CODEX_ACCOUNT_PROFILES_ACCOUNT_ID, "second");
  assert.ok(prompts.includes("Use Codex account 'second'?"));
  assert.deepEqual((await probed()).sort(), ["first", "second"]);

  await monitor();
  assert.equal(await selected(), "second");
  await assert.rejects(fs.access(path.join(dir, "auto-switch.json")));

  // Disabling automatic switching while its quota request is in flight must
  // prevent the completed decision from queuing a profile change.
  settings.cooldownMinutes = 0;
  await context.globalState.update("codexAccountProfiles.rateLimitCache", {
    first: { result: { rateLimits: { primary: { usedPercent: 0 } } }, checkedAt: Date.now() },
  });
  const update = context.globalState.update;
  let disabledDuringRead = false;
  context.globalState.update = async (key, value) => {
    await update(key, value);
    if (key === "codexAccountProfiles.rateLimitCache") {
      settings.autoSwitch = false;
      disabledDuringRead = true;
    }
  };
  const eventAt = Date.now();
  await write("rate-limit-trigger.json", { accountId: "second", detectedAt: eventAt });
  await write("turn-finished.json", { accountId: "second", finishedAt: eventAt });
  await monitor();
  assert.equal(disabledDuringRead, true);
  assert.equal(await selected(), "second");
  await assert.rejects(fs.access(path.join(dir, "switch-request.json")));
});
