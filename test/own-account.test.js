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
