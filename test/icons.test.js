const assert = require("node:assert/strict");
const test = require("node:test");
const { plan, findIcon } = require("../app/icons");
const { Pilot } = require("../app/pilot");
const { createHands } = require("../app/hands");

const area = { x: 0, y: 0, width: 3440, height: 1392 };
const info = (n) => ({
  gap: [95, 138],
  size: 86,
  mode: 4,
  icons: Array.from({ length: n }, (_, i) => [
    "app " + i,
    4 + Math.floor(i / 10) * 95,
    2 + (i % 10) * 138,
  ]),
});
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
function tidy(list) {
  const seen = new Set(list.map(([, x, y]) => x + "," + y));
  assert.equal(seen.size, list.length, "two icons in one place");
  for (const [name, x, y] of list) {
    assert.ok(x >= 0 && x + 86 <= area.width, name);
    assert.ok(y >= 0 && y + 138 <= area.height, name);
    assert.equal((x - 4) % 95, 0);
    assert.equal((y - 2) % 138, 0);
  }
}
test("groups line up on both edges with gaps, and nothing overlaps", () => {
  const list = plan(
    info(32),
    [
      { at: "left", ids: range(0, 4) },
      { at: "left", ids: range(4, 9) },
      { at: "left", ids: range(9, 14) },
      { at: "right", ids: range(14, 24) },
      { at: "right", ids: range(24, 32) },
    ],
    area,
  );
  assert.equal(list.length, 32);
  tidy(list);
  const at = Object.fromEntries(list.map(([n, x, y]) => [n, [x, y]]));
  assert.deepEqual(at["app 0"], [4, 2]);
  assert.deepEqual(at["app 4"], [4, 2 + 5 * 138], "one empty row between");
  assert.deepEqual(at["app 9"], [99, 2], "too long, so a new column");
  assert.deepEqual(at["app 14"], [3329, 2], "first group on the very edge");
});
test("every place works, and icons left out move only when in the way", () => {
  for (const at of [
    "left",
    "right",
    "top",
    "bottom",
    "center",
    "top left",
    "top right",
    "bottom left",
    "bottom-right",
  ]) {
    const list = plan(info(32), [{ at, ids: range(0, 12) }], area);
    assert.equal(list.length, 32, at);
    tidy(list);
  }
  const list = plan(info(12), [{ at: "left", ids: [11] }], area);
  const at = Object.fromEntries(list.map(([n, x, y]) => [n, [x, y]]));
  assert.deepEqual(at["app 11"], [4, 2]);
  assert.deepEqual(at["app 5"], [4, 2 + 5 * 138]);
  assert.throws(
    () => plan(info(2), [{ at: "moon", ids: [0] }], area),
    /places/,
  );
});

function setup() {
  const desk = {
    ...info(6),
    close() {},
    apps: async () => [],
  };
  desk.state = info(6);
  desk.icons = async () => structuredClone(desk.state);
  desk.arrange = async (list, mode) => {
    if (desk.stuck) return structuredClone(desk.state);
    for (const [name, x, y] of list) {
      const icon = desk.state.icons.find((i) => i[0] === name);
      [icon[1], icon[2]] = [x, y];
    }
    desk.state.mode = mode === "grid" ? 4 : mode === "free" ? 0 : +mode;
    return structuredClone(desk.state);
  };
  desk.list = async () => ({
    windows: [],
    items: desk.state.icons.map(([n, x, y]) => [
      "icon",
      n,
      x,
      y,
      86,
      86,
      -1,
      0,
    ]),
  });
  const hands = createHands({
    driver: {},
    screen: { dipToScreenRect: (_, r) => r },
    primary: () => ({
      bounds: { x: 0, y: 0, width: 3440, height: 1440 },
      workArea: area,
    }),
  });
  class Transport {
    account = async () => true;
    request = async (method) =>
      method === "model/list"
        ? {
            data: [
              {
                id: "m",
                model: "gpt-6-luna",
                inputModalities: ["text", "image"],
              },
            ],
          }
        : { thread: { id: "t" }, turn: { id: "u" } };
    send() {}
    close() {}
  }
  const said = [];
  const pilot = new Pilot(
    null,
    {
      hands,
      status() {},
      done: (m) => said.push(m),
      error() {},
      cancel() {},
      frame: async () =>
        "data:image/png;base64," +
        Buffer.from(
          "89504e470d0a1a0a0000000d49484452000003e8000001a3",
          "hex",
        ).toString("base64"),
    },
    { Transport, desk },
  );
  return { pilot, desk, said };
}
test("icons are listed, arranged without the mouse, and put back", async () => {
  const { pilot, desk, said } = setup();
  const before = structuredClone(desk.state);
  const view = await pilot.look(() => {});
  assert.match(view.text, /Icons on the desktop:\n1 icon "app 0"/);
  assert.equal(
    await pilot.step(
      {
        do: "arrange",
        groups: [
          { at: "right", icons: ["app 0", "App 1", "app 2"] },
          { at: "left", icons: ["app 3", "app 4", "app 5"] },
        ],
      },
      () => {},
    ),
    "Arranged 6 icons",
  );
  assert.deepEqual(desk.state.icons[0], ["app 0", 3329, 2]);
  assert.notDeepEqual(desk.state, before);
  await pilot.ask("Put it back");
  assert.equal(said.at(-1), "Put the icons back");
  assert.deepEqual(desk.state, before);
  pilot.close();
});
test("a shape uses exact spots, and icons that won't move are reported", async () => {
  const { pilot, desk } = setup();
  await pilot.look(() => {});
  await pilot.step(
    {
      do: "arrange",
      line: [
        [200, 100],
        [800, 100],
        [800, 350],
        [200, 350],
        [200, 100],
      ],
    },
    () => {},
  );
  assert.equal(desk.state.mode, 0);
  assert.equal(desk.state.icons[0][1], Math.round(200 * 3.44 - 43));
  assert.equal(new Set(desk.state.icons.map((i) => i[1] + "," + i[2])).size, 6);
  await assert.rejects(
    pilot.step(
      {
        do: "arrange",
        line: [
          [1, 1],
          [20, 20],
        ],
      },
      () => {},
    ),
    /overlap/,
  );
  await pilot.look(() => {});
  desk.stuck = true;
  await assert.rejects(
    pilot.step({ do: "arrange", text: "right" }, () => {}),
    /did not move/,
  );
  pilot.close();
});

test("an icon is found by the name people use", () => {
  const icons = [["Steam Link"], ["Steam"], ["Essay draft.docx"], ["Discord"]];
  assert.equal(findIcon("steam", icons), 1);
  assert.equal(findIcon("Essay draft", icons), 2);
  assert.equal(findIcon("Discord.lnk", icons), 3);
  assert.equal(findIcon("Spotify", icons), -1);
  assert.equal(findIcon("steam", icons, new Set([1])), 0);
});
