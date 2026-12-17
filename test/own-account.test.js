const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { OwnAccount } = require("../app/own-account");

test("Skydive can have its own ChatGPT sign-in and give it up again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-"));
  const env = {};
  const own = new OwnAccount(dir, env);
  assert.equal(own.apply(), "");
  assert.equal("CODEX_HOME" in env, false);
  // Cancelled: the shared sign-in stays in use.
  await assert.rejects(
    own.change(async () => {
      throw Error("Sign-in was cancelled.");
    }),
    /cancelled/,
  );
  assert.equal("CODEX_HOME" in env, false);
  let used;
  const name = await own.change(async (home) => {
    used = home;
    assert.ok(fs.existsSync(home));
    return "someone@example.com";
  });
  assert.equal(name, "someone@example.com");
  assert.equal(env.CODEX_HOME, used);
  // Still so after a restart.
  const later = {};
  assert.equal(new OwnAccount(dir, later).apply(), used);
  assert.equal(later.CODEX_HOME, used);
  // Cancelling a second change keeps the first.
  await assert.rejects(own.change(() => Promise.reject(Error("no"))));
  assert.equal(env.CODEX_HOME, used);
  own.share();
  assert.equal("CODEX_HOME" in env, false);
  assert.equal(new OwnAccount(dir, {}).home, "");
  const set = { CODEX_HOME: "C:/elsewhere" };
  new OwnAccount(dir, set).apply();
  assert.equal(set.CODEX_HOME, "C:/elsewhere");
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("backup accounts take over when one is used up, and give way again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-"));
  const env = {};
  const own = new OwnAccount(dir, env);
  const as = (email) => async () => ({ email });
  await own.change(as("a@example.com"));
  const a = env.CODEX_HOME;
  await own.add(as("b@example.com"));
  await own.add(as("c@example.com"));
  // The same account twice is no backup.
  await assert.rejects(own.add(as("b@example.com")), /already/);
  await assert.rejects(own.add(as("a@example.com")), /already/);
  const emails = (o) => o.all.map((x) => x.email);
  // Each has a folder of its own, however quickly they come.
  assert.equal(new Set(own.all.map((x) => x.folder)).size, 3);
  assert.deepEqual(emails(own), [
    "a@example.com",
    "b@example.com",
    "c@example.com",
  ]);
  // Kept after a restart, and the main one is used first.
  const later = {};
  assert.deepEqual(emails(new OwnAccount(dir, later)), emails(own));
  assert.equal(new OwnAccount(dir, later).choose(), a);
  const now = 1000;
  assert.equal(own.spent(now + 5000, now).email, "b@example.com");
  assert.notEqual(env.CODEX_HOME, a);
  // A new conversation still leaves out the used-up one.
  own.choose(now + 10);
  assert.equal(own.current.email, "b@example.com");
  assert.equal(own.spent(now + 9000, now).email, "c@example.com");
  assert.equal(own.spent(now + 7000, now), null);
  assert.equal(own.freeAt(now), now + 5000);
  // Once the first is free again, new conversations go back to it.
  own.choose(now + 6000);
  assert.equal(own.current.email, "a@example.com");
  assert.equal(env.CODEX_HOME, a);
  // A different main account keeps the backups.
  await own.change(as("d@example.com"));
  assert.deepEqual(emails(own), [
    "d@example.com",
    "b@example.com",
    "c@example.com",
  ]);
  // Removing the one in use goes on with another.
  const then = now + 20000;
  assert.equal(own.spent(then + 99999, then).email, "b@example.com");
  const b = own.current.folder;
  assert.ok(own.drop(b));
  assert.equal(own.all.length, 2);
  assert.notEqual(own.current.folder, b);
  assert.ok(!own.drop(""));
  // The ChatGPT app's account as the main one. Backups stay.
  own.share();
  assert.equal(own.all[0].folder, "");
  assert.deepEqual(emails(own).slice(1), ["c@example.com"]);
  assert.equal(new OwnAccount(dir, {}).all.length, 2);
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a main account whose email Skydive never stored is no backup of itself", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-"));
  fs.mkdirSync(path.join(dir, "chatgpt-1"));
  fs.writeFileSync(
    path.join(dir, "account.json"),
    JSON.stringify({ folder: "chatgpt-1" }),
  );
  const own = new OwnAccount(dir, {});
  const as = (email) => async () => ({ email });
  await assert.rejects(
    own.add(as("a@example.com"), "a@example.com"),
    /already/,
  );
  await own.add(as("b@example.com"), "a@example.com");
  assert.deepEqual(
    own.all.map((x) => x.email),
    ["a@example.com", "b@example.com"],
  );
  assert.equal(own.all[0].folder, "chatgpt-1");
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(dir, { recursive: true, force: true });
});
