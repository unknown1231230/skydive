const assert = require("node:assert/strict");
const test = require("node:test");
const { Server } = require("../app/codex");

function server(authUrl) {
  const s = Object.create(Server.prototype);
  s.request = async (method, params) => {
    assert.equal(method, "account/login/start");
    assert.deepEqual(params, { type: "chatgpt" });
    return { loginId: "a", authUrl };
  };
  return s;
}
test("sign-in opens OpenAI's page and waits for it to finish", async () => {
  const s = server("https://auth.openai.com/oauth/authorize?x=1");
  const opened = [];
  await s.login(async (url) => {
    opened.push(url);
    setTimeout(() => {
      s.signedIn({ loginId: "someone else", success: true });
      s.signedIn({ loginId: "a", success: true });
    });
  });
  assert.equal(opened.length, 1);
});
test("sign-in never opens another site, and failures are reported", async () => {
  for (const url of [
    "https://openai.com.evil.test/",
    "http://auth.openai.com/",
  ])
    await assert.rejects(server(url).login(assert.fail), /unexpected/);
  const s = server("https://auth.openai.com/");
  await assert.rejects(
    s.login(async () =>
      setTimeout(() => s.signedIn({ success: false, error: "Denied" })),
    ),
    /Denied/,
  );
});
