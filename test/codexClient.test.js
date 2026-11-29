const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { readIdentity } = require("../dist/codexClient");
const { fakeCodexEnv, writeFakeCodex } = require("./fakeCodex");

test("app-server handles fast and slow responses, stage-specific deadlines, and cancellation", { timeout: 30_000 }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rpc-"));
  const previous = { ...process.env };
  process.env = fakeCodexEnv(root);
  t.after(async () => { process.env = previous; await fs.rm(root, { recursive: true, force: true }); });
  await writeFakeCodex(root, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const mode = path.basename(process.env.CODEX_HOME);
const send = (message, result) => console.log(JSON.stringify({ id: message.id, result }));
fs.writeFileSync(path.join(process.env.CODEX_HOME, 'pid'), String(process.pid));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize' && mode !== 'no-init') send(msg, {});
  if (msg.method === 'account/read') {
    fs.writeFileSync(path.join(process.env.CODEX_HOME, 'account-read'), '');
    if (mode === 'fast' || mode === 'slow') {
      setTimeout(() => send(msg, { account: { email: 'test@example.invalid' } }), mode === 'slow' ? 10780 : 0);
    }
  }
});
`);
  async function profile(mode) {
    const codexHome = path.join(root, mode);
    await fs.mkdir(codexHome);
    return { codexHome };
  }
  async function assertExited(account, active = true) {
    const pidFile = path.join(account.codexHome, "pid");
    if (!active) return assert.rejects(fs.access(pidFile), { code: "ENOENT" });
    const pid = Number(await fs.readFile(pidFile, "utf8"));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  }
  for (const mode of ["fast", "slow"]) {
    const account = await profile(mode);
    assert.equal((await readIdentity(account)).email, "test@example.invalid");
    await assertExited(account);
  }
  const noInitialize = await profile("no-init");
  await assert.rejects(readIdentity(noInitialize, { initializeTimeoutMs: 800 }), /initialize after 800 ms/);
  await assertExited(noInitialize);
  const noReply = await profile("no-reply");
  await assert.rejects(readIdentity(noReply, { timeoutMs: 200 }), /account\/read after 200 ms/);
  await assertExited(noReply);

  const cancelled = await profile("cancel");
  const controller = new AbortController();
  const waiting = assert.rejects(readIdentity(cancelled, { signal: controller.signal }), { name: "AbortError" });
  const started = path.join(cancelled.codexHome, "account-read");
  for (let attempt = 0; attempt < 300; attempt++) {
    try { await fs.access(started); break; } catch { await delay(10); }
  }
  controller.abort();
  await waiting;
  await assertExited(cancelled);
  const preCancelled = await profile("pre-cancelled");
  await assert.rejects(readIdentity(preCancelled, { signal: controller.signal }), { name: "AbortError" });
  await assertExited(preCancelled, false);
});
