const assert = require("node:assert/strict");
const test = require("node:test");
const { findPicture, drawing, Board } = require("../app/board");
const { backdrop } = require("../app/backdrop");
const { Follower, followSize: N } = require("../app/follow");
const { removal } = require("../app/quick");

const reply = (body, type = "application/json") => ({
  ok: true,
  headers: new Headers({ "content-type": type }),
  json: async () => body,
  arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
});
test("picture search prefers the closest title and skips broken ones", async () => {
  const opened = [];
  const url = await findPicture("red apples", async (u) => {
    if (u.hostname === "api.openverse.org")
      return reply({
        results: [
          { title: "Red chair", url: "https://p.test/chair" },
          { title: "Green apple", url: "https://p.test/green" },
          { title: "Red apple png", url: "https://p.test/broken" },
          { title: "Red apple sticker", url: "https://p.test/good" },
        ],
      });
    opened.push(u.pathname);
    return u.pathname === "/broken"
      ? reply({}, "text/html")
      : reply({}, "image/webp");
  });
  assert.match(url, /^data:image\/webp;base64,/);
  assert.deepEqual(opened, ["/broken", "/good"]);
});
test("no match says so instead of showing something else", async () => {
  await assert.rejects(
    findPicture("mario", async () =>
      reply({ results: [{ title: "A chair", url: "https://p.test/c" }] }),
    ),
    /No picture of mario/,
  );
});
test("a checkered background goes, the thing and its whites stay", () => {
  const w = 80,
    data = new Uint8ClampedArray(w * w * 4);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - 40, y - 40);
      const v = ((x >> 3) + (y >> 3)) % 2 ? 255 : 238;
      data.set(
        d < 6
          ? [255, 255, 255, 255]
          : d < 25
            ? [200, 20, 30, 255]
            : [v, v, v, 255],
        (y * w + x) * 4,
      );
    }
  const { alpha, cut } = backdrop(data, w, w);
  assert.equal(cut, true);
  assert.equal(alpha[0], 0);
  assert.equal(alpha[40 * w + 20], 255);
  assert.equal(alpha[40 * w + 40], 255);
});
test("an ordinary photo is left whole", () => {
  const data = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++)
    data.set([(i * 7) % 256, (i * 13) % 256, (i * 29) % 256, 255], i * 4);
  assert.equal(backdrop(data, 64, 64).cut, false);
});
test("following finds how far something moved, and knows when it left", () => {
  const scene = (sx, sy, there = true) => {
    const d = new Uint8ClampedArray(N * N * 4);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const u = x - 32 - sx,
          v = y - 32 - sy;
        const bg = 90 + 40 * Math.sin(x * 1.7) * Math.cos(y * 2.3);
        d.set(
          there && u * u + v * v * 2 < 160
            ? [220, 150 + 30 * Math.sin(u), 120, 255]
            : [bg, bg, bg + 5, 255],
          (y * N + x) * 4,
        );
      }
    return d;
  };
  const f = new Follower([scene(0, 0)]);
  const { dx, dy, sure } = f.find(scene(7, -4));
  assert.ok(Math.abs(dx - 7) < 1 && Math.abs(dy + 4) < 1, `${dx},${dy}`);
  assert.ok(sure > f.find(scene(0, 0, false)).sure + 3);
});
test("only whole drawings are accepted", () => {
  assert.match(drawing("<svg viewBox='0 0 1 1'></svg>"), /xmlns=/);
  assert.throws(() => drawing("<b>hi</b>"));
});
test("ways of taking a picture off the screen", () => {
  assert.equal(removal("Remove the apple"), "apple");
  assert.equal(removal("Get rid of the apple from my hand"), "apple");
  assert.equal(removal("take it off"), "it");
  assert.equal(removal("Clear the screen"), "all");
  assert.equal(removal("remove all the drawings"), "all");
  assert.equal(removal("put an apple in my hand"), undefined);
});
test("a missing picture falls back to the emoji", async () => {
  const sent = [];
  const win = {
    isDestroyed: () => false,
    setIgnoreMouseEvents() {},
    showInactive() {},
    destroy() {},
    webContents: {
      once: (_, fn) => fn(),
      send: (_, id, kind, data) => {
        sent.push([kind, data]);
        queueMicrotask(() =>
          board.reply(win.webContents, id, [
            { name: data.name, what: data.what },
          ]),
        );
      },
    },
  };
  const board = new Board({
    create: () => win,
    capture() {},
    request: async () => reply({ results: [] }),
  });
  const item = await board.show({ name: "hat", picture: "hat", text: "🎩" });
  assert.equal(item.what, "🎩");
  assert.equal(sent[0][1].text, "🎩");
  await assert.rejects(board.show({ name: "x", picture: "zzz" }), /emoji/);
});

test("the app's own actions can reach the pictures layer", () => {
  const { createHands } = require("../app/hands");
  const board = { items: [] };
  assert.equal(createHands({ board }).board, board);
  // Every option main.js passes must be one createHands really takes.
  const fs = require("node:fs");
  const path = require("node:path");
  const read = (name) =>
    fs.readFileSync(path.join(__dirname, "..", "app", name), "utf8");
  const names = (text) =>
    [...text.matchAll(/^\s{2,8}(\w+)(?=[:,])/gm)].map((m) => m[1]);
  const given = names(
    read("main.js").split("createHands({")[1].split("\n      }),")[0],
  );
  const taken = names(
    read("hands.js").split("function createHands({")[1].split("})")[0],
  );
  assert.ok(given.includes("board") && given.length > 7);
  for (const name of given) assert.ok(taken.includes(name), name + " is lost");
});

test("moving the apple moves the red apple instead of adding another", () => {
  const board = new Board({});
  board.items = [
    { name: "red apple", what: "picture of red apple" },
    { name: "deaths", what: "Deaths: 2" },
  ];
  assert.equal(board.known("apple", "red apple"), "red apple");
  assert.equal(board.known("apple"), "red apple");
  assert.equal(board.known("apple", "green apple"), "apple");
  assert.equal(board.known("crown", "gold crown"), "crown");
  board.items.push({ name: "green apple", what: "picture of green apple" });
  assert.equal(board.known("apple"), "apple", "could be either");
});
