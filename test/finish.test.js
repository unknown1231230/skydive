const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Pilot, describe, incomplete } = require("../app/pilot");
const { quick } = require("../app/quick");

const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
const image = { w: 1000, h: 1000 };
const row = (role, name, n, win = 0) => [
  role,
  name,
  (n % 40) * 24,
  Math.floor(n / 40) * 24,
  20,
  20,
  win,
  0,
];
const view = (items, windows) => {
  const desk = {
    windows: windows || [{ app: "Music", title: "Music", front: true }],
    items,
  };
  return { desk, ...describe(desk, image, bounds) };
};
const pilot = (now) =>
  Object.assign(Object.create(Pilot.prototype), { view: now });

test("every control is listed, and an open menu comes first", () => {
  const many = Array.from({ length: 600 }, (_, n) => row("button", "B" + n, n));
  const own = view([...many, row("menuitem", "Add to queue", 700)]);
  assert.equal(own.items.length, 601);
  assert.equal(own.items[0].name, "Add to queue");
  // The menu of an ordinary program is a window of its own.
  const other = view(
    [...many, row("menuitem", "Rename", 700, 1)],
    [
      { app: "Files", title: "Files", front: true },
      { app: "Files", title: "", menu: true },
    ],
  );
  assert.equal(other.items[0].name, "Rename");
  assert.match(other.text, /Open menu in Files:/);
});
test("a click isn't done before the result was seen", () => {
  const p = pilot(view([row("button", "Close", 1)]));
  assert.match(p.unsure([{ do: "click", id: 1 }]), /Not finished yet/);
  assert.match(p.unsure([{ do: "right_click", id: 1 }]), /menu/);
  assert.match(p.unsure([{ do: "run", text: "x" }]), /printed/);
  assert.equal(p.unsure([{ do: "close", text: "chrome" }]), undefined);
});
test("a question that pops up means it hasn't happened", () => {
  const before = view([row("button", "Close", 1)]);
  const p = pilot(before);
  const asks = view([row("button", "Leave", 2), row("button", "Cancel", 3)]);
  assert.match(p.asking(before, asks), /has not happened/);
  assert.equal(p.asking(before, view([row("button", "Save", 2)])), "");
  assert.match(p.changes(before, asks), /New on screen: "Leave", "Cancel"/);
});
test("saying an app is closed is checked", async () => {
  const app = process.platform === "darwin" ? "Google Chrome" : "chrome";
  const p = pilot();
  p.desk = {
    list: async () => ({
      windows: [{ app, title: "Page", box: [0, 0, 900, 900] }],
    }),
  };
  assert.match(await p.stillOpen("Closed Chrome."), /still open/);
  assert.match(await p.stillOpen("Chrome is closed."), /still open/);
  assert.equal(await p.stillOpen("Closed Notepad."), "");
  assert.equal(await p.stillOpen("Should I close Chrome?"), "");
});
test("stopping halfway is noticed", () => {
  for (const text of [
    "I haven't found the server yet.",
    "I opened the wrong page.",
    "I'll correct the entry.",
  ])
    assert.ok(incomplete(text), text);
  for (const text of ["Added it to the queue.", "Which one do you want?"])
    assert.ok(!incomplete(text), text);
});
test("closing an app by name is instant", () => {
  assert.deepEqual(quick("Close Chrome"), {
    do: "close",
    text: "chrome",
    fully: false,
  });
  assert.equal(quick("completely close Discord").fully, true);
  for (const text of ["close the tab", "close it", "close this and open chess"])
    assert.notEqual(quick(text)?.do, "close", text);
});
