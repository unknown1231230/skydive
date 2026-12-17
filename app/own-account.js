// ChatGPT sign-ins for Skydive alone. Normally it shares the one the ChatGPT
// app and Codex use on this computer. Codex keeps its sign-in in a folder, so
// another account is simply another folder.
//
// Backup accounts: when the one in use reaches its ChatGPT limit, Skydive goes
// on with the next. Once the first is free again, new conversations go back to
// it. "" stands for the ChatGPT app's own sign-in.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

class OwnAccount {
  constructor(directory, env = process.env) {
    this.directory = directory;
    this.file = path.join(directory, "account.json");
    this.env = env;
    this.shared = env.CODEX_HOME;
    // Folder → when its limit is over. Only while Skydive is open.
    this.out = new Map();
    this.using = "";
    this.using = this.all[0].folder;
  }
  read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const here = (folder) =>
        !!folder && fs.existsSync(path.join(this.directory, folder));
      const raw = path.basename(data.folder || "");
      // A main sign-in whose folder is gone falls back to the shared one.
      const folder = here(raw) ? raw : "";
      return {
        folder,
        email: !raw || folder ? data.email || "" : "",
        spares: (data.spares || [])
          .map((s) => ({
            folder: path.basename(s.folder || ""),
            email: s.email || "",
          }))
          .filter((s) => here(s.folder)),
      };
    } catch {
      return { folder: "", email: "", spares: [] };
    }
  }
  write(data) {
    if (!data.folder && !data.spares.length)
      return fs.rmSync(this.file, { force: true });
    fs.writeFileSync(this.file, JSON.stringify(data), { mode: 0o600 });
  }
  // Every sign-in, the main one first.
  get all() {
    const { folder, email, spares } = this.read();
    return [{ folder, email, main: true }, ...spares];
  }
  // The main sign-in's folder, if it is Skydive's own.
  get home() {
    const { folder } = this.read();
    return folder ? path.join(this.directory, folder) : "";
  }
  // Where the main sign-in is, also when it is the ChatGPT app's.
  get mainHome() {
    return this.home || this.shared || path.join(os.homedir(), ".codex");
  }
  get current() {
    const all = this.all;
    return all.find((a) => a.folder === this.using) || all[0];
  }
  free(account, now = Date.now()) {
    return !(this.out.get(account.folder) > now);
  }
  // Every Codex that starts after this uses the chosen sign-in.
  apply() {
    const { folder } = this.current;
    this.using = folder;
    const home = folder ? path.join(this.directory, folder) : "";
    if (home) this.env.CODEX_HOME = home;
    else if (this.shared === undefined) delete this.env.CODEX_HOME;
    else this.env.CODEX_HOME = this.shared;
    return home;
  }
  // For a new conversation: the first one that has not run out.
  choose(now = Date.now()) {
    const all = this.all;
    this.using = (all.find((a) => this.free(a, now)) || this.current).folder;
    return this.apply();
  }
  // The one in use has reached its limit until then. Gives the next one, or
  // nothing when all of them have.
  spent(until, now = Date.now()) {
    const was = this.current;
    this.out.set(was.folder, until > now ? until : now + 3600000);
    const all = this.all;
    const at = all.indexOf(all.find((a) => a.folder === was.folder));
    const next = [...all.slice(at + 1), ...all.slice(0, at)].find((a) =>
      this.free(a, now),
    );
    if (!next) return null;
    this.using = next.folder;
    this.apply();
    return next;
  }
  // When the first of them can be used again.
  freeAt(now = Date.now()) {
    const times = this.all.map((a) => this.out.get(a.folder) || now);
    return Math.min(...times);
  }
  remember(email) {
    const data = this.read();
    if (!email || this.current.folder !== data.folder) return;
    if (data.email === email || !(data.folder || data.spares.length)) return;
    data.email = email;
    this.write(data);
  }
  // Signs in to a new folder. Nothing is kept unless that works.
  async signIn(signIn) {
    // A name of its own, also for two sign-ins in the same millisecond.
    fs.mkdirSync(this.directory, { recursive: true });
    const home = fs.mkdtempSync(
      path.join(this.directory, "chatgpt-" + Date.now() + "-"),
    );
    const folder = path.basename(home);
    try {
      const who = await signIn(home);
      return { folder, who, email: (who && who.email) || "" };
    } catch (e) {
      this.remove(home);
      throw e;
    }
  }
  // Replaces the main sign-in. Backups stay.
  async change(signIn) {
    const old = this.home;
    const { folder, who, email } = await this.signIn(signIn);
    const data = this.read();
    this.write({ ...data, folder, email });
    this.using = folder;
    this.out.delete(folder);
    this.apply();
    if (old) this.remove(old);
    return who;
  }
  // One more to go on with when the others reach their limit.
  async add(signIn, mainEmail = "") {
    const { folder, who, email } = await this.signIn(signIn);
    const data = this.read();
    const known = [data.email || mainEmail, ...data.spares.map((s) => s.email)];
    if (email && known.includes(email)) {
      this.remove(path.join(this.directory, folder));
      throw Error(
        email +
          " is already one of Skydive's accounts. Sign in with another one, for example in a private window.",
      );
    }
    if (!data.email && mainEmail) data.email = mainEmail;
    data.spares.push({ folder, email });
    this.write(data);
    return who;
  }
  // Takes a backup out of the list and forgets its sign-in.
  drop(folder) {
    const data = this.read();
    if (!folder || !data.spares.some((s) => s.folder === folder)) return false;
    data.spares = data.spares.filter((s) => s.folder !== folder);
    this.write(data);
    this.out.delete(folder);
    if (this.using === folder) this.choose();
    this.remove(path.join(this.directory, folder));
    return true;
  }
  // Back to the sign-in of the ChatGPT app. Backups stay.
  share() {
    const old = this.home;
    const data = this.read();
    this.write({ ...data, folder: "", email: "" });
    this.using = "";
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
