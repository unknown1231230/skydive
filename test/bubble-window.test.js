const assert = require("node:assert/strict");
const { test, mock } = require("node:test");
const { BubbleWindow, hideAfter, pollEvery } = require("../app/bubble-window");

function setup(platform = "win32", button = { down: false, tapped: false }) {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const pointer = { x: 0, y: 500 };
  const sent = [];
  const presses = [];
  const shapes = [];
  let visible = false;
  let bounds = { x: 0, y: 0, width: 0, height: 0 };
  const win = {
    isDestroyed: () => false,
    isVisible: () => visible,
    showInactive: () => (visible = true),
    hide: () => (visible = false),
    setBounds: (b) => (bounds = b),
    getBounds: () => bounds,
    setShape: (rects) => shapes.push(rects[0]),
    setIgnoreMouseEvents: (on) => shapes.push(on ? "pass" : "catch"),
    webContents: { send: (_, name, state) => sent.push(state) },
  };
  const bubble = new BubbleWindow(win, {
    screen: { getCursorScreenPoint: () => pointer },
    area: () => ({ x: 0, y: 0, width: 1000, height: 800 }),
    platform,
    button: () => ({ ...button }),
    onPress: (from) => presses.push(from),
  });
  const tick = (ms = pollEvery) => mock.timers.tick(ms);
  return {
    bubble,
    pointer,
    sent,
    shapes,
    tick,
    presses,
    button,
    visible: () => visible,
  };
}

test("the bubble sits at the top middle and arrives small", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, sent, shapes, tick, visible } = setup();
  bubble.show();
  assert.deepEqual(bubble.bounds(), { x: 448, y: 0, width: 104, height: 54 });
  assert.equal(visible(), true);
  assert.deepEqual(sent, ["arrive"]);
  tick(400);
  assert.equal(shapes.at(-1).width, 58);
});

test("the pointer on it opens it, and leaving shrinks it", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, sent, shapes, tick } = setup();
  bubble.show();
  Object.assign(pointer, { x: 500, y: 5 });
  tick();
  assert.equal(sent.at(-1), "big");
  assert.equal(shapes.at(-1).width, 104);
  Object.assign(pointer, { x: 300, y: 300 });
  tick();
  assert.equal(sent.at(-1), "small");
});

test("it hides after a while, and the top edge brings it back", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, sent, shapes, tick } = setup();
  bubble.show();
  tick(hideAfter);
  tick(400);
  assert.equal(sent.at(-1), "hidden");
  // Hidden, it takes no clicks beyond a single pixel.
  assert.equal(shapes.at(-1).width, 1);
  // Anywhere over the spot where it rests.
  Object.assign(pointer, { x: 505, y: 12 });
  tick();
  assert.equal(sent.at(-1), "big");
});

test("it stays open while the pointer is on it", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, sent, tick } = setup();
  bubble.show();
  Object.assign(pointer, { x: 500, y: 5 });
  tick();
  // Lower down, still on the grown bubble.
  Object.assign(pointer, { x: 500, y: 40 });
  tick(hideAfter * 2);
  assert.equal(sent.at(-1), "big");
});

test("hover still works after it hides and shows again", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, sent, tick, visible } = setup();
  bubble.show();
  Object.assign(pointer, { x: 500, y: 5 });
  tick();
  bubble.hide(true);
  assert.equal(sent.at(-1), "leave");
  tick(200);
  assert.equal(visible(), false);
  // The bar was used and stopped; the pointer is elsewhere.
  Object.assign(pointer, { x: 900, y: 400 });
  tick(1000);
  bubble.show();
  assert.equal(sent.at(-1), "arrive");
  Object.assign(pointer, { x: 500, y: 5 });
  tick();
  assert.equal(sent.at(-1), "big");
});

test("a hidden bubble follows nothing", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, sent, tick } = setup();
  bubble.show();
  bubble.hide();
  const count = sent.length;
  Object.assign(pointer, { x: 500, y: 5 });
  tick(1000);
  assert.equal(sent.length, count);
});

test("on macOS clicks pass unless the bubble is open", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, shapes, tick } = setup("darwin");
  bubble.show();
  tick(400);
  assert.equal(shapes.at(-1), "pass");
  Object.assign(pointer, { x: 500, y: 5 });
  tick();
  assert.equal(shapes.at(-1), "catch");
});

test("a press on the bubble opens it, however Windows routes the click", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, presses, button, tick } = setup();
  bubble.show();
  Object.assign(pointer, { x: 500, y: 10 });
  tick();
  button.down = true;
  tick();
  assert.deepEqual(presses, ["pointer"]);
  // Held down, it counts once.
  tick(200);
  assert.equal(presses.length, 1);
});

test("a quick click between two looks still counts", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, presses, button, tick } = setup();
  bubble.show();
  Object.assign(pointer, { x: 500, y: 10 });
  button.tapped = true;
  tick();
  assert.deepEqual(presses, ["pointer"]);
});

test("presses elsewhere, and the one that ended voice, do not open it", (t) => {
  t.after(() => mock.timers.reset());
  const { bubble, pointer, presses, button, tick } = setup("win32", {
    down: true,
    tapped: true,
  });
  // The mic button is still held as the bubble comes back.
  bubble.show();
  Object.assign(pointer, { x: 500, y: 10 });
  tick(200);
  assert.equal(presses.length, 0);
  button.down = button.tapped = false;
  Object.assign(pointer, { x: 900, y: 400 });
  tick();
  button.down = true;
  tick();
  assert.equal(presses.length, 0);
});
