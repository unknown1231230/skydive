const assert = require("node:assert/strict");
const test = require("node:test");
const { quick, unfinished, plain } = require("../app/quick");
const { Pilot } = require("../app/pilot");
const { setTimeout: wait } = require("node:timers/promises");

const png =
  "data:image/png;base64," +
  Buffer.from(
    "89504e470d0a1a0a0000000d49484452000003e8000001a3",
    "hex",
  ).toString("base64");
function setup({ front = "chrome", items = [] } = {}) {
  const asked = [];
  const did = [];
  const desk = {
    items,
    list: async () => ({
      windows: [
        { app: front, title: "Practice", front: true, box: [0, 0, 1000, 419] },
      ],
      items: desk.items,
    }),
    apps: async () => [],
    close() {},
  };
  class Transport {
    account = async () => true;
    async request(method, params) {
      if (method === "model/list")
        return { data: [{ model: "gpt-6-luna", inputModalities: ["image"] }] };
      if (method === "turn/start")
        asked.push(params.input.map((i) => i.text || "").join("\n"));
      return { thread: { id: "t" }, turn: { id: "u" } };
    }
    send() {}
    close() {}
  }
  const pilot = new Pilot(
    null,
    {
      hands: {
        bounds: () => ({ x: 0, y: 0, width: 1000, height: 419 }),
        media: async (action) => (did.push(action), "Skipped"),
        click: async (p) => {
          did.push("click " + p.x);
          desk.after?.();
        },
        mark: async () => {},
        settle: async () => true,
        wait: async () => {},
      },
      status() {},
      done() {},
      error() {},
      cancel() {},
      frame: async () => png,
    },
    { Transport, desk },
  );
  let text;
  pilot.speech.transcript = async () => text;
  const say = (words) => ((text = words), pilot.hear(new Uint8Array(1)));
  return { pilot, desk, asked, did, say };
}
test("next skips a song only when music is in front", async () => {
  const quiz = setup();
  await quiz.say("Next");
  assert.deepEqual(quiz.did, []);
  assert.match(quiz.asked[0], /The user says: Next/);
  quiz.pilot.close();
  const music = setup({ front: "Spotify" });
  await music.say("Next");
  assert.deepEqual(music.did, ["next"]);
  music.pilot.close();
  assert.equal(quick("next song").bare, undefined);
  assert.equal(quick("pause").bare, undefined);
});
test("an unfinished sentence waits for the rest", async () => {
  for (const text of ["then press the", "is that blue or a", "open chrome and"])
    assert.ok(unfinished.test(plain(text)), text);
  for (const text of [
    "Next",
    "turn it on",
    "open Chrome",
    "is it A or B",
    "Letter C",
  ])
    assert.ok(!unfinished.test(plain(text)), text);
  const { pilot, asked, say } = setup();
  await say("show me only the");
  assert.equal(asked.length, 0);
  await say("unanswered");
  assert.equal(asked.length, 1);
  assert.match(asked[0], /The user says: show me only the unanswered/);
  pilot.close();
});
test("a rule is kept for the session and beats the built-in meaning", async () => {
  const { pilot, asked, did, say } = setup({ front: "Spotify" });
  await pilot.step(
    {
      do: "remember",
      name: "Next",
      text: "Open the next unanswered question.",
    },
    () => {},
  );
  await say("Next");
  assert.deepEqual(did, []);
  assert.match(asked[0], /When they say "next": Open the next unanswered/);
  await pilot.step({ do: "remember", name: "next", text: "" }, () => {});
  assert.equal(pilot.rules.size, 0);
  pilot.close();
});
test("a second click never lands in a menu the first one opened", async () => {
  const row = (name, x) => ["button", name, x, 10, 40, 20, 0, 0];
  const base = [row("Question 1 of 9", 100), row("Back", 200)];
  const { pilot, desk, did } = setup({ items: base });
  await pilot.look(() => {});
  desk.after = () =>
    (desk.items = [...base, row("7", 300), row("8", 350), row("9", 400)]);
  const turn = { alive() {} };
  const two = [
    { do: "click", id: 1 },
    { do: "click", id: 2 },
  ];
  const { ok, notes } = await pilot.perform(two, turn);
  assert.equal(ok, false);
  assert.match(notes.join(), /opened something new/);
  assert.equal(did.length, 1);
  // Choosing an answer opens nothing, so the next click goes ahead.
  desk.items = base;
  desk.after = undefined;
  await pilot.look(() => {});
  assert.equal((await pilot.perform(two, turn)).ok, true);
  assert.equal(did.length, 3);
  pilot.close();
});
