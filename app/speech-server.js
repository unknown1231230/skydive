// Runs the bundled Whisper for as long as the app is open. Does nothing when
// the app has no bundled copy or another one is already answering.
const { spawn } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const { part, exe } = require("./parts");
const { endpoint, ready } = require("./local-services");

let child, starting, quitting;
function taken(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    s.setTimeout(400, () => (s.destroy(), resolve(false)));
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}
const answering = () =>
  ready("whisper", fetch).then(
    () => true,
    () => false,
  );
async function launch() {
  const program = part("whisper", "whisper-server" + exe);
  const model = part("whisper", "model.bin");
  if (!program || !model) {
    // Whoever opened the app may have started speech alongside it. Loading a
    // large model takes a few seconds, so don't call it missing yet.
    while (process.uptime() < 40 && !quitting && !(await answering()))
      await new Promise((resolve) => setTimeout(resolve, 250));
    return;
  }
  if (await answering()) return;
  // Something else owns the usual port. Use our own instead of talking to it.
  if (await taken(Number(new URL(endpoint("whisper")).port)))
    process.env.OPENSKY_WHISPER_PORT = String(await freePort());
  const { port } = new URL(endpoint("whisper"));
  const threads = Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)));
  child = spawn(
    program,
    ["-m", model, "--host", "127.0.0.1", "--port", port, "-t", String(threads)],
    {
      stdio: "ignore",
      windowsHide: true,
      cwd: require("node:path").dirname(program),
    },
  );
  const mine = child;
  const gone = () => {
    if (child === mine) child = starting = undefined;
  };
  child.once("exit", gone).once("error", gone);
  for (let i = 0; i < 80 && child === mine && !quitting; i++) {
    if (await answering()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
// Safe to call before every voice session. Restarts speech if it has stopped.
function start() {
  if (quitting) return Promise.resolve();
  return (starting ??= launch().finally(() => {
    if (!child) starting = undefined;
  }));
}
function stop() {
  quitting = true;
  child?.kill();
}
module.exports = { start, stop };
