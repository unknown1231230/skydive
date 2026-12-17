// Finds pictures and runs the window that shows them above everything else.
const agent = { "User-Agent": "Skydive/1.0 (desktop assistant)" };
const limit = 8e6;
// Line drawings look odd over real things unless someone asks for one.
const flat =
  /black|outline|line ?art|vintage|doodle|sketch|silhouette|colou?ring|engraving|stamp/i;

// Free pictures from Openverse. Cut-outs first, then ordinary photos.
async function findPicture(words, request = fetch) {
  const wanted = words.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  if (!wanted.length) throw Error("show needs to know what picture to find.");
  const search = async (extra) => {
    const url = new URL("https://api.openverse.org/v1/images/");
    url.search = new URLSearchParams({ page_size: "12", ...extra });
    const reply = await request(url, {
      headers: agent,
      signal: AbortSignal.timeout(4000),
    });
    if (!reply.ok) throw Error("Picture search is not available right now.");
    const { results = [] } = await reply.json();
    const score = (p) => {
      const title = (p.title || "").toLowerCase();
      return wanted.filter((w) => title.includes(w.replace(/(?:es|s)$/, "")))
        .length;
    };
    // The last word is usually the thing itself: "red apple", "gold crown".
    const thing = wanted.at(-1).replace(/(?:es|s)$/, "");
    return results
      .filter((p) => (p.title || "").toLowerCase().includes(thing))
      .map((p, n) => ({
        p,
        rank:
          n -
          score(p) * 20 +
          (flat.test(p.title) && !flat.test(words) ? 12 : 0),
      }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ p }) => p);
  };
  const open = async (p) => {
    const url = new URL(p.url);
    if (url.protocol !== "https:") throw Error("Not a web picture.");
    const reply = await request(url, {
      headers: { ...agent, Accept: "image/webp,image/png,image/jpeg" },
      signal: AbortSignal.timeout(3500),
    });
    const type = /^image\/(?:webp|png|jpeg)/.exec(
      reply.headers.get("content-type") || "",
    )?.[0];
    if (!reply.ok || !type) throw Error("That picture did not load.");
    if (+reply.headers.get("content-length") > limit)
      throw Error("That picture is too big.");
    const bytes = Buffer.from(await reply.arrayBuffer());
    if (bytes.length > limit) throw Error("That picture is too big.");
    return `data:${type};base64,${bytes.toString("base64")}`;
  };
  for (const extra of [
    { q: wanted.join(" ") + " png", source: "rawpixel", extension: "png" },
    { q: wanted.join(" ") },
  ]) {
    const found = await search(extra);
    for (const p of found.slice(0, 3))
      try {
        return await open(p);
      } catch {}
  }
  throw Error(`No picture of ${words} turned up.`);
}

class Board {
  constructor({ create, capture, request, changed }) {
    Object.assign(this, { create, capture, request, changed });
    this.items = [];
    this.pictures = new Map();
    this.pending = new Map();
    this.seq = 0;
  }
  get frame() {
    return this.win && !this.win.isDestroyed()
      ? this.win.webContents.mainFrame
      : null;
  }
  reply(sender, id, value, error) {
    if (this.win?.isDestroyed() || sender !== this.win?.webContents) return;
    this.pending.get(id)?.(value, error);
  }
  async open() {
    if (this.win && !this.win.isDestroyed()) return;
    const win = (this.win = this.create());
    win.setIgnoreMouseEvents(true);
    await new Promise((resolve) =>
      win.webContents.once("did-finish-load", resolve),
    );
  }
  ask(kind, data, timeout = 5000) {
    if (!this.win || this.win.isDestroyed())
      return Promise.reject(Error("Nothing is on screen."));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const done = (value, error) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error) reject(Error(error));
        else resolve(value);
      };
      const timer = setTimeout(
        () => done(null, "Drawing took too long."),
        timeout,
      );
      this.pending.set(id, done);
      this.win.webContents.send("board", id, kind, data);
    });
  }
  update(items) {
    this.items = items;
    // A followed picture must not be mistaken for the thing it follows.
    this.capture(
      this.win,
      items.some((i) => i.following),
    );
    this.changed?.(items.length);
    if (!items.length) this.close();
  }
  // "apple" and "red apple" are the same thing on screen, so move that one.
  known(name, picture) {
    const words = (s) =>
      String(s || "")
        .toLowerCase()
        .split(/\W+/)
        .filter(Boolean);
    const want = words(name);
    if (!want.length || this.items.some((i) => i.name === name)) return name;
    const same = this.items.filter((i) => {
      const has = words(i.name);
      const inside = (a, b) => a.length && a.every((w) => b.includes(w));
      return picture && i.what !== "picture of " + picture
        ? false
        : inside(want, has) || inside(has, want);
    });
    return same.length === 1 ? same[0].name : name;
  }
  async show({ picture, text, svg, seen, ...rest }, alive = () => {}) {
    const name = (rest.name = this.known(rest.name, picture));
    // The page learns what to follow from the same picture the model saw.
    if (rest.follow || this.items.find((i) => i.name === name)?.following)
      rest.seen = seen;
    let what = picture ? `picture of ${picture}` : svg ? "drawing" : text;
    let image;
    if (picture) {
      image = this.pictures.get(picture);
      try {
        image ??= await findPicture(picture, this.request);
        this.pictures.set(picture, image);
        if (this.pictures.size > 12)
          this.pictures.delete(this.pictures.keys().next().value);
      } catch (e) {
        alive();
        if (!text && !svg)
          throw Error(
            e.message +
              " Show a fitting emoji with text instead, or draw it with svg.",
          );
        what = svg ? "drawing" : text;
      }
      alive();
    }
    if (svg && !image) svg = drawing(svg);
    await this.open();
    alive();
    if (rest.follow) this.capture(this.win, true);
    this.win.showInactive();
    this.update(
      await this.ask(
        "show",
        image
          ? { ...rest, what, image }
          : svg
            ? { ...rest, what, svg }
            : { ...rest, what, text },
      ),
    );
    return this.items.find((i) => i.name === name);
  }
  async hide(name) {
    if (!this.items.length) return [];
    const before = this.items.map((i) => i.name);
    this.update(await this.ask("hide", name));
    return before.filter((n) => !this.items.some((i) => i.name === n));
  }
  async list() {
    if (!this.items.length) return [];
    try {
      this.items = await this.ask("list", undefined, 300);
    } catch {}
    return this.items;
  }
  close() {
    const { win } = this;
    this.win = null;
    this.items = [];
    this.changed?.(0);
    if (win && !win.isDestroyed()) win.destroy();
  }
}
function drawing(text) {
  const svg = /<svg[\s\S]*<\/svg>/i.exec(text)?.[0];
  if (!svg) throw Error("svg needs one complete <svg>…</svg> drawing.");
  if (svg.length > 60000) throw Error("That drawing is too long.");
  return /^<svg[^>]*\sxmlns=/i.test(svg)
    ? svg
    : svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}
module.exports = { Board, findPicture, drawing };
