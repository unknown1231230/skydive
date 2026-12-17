// One long-lived helper reads real controls through Windows UI Automation, or
// through Accessibility on a Mac (native/desk.swift).
// The old path compiled a new helper for every click.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { part } = require("./parts");

const mac = process.platform === "darwin";
function macHelper() {
  const program = part("desk");
  if (!program)
    throw Error(
      "The control helper is missing. Run scripts/build-mac-helper.sh.",
    );
  return [program, []];
}
function windowsHelper() {
  const root = process.env.SystemRoot || "C:\\Windows";
  const script = fs.readFileSync(path.join(__dirname, "desk.ps1"), "utf8");
  const file = path.join(
    require("node:os").tmpdir(),
    "opensky-desk-" + process.pid + "-" + ++copies + ".ps1",
  );
  fs.writeFileSync(file, "\ufeff" + script);
  return [
    path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Mta",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      file,
    ],
    file,
  ];
}

let installed;
let copies = 0;
class Desk {
  constructor(start = spawn) {
    this.start = start;
    this.pending = new Map();
    this.seq = 0;
  }
  open() {
    if (this.child) return this.child;
    const [program, args, file] = mac ? macHelper() : windowsHelper();
    const child = this.start(program, args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.child = child;
    const gone = () => {
      if (this.child !== child) return;
      this.child = null;
      for (const done of this.pending.values()) done(null);
      this.pending.clear();
      if (file) fs.rm(file, { force: true }, () => {});
    };
    child.once("error", gone).once("exit", gone);
    child.stdin.on("error", gone);
    require("node:readline")
      .createInterface({ input: child.stdout })
      .on("line", (line) => {
        try {
          const { id, value } = JSON.parse(line);
          this.pending.get(id)?.(value);
        } catch {}
      });
    return child;
  }
  // A stuck app must not stall the assistant. Restart the helper and carry on.
  run(op, data = {}, timeout = 1600) {
    const fresh = !this.child;
    const child = this.open();
    const id = ++this.seq;
    return new Promise((resolve) => {
      const done = (value) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(value);
      };
      const timer = setTimeout(
        () => {
          done(null);
          if (this.child === child) this.close();
        },
        // Reading a long page holds up what comes after it.
        timeout + (fresh ? 6000 : 0) + (this.reading ? 6000 : 0),
      );
      this.pending.set(id, done);
      child.stdin.write(
        JSON.stringify({ id, op, self: process.pid, ...data }) + "\n",
      );
    });
  }
  list() {
    return this.run("list");
  }
  // The names at a point, from the control up to what it is in. Much quicker
  // than reading every window again.
  at(p) {
    return mac ? null : this.run("at", { x: p.x, y: p.y });
  }
  // All words in the window that is in use, also what is scrolled out of sight.
  async read(window = 0) {
    if (mac) return null;
    this.reading = (this.reading || 0) + 1;
    try {
      return await this.run("read", { window: String(window) }, 6000);
    } finally {
      this.reading--;
    }
  }
  focus(window) {
    return this.run("focus", { window });
  }
  // Closes windows like their X does.
  shut(windows) {
    return this.run("shut", { windows });
  }
  // Names of the programs that are running, also without a window.
  running() {
    return this.run("running", {}, 3000);
  }
  quit(name) {
    return this.run("quit", { name }, 5000);
  }
  show(window, how) {
    return this.run(
      "show",
      {
        window,
        how: mac ? how : { minimize: 6, maximize: 3, restore: 9 }[how],
      },
      5000,
    );
  }
  // Returns where the window really ended up. w and c of 0 keep its size.
  place(window, x, y, w = 0, c = 0) {
    return this.run("place", { window, x, y, w, c }, 3000);
  }
  // { gap, size, mode, icons: [[name, x, y]] } for everything on the desktop.
  icons() {
    return this.run("icons", {}, 6000);
  }
  // mode: "grid", "free", or the mode of a layout being put back.
  arrange(icons, mode) {
    return this.run("arrange", { icons, mode: String(mode) }, 8000);
  }
  // Mac only. Windows gets these as ordinary keys.
  key(name) {
    return this.run("key", { name });
  }
  media(action, app = "") {
    return this.run("media", { do: action, app }, 5000);
  }
  // Listing installed apps takes seconds, so it gets its own helper and is
  // remembered for as long as the app runs.
  apps() {
    installed ??= (async () => {
      const helper = new Desk(this.start);
      const list = await helper.run("apps", {}, 12000);
      helper.close();
      if (!list) installed = null;
      return list || [];
    })();
    return installed;
  }
  close() {
    const child = this.child;
    if (!child) return;
    child.kill();
  }
}
module.exports = { Desk };
