const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { bundledCodex, cliSettingBackup, isManagedLauncher, enableNativeIntegration, disableNativeIntegration } = require("../dist/nativeLauncher");

test("bundled CLI follows the extension path after an update, even when the old executable still exists", () => {
  const first = "C:\\VS Code\\openai.chatgpt-1";
  const second = "C:\\VS Code\\openai.chatgpt-2";
  const suffix = "\\bin\\windows-x86_64\\codex.exe";
  const exists = file => [first + suffix, second + suffix].includes(file);
  assert.equal(bundledCodex(first, exists, "win32", "x64"), first + suffix);
  assert.equal(bundledCodex(second, exists, "win32", "x64"), second + suffix);
  assert.equal(bundledCodex(second, () => false, "win32", "x64"), undefined);
  assert.equal(bundledCodex(undefined, exists, "win32", "x64"), undefined);
  assert.equal(bundledCodex("/vs/codex", () => true, "darwin", "arm64"), "/vs/codex/bin/macos-aarch64/codex");
  assert.equal(bundledCodex("/vs/codex", () => true, "linux", "x64"), "/vs/codex/bin/linux-x86_64/codex");
});

test("enabling and upgrading managed paths preserves a custom value and supports rollback", async () => {
  const root = "C:\\VS Code\\storage";
  const legacy = root + "\\bin\\codex-account-profiles.cmd";
  const launcher = root + "\\bin\\windows-x64\\" + "a".repeat(64) + "\\codex-account-profiles.exe";
  let global = "C:\\custom\\codex.exe", previous, override = false;
  const settings = {
    globalValue: () => global,
    hasWorkspaceOverride: () => override,
    isManaged: file => isManagedLauncher(file, root, "publisher.extension", "win32"),
    previous: () => previous,
    savePrevious: async value => { previous = value; },
    update: async value => { global = value; },
  };
  await enableNativeIntegration(settings, legacy);
  await enableNativeIntegration(settings, launcher);
  assert.equal(global, launcher);
  await disableNativeIntegration(settings);
  assert.equal(global, "C:\\custom\\codex.exe");
  assert.equal(previous, undefined);
  global = undefined;
  await enableNativeIntegration(settings, launcher);
  await disableNativeIntegration(settings);
  assert.equal(global, undefined);
  await enableNativeIntegration(settings, launcher);
  global = "C:\\updated\\codex.exe";
  await disableNativeIntegration(settings);
  assert.equal(global, "C:\\updated\\codex.exe");
  override = true;
  await assert.rejects(enableNativeIntegration(settings, launcher), /workspace override/);
  assert.equal(global, "C:\\updated\\codex.exe");
});

test("CLI setting backup survives consecutive enable and disable cycles and migration", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-cli-setting-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "native-cli-previous.json");
  const legacy = () => ({ hadGlobalValue: true, value: "before upgrade" });
  let current = "managed";
  const settings = () => ({
    ...cliSettingBackup(file, legacy),
    globalValue: () => current,
    hasWorkspaceOverride: () => false,
    isManaged: value => value === "managed",
    update: async value => { current = value; },
  });
  await disableNativeIntegration(settings());
  assert.equal(current, "before upgrade");
  assert.equal(settings().previous(), undefined);
  current = undefined;
  await enableNativeIntegration(settings(), "managed");
  await disableNativeIntegration(settings());
  assert.equal(current, undefined);
  current = "new custom CLI";
  await enableNativeIntegration(settings(), "managed");
  await disableNativeIntegration(settings());
  assert.equal(current, "new custom CLI");
});

const windows = process.platform === "win32" && process.arch === "x64";

async function nativeFixture(t, script, args = []) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "launcher с пробелом & "));
  const bin = path.join(root, "bin");
  const exe = path.join(bin, "windows-x64", "fixture", "codex-account-profiles.exe");
  await fs.mkdir(path.dirname(exe), { recursive: true });
  await fs.copyFile(path.join(__dirname, "../bin/windows-x64/codex-account-profiles.exe"), exe);
  await fs.writeFile(path.join(bin, "windows-runtime.txt"), process.env.CODEX_TEST_ELECTRON_EXECUTABLE || process.execPath);
  await fs.writeFile(path.join(bin, "codex-account-profiles"), script);
  const child = spawn(exe, args, { shell: false, stdio: ["pipe", "pipe", "pipe"] });
  const result = once(child, "close");
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8").on("data", data => { stdout += data; });
  child.stderr.setEncoding("utf8").on("data", data => { stderr += data; });
  t.after(async () => {
    child.kill();
    await result.catch(() => undefined);
    await fs.rm(root, { recursive: true, force: true });
  });
  return { child, result, root, stdout: () => stdout, stderr: () => stderr };
}

test("Windows EXE passes JSON-RPC, arguments, EOF, stderr and exit status", { skip: !windows, timeout: 10_000 }, async (t) => {
  const args = ["app-server", "", "quoted \"value\" \\", "юникод & | % ! ^", "backslash\\\"quote"];
  const fixture = await nativeFixture(t, `
    require('node:readline').createInterface({ input: process.stdin })
      .on('line', line => {
        const request = JSON.parse(line);
        process.stdout.write(JSON.stringify({ id: request.id, result: { method: request.method,
          args: process.argv.slice(2), root: process.env.CODEX_ACCOUNT_PROFILES_DATA, electron: process.env.ELECTRON_RUN_AS_NODE } }) + '\\n');
      })
      .on('close', () => { process.stderr.write('input closed'); process.exitCode = 37; });
  `, args);
  fixture.child.stdin.end(JSON.stringify({ id: 1, method: "initialize" }) + "\n");
  assert.deepEqual(await fixture.result, [37, null], fixture.stderr());
  assert.deepEqual(JSON.parse(fixture.stdout()), { id: 1, result: { method: "initialize", args, root: fixture.root, electron: "1" } });
  assert.equal(fixture.stderr(), "input closed");
});

test("forcibly stopping the Windows EXE terminates its descendants", { skip: !windows, timeout: 10_000 }, async (t) => {
  const fixture = await nativeFixture(t, `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
      { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('spawn', () => console.log(JSON.stringify([process.pid, child.pid])));
    setInterval(() => {}, 1000);
  `);
  while (!fixture.stdout().includes("\n")) {
    assert.equal(fixture.child.exitCode, null, fixture.stderr());
    await delay(10, undefined, { signal: t.signal });
  }
  const pids = JSON.parse(fixture.stdout());
  fixture.child.kill("SIGKILL");
  await fixture.result;
  for (const pid of pids) {
    const alive = () => { try { process.kill(pid, 0); return true; } catch (error) { assert.equal(error.code, "ESRCH"); return false; } };
    while (alive()) await delay(10, undefined, { signal: t.signal });
  }
});
