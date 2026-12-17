// A ChatGPT sign-in for Skydive alone. Normally it shares the one the ChatGPT
// app and Codex use on this computer. Codex keeps its sign-in in a folder, so
// another account is simply another folder.
const fs = require("node:fs");
const path = require("node:path");

class OwnAccount {
  constructor(directory, env = process.env) {
    this.directory = directory;
    this.file = path.join(directory, "account.json");
    this.env = env;
    this.shared = env.CODEX_HOME;
  }
  get home() {
    try {
      const { folder } = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const home = path.join(this.directory, path.basename(folder));
      return fs.existsSync(home) ? home : "";
    } catch {
      return "";
    }
  }
  // Every Codex that starts after this uses the chosen sign-in.
  apply() {
    const { home } = this;
    if (home) this.env.CODEX_HOME = home;
    else if (this.shared === undefined) delete this.env.CODEX_HOME;
    else this.env.CODEX_HOME = this.shared;
    return home;
  }
  // Signs in to a new folder first. Nothing changes unless that works.
  async change(signIn) {
    const old = this.home;
    const folder = "chatgpt-" + Date.now();
    const home = path.join(this.directory, folder);
    fs.mkdirSync(home, { recursive: true });
    let result;
    try {
      result = await signIn(home);
    } catch (e) {
      this.remove(home);
      throw e;
    }
    fs.writeFileSync(this.file, JSON.stringify({ folder }), { mode: 0o600 });
    this.apply();
    if (old) this.remove(old);
    return result;
  }
  // Back to the sign-in of the ChatGPT app.
  share() {
    const old = this.home;
    fs.rmSync(this.file, { force: true });
    this.apply();
    if (old) this.remove(old);
  }
  // Codex may still be closing and hold its files for a moment.
  remove(home) {
    fs.rm(
      home,
      { recursive: true, force: true, maxRetries: 10, retryDelay: 300 },
      () => {},
    );
  }
}
module.exports = { OwnAccount };
