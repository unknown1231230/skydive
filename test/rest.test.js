const assert = require("node:assert/strict");
const test = require("node:test");
const { shouldRest } = require("../app/rest");

const idle = {
  voice: false,
  starting: false,
  busy: false,
  reading: false,
  settings: false,
  typed: false,
  focused: false,
  ended: false,
};

test("an untouched bar folds into the bubble", () => {
  assert.equal(shouldRest(idle), true);
});

test("the bar stays while voice is on, even between sentences", () => {
  assert.equal(shouldRest({ ...idle, voice: true }), false);
  assert.equal(shouldRest({ ...idle, voice: true, busy: true }), false);
});

test("the bar stays while voice is starting or a task runs", () => {
  assert.equal(shouldRest({ ...idle, starting: true }), false);
  assert.equal(shouldRest({ ...idle, busy: true }), false);
});

test("stopping voice folds it, even after clicking the bar to stop", () => {
  assert.equal(shouldRest({ ...idle, ended: true, focused: true }), true);
});

test("an error or reply after stopping keeps the bar open", () => {
  assert.equal(shouldRest({ ...idle, ended: true, reading: true }), false);
});

test("the bar stays while someone types or has settings open", () => {
  assert.equal(shouldRest({ ...idle, focused: true }), false);
  assert.equal(shouldRest({ ...idle, ended: true, typed: true }), false);
  assert.equal(shouldRest({ ...idle, settings: true }), false);
});
