const assert = require("node:assert/strict");
const test = require("node:test");
const { begun, Watcher } = require("../app/watch");
const { quick } = require("../app/quick");
const { setTimeout: wait } = require("node:timers/promises");

test("one death that shows up twice is counted once", () => {
  assert.deepEqual(begun("none"), []);
  assert.deepEqual(begun("4"), [4]);
  assert.deepEqual(begun("4, 5, 7"), [4], "still the same one");
  assert.deepEqual(begun("2, 8"), [2, 8]);
  assert.deepEqual(begun("1", 8), [], "was going on at the end last time");
  assert.deepEqual(begun("6", 2), [6]);
  assert.deepEqual(begun("moment 44"), [], "there are only nine moments");
});
function watcher(answers) {
  const sent = [];
  const counts = [];
  const server = {
    async request(method, params) {
      if (method === "thread/start") return { thread: { id: "w" } };
      sent.push(params);
      setTimeout(() => {
        const threadId = "w";
        const text = answers.shift() ?? "none";
        w.receive({
          method: "item/completed",
          params: { threadId, item: { type: "agentMessage", text } },
        });
        w.receive({
          method: "turn/completed",
          params: { threadId, turn: { status: "completed" } },
        });
      });
      return { turn: { id: "t" } };
    },
  };
  let n = 0;
  const w = new Watcher({
    server,
    model: () => "m",
    sheet: async () => {
      await wait(4);
      return n++ === 1 ? "" : "data:image/jpeg;base64,AA";
    },
    happened: async (job) => counts.push(job.count),
    ended() {},
  });
  return { w, sent, counts };
}
test("the count goes up by itself and stops when told", async () => {
  const { w, sent, counts } = watcher(["none", "3", "2, 8"]);
  w.start({ what: "the player dies", name: "deaths", text: "", count: 0 });
  while (counts.length < 2) await wait(3);
  assert.deepEqual(counts, [1, 3]);
  assert.match(sent[0].input[1].text, /the player dies/);
  w.stop();
  const before = sent.length;
  await wait(40);
  assert.equal(sent.length, before, "nothing is sent after stopping");
});
test("messages about ordinary requests are left alone", () => {
  const { w } = watcher([]);
  assert.equal(
    w.receive({ method: "turn/completed", params: { threadId: "main" } }),
    false,
  );
});
test("stop watching is instant", () => {
  for (const text of [
    "stop watching",
    "Stop counting my deaths",
    "you can stop tracking",
  ])
    assert.deepEqual(quick(text), { do: "watch", stop: true }, text);
});
