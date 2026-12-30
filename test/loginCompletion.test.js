const test = require("node:test");
const assert = require("node:assert/strict");
const { AccountStore } = require("../dist/accountStore");
const { loginCompletion } = require("../dist/loginCompletion");

test("poll and terminal close share verification and finalize once", async () => {
  const verification = Promise.withResolvers();
  const saving = Promise.withResolvers();
  const startedSaving = Promise.withResolvers();
  let verifications = 0, finalizations = 0, discards = 0, stopped = 0;
  const login = loginCompletion({
    verify: () => { verifications++; return verification.promise; },
    finalize: async () => { finalizations++; startedSaving.resolve(); await saving.promise; },
    discard: async () => { discards++; },
    stopWatching: () => { stopped++; },
  });
  const polls = [login.poll(), login.poll(), login.poll()];
  const closes = [login.close(), login.close()];
  verification.resolve({ email: "synthetic@example.invalid" });
  await startedSaving.promise;
  assert.equal(verifications, 1);
  assert.equal(finalizations, 1);
  saving.resolve();
  await Promise.all([...polls, ...closes, login.poll()]);
  assert.equal(discards, 0);
  assert.equal(stopped, 1);
});

test("terminal close rechecks a negative in-flight result, then discards once on failure", async () => {
  const early = Promise.withResolvers();
  let reads = 0, discards = 0;
  const login = loginCompletion({
    verify: () => ++reads === 1 ? early.promise : Promise.reject(new Error("offline")),
    finalize: async () => assert.fail("unexpected finalization"),
    discard: async error => { discards++; assert.match(error.message, /offline/); },
    stopWatching() {},
  });
  const first = login.poll();
  const closing = login.close();
  early.resolve(undefined);
  await Promise.all([first, closing, login.close(), login.poll()]);
  assert.equal(reads, 2);
  assert.equal(discards, 1);
});

test("cancellation releases a pending login once", async () => {
  const started = Promise.withResolvers();
  let discards = 0;
  const login = loginCompletion({
    verify: signal => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      started.resolve();
    }),
    finalize: async () => assert.fail("unexpected finalization"),
    discard: async () => { discards++; },
    stopWatching() {},
  });
  const polling = login.poll();
  await started.promise;
  await Promise.all([login.cancel(), login.cancel(), polling]);
  assert.equal(discards, 1);
});

test("concurrent registrations use the latest committed registry and are idempotent by id", async () => {
  const { setTimeout: delay } = require("node:timers/promises");
  let value = [], writes = 0;
  const state = {
    get: () => value,
    update: async (_, next) => {
      await delay(20);
      value = next;
      writes++;
    },
  };
  const first = new AccountStore(state);
  const second = new AccountStore(state);
  const add = (store, id) => store.addProfile({ id, name: id, enabled: true, codexHome: id });
  await Promise.all([add(first, "a"), add(second, "b"), add(second, "a")]);
  assert.deepEqual(first.all().map(({ id, priority }) => [id, priority]), [["a", 0], ["b", 1]]);
  assert.equal(writes, 2);
  assert.deepEqual(second.all(), new AccountStore(state).all());
});
