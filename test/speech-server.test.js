const assert = require("node:assert/strict");
const test = require("node:test");
const http = require("node:http");

test("pressing the mic while speech is still loading waits for it", async () => {
  const server = http.createServer((_, reply) => {
    reply.setHeader("content-type", "application/json");
    reply.end('{"status":"ok"}');
  });
  const port = await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server.address().port)),
  );
  await new Promise((resolve) => server.close(resolve));
  process.env.OPENSKY_WHISPER_PORT = String(port);
  process.env.SKYDIVE_PARTS = "";
  const { start } = require("../app/speech-server");
  const { ready } = require("../app/local-services");
  await assert.rejects(ready("whisper", fetch));
  setTimeout(() => server.listen(port, "127.0.0.1"), 700);
  const began = Date.now();
  await start();
  assert.ok(Date.now() - began >= 600);
  await ready("whisper", fetch);
  server.close();
  server.closeAllConnections();
});
