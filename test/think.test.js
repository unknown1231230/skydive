const assert = require("node:assert/strict");
const test = require("node:test");
const { quick, letter, choices, plain } = require("../app/quick");
const { libraryRow, presses, matchApp } = require("../app/hands");
const { Pilot, gaveUp } = require("../app/pilot");

const png =
  "data:image/png;base64," +
  Buffer.from(
    "89504e470d0a1a0a0000000d49484452000003e8000001a3",
    "hex",
  ).toString("base64");
const row = (name, x, y = 10) => ["button", name, x, y, 40, 20, 0, 0];
function setup(items, sessions) {
  const clicks = [];
  const desk = {
    list: async () => ({
      windows: [
        { app: "chrome", title: "Page", front: true, box: [0, 0, 1000, 419] },
      ],
      items,
    }),
    media: async () => ({ sessions }),
    apps: async () => [],
    close() {},
  };
  class Transport {
    account = async () => true;
    async request(method) {
      if (method === "model/list")
        return { data: [{ model: "gpt-6-luna", inputModalities: ["image"] }] };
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
        click: async (p) => clicks.push(p.x),
        media: async (action) => action,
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
  return { pilot, clicks, sessions };
}
test("a vague playlist is thought about, a named one is played", () => {
  for (const text of [
    "play the playlist",
    "play the other playlist",
    "play the one that was on before",
  ])
    assert.notEqual(quick(text)?.do, "play", text);
  assert.deepEqual(quick("play my road trip playlist"), {
    do: "play",
    text: "road trip",
    playlist: true,
  });
  assert.equal(quick("play Imagine by John Lennon").do, "play");
});
test("a playlist is found by part of its name, with its own Play button", () => {
  const item = (name, y, h) => ["button", name, 10, y, 400, h, 0, 0];
  const state = {
    windows: [{ app: "Spotify" }],
    items: [
      item("yo Playlist • Someone", 0, 60),
      item("Play yo", 8, 44),
      item("soft rain for sleeping Playlist • Me", 60, 60),
      item("Play soft rain for sleeping", 68, 44),
    ],
  };
  assert.equal(libraryRow("my rain playlist", state).button[3], 68);
  assert.equal(libraryRow("workout", state), undefined);
  assert.equal(libraryRow("playlist", state), undefined);
});
test("a wrong number with the right name clicks the named control", async () => {
  const { pilot, clicks } = setup([row("Choice A", 100), row("Choice B", 300)]);
  await pilot.look(() => {});
  const id = (name) =>
    Number(new RegExp(`(\\d+)[^\\n]*${name}`).exec(pilot.view.text)?.[1]);
  await pilot.step(
    { do: "click", id: id("Choice A"), on: "Choice B" },
    () => {},
  );
  assert.ok(clicks[0] > 250, "clicked at " + clicks[0]);
  await assert.rejects(
    pilot.step({ do: "click", id: id("Choice A"), on: "Delete" }, () => {}),
    /no "Delete" on screen/,
  );
  assert.equal(clicks.length, 1);
  pilot.close();
});
test("plain play resumes what is paused and nothing else", async () => {
  const song = { app: "Spotify.exe", title: "Dream 3", playing: false };
  const { pilot } = setup([], [song]);
  const step = { do: "media", text: "play", bare: true };
  assert.equal(await pilot.step(step, () => {}), "play");
  assert.equal(
    await pilot.step({ do: "media", text: "resume" }, () => {}),
    "play",
  );
  const game = setup([row("Play", 100)], [song]);
  await assert.rejects(game.pilot.step(step, () => {}));
  game.pilot.close();
  song.playing = true;
  await assert.rejects(pilot.step(step, () => {}));
  assert.match(await pilot.music(), /playing "Dream 3"/);
  song.title = "Nightcall";
  assert.match(await pilot.music(), /Earlier, latest first: "Dream 3"/);
  pilot.close();
});
test("a spoken letter picks exactly that choice", async () => {
  for (const [text, want] of [
    ["Be", "B"],
    ["Letter A", "A"],
    ["A.", "A"],
    ["See", "C"],
    ["I think it's D", "D"],
    ["Choice C", "C"],
    ["B, next", "B"],
  ])
    assert.equal(letter(plain(text))?.letter, want, text);
  assert.deepEqual(letter(plain("D in the next question")), {
    letter: "D",
    rest: "next question",
  });
  for (const text of [
    "Is it A or B",
    "see what this is",
    "be quiet",
    "next",
    "open it",
  ])
    assert.ok(!letter(plain(text)), text);
  const page = [
    row("A visual store", 10),
    row("Choice A", 100),
    row("Choice B", 300),
    row("Choice B, crossed out earlier", 600),
    row("Choice C", 500),
  ];
  assert.deepEqual(
    Object.keys(choices({ windows: [{ front: true }], items: page })),
    ["A", "B", "C"],
  );
  const { pilot, clicks } = setup(page, []);
  pilot.speech.transcript = async () => "Be.";
  await pilot.hear(new Uint8Array(1));
  assert.deepEqual(clicks, [320]);
  pilot.speech.transcript = async () => "Letter A";
  await pilot.hear(new Uint8Array(1));
  assert.deepEqual(clicks, [320, 120]);
  pilot.close();
  // Without choices on screen, "see" is just a word.
  const plainPage = setup([row("Save", 10)], []);
  plainPage.pilot.speech.transcript = async () => "See";
  await plainPage.pilot.hear(new Uint8Array(1));
  assert.deepEqual(plainPage.clicks, []);
  plainPage.pilot.close();
});
test("telling the user to click, or giving up, is noticed", () => {
  for (const text of [
    "The question list is open. Click **156** to go to the next unanswered question.",
    "I couldn’t reach 156; please say “next” again.",
    "D didn’t visibly select.",
  ])
    assert.ok(gaveUp(text), text);
  for (const text of [
    "Selected D and moved to question 161.",
    "Opened question 156.",
    "Which playlist do you want?",
    "The email is ready to send. Say yes to confirm.",
    "I can't delete that without your permission.",
    "Shall I delete it? Say yes to go ahead.",
  ])
    assert.ok(!gaveUp(text), text);
});
test("next unanswered counts exactly, and follows the user's rule", async () => {
  const answered = new Set([157, 158, 159]);
  let at = 156;
  let open = false;
  const items = [];
  const draw = () => {
    items.length = 0;
    items.push(
      row(`Question ${at} of 340`, 0, 300),
      row("Choice A", 100),
      row("Choice B", 200),
    );
    if (open)
      for (let n = 155; n < 164; n++)
        items.push(
          row(
            `Question ${n}, PDF question ${n + 123}, ${answered.has(n) ? "answered" : "unanswered"}`,
            (n - 155) * 50,
            200,
          ),
        );
  };
  draw();
  const { pilot } = setup(items, []);
  pilot.hands.click = async (p) => {
    const hit = items.find(
      (i) => p.x === i[2] + i[4] / 2 && p.y === i[3] + i[5] / 2,
    )[1];
    if (/ of 340/.test(hit)) open = !open;
    else if (/^Choice/.test(hit)) answered.add(at);
    else {
      at = Number(/\d+/.exec(hit)[0]);
      open = false;
    }
    draw();
  };
  await pilot.step(
    {
      do: "remember",
      name: "next",
      text: "Go to the next unanswered question.",
    },
    () => {},
  );
  let said;
  pilot.done = (text) => (said = text);
  const say = async (text) => {
    pilot.speech.transcript = async () => text;
    await pilot.hear(new Uint8Array(1));
  };
  await say("Next");
  assert.equal(said, "Question 160");
  await say("B in the next question.");
  assert.equal(said, "Chose B. Question 161");
  assert.ok(answered.has(160));
  await say("Next question, that's all");
  assert.equal(said, "Question 162");
  pilot.close();
});
test("nothing is sent or deleted unless the user asked for it", async () => {
  const { pilot, clicks } = setup(
    [row("Send (Ctrl-Enter)", 100), row("Attach", 300)],
    [],
  );
  await pilot.look(() => {});
  const tryIt = (text, step = { do: "click", on: "Send" }) => {
    pilot.turn = { text };
    return pilot.step(step, () => {}).finally(() => (pilot.turn = null));
  };
  await assert.rejects(tryIt("Finish this email for me"), /didn't ask to send/);
  await assert.rejects(
    tryIt("Finish this", { do: "press", text: "ctrl+enter" }),
    /didn't ask to send/,
  );
  const at = pilot.view.image;
  await assert.rejects(
    tryIt("Finish this", {
      do: "click",
      x: (120 / 1000) * at.w,
      y: (20 / 419) * at.h,
    }),
    /didn't ask to send/,
  );
  await assert.rejects(tryIt("Yes"), /didn't ask to send/);
  await assert.rejects(
    tryIt("Write a question but don't send it"),
    /didn't ask to send/,
  );
  assert.equal(clicks.length, 0);
  await tryIt("Attach something", { do: "click", on: "Attach" });
  await tryIt("Send it");
  pilot.recent.push(["Finish this", "Shall I send it to your coach?"]);
  await tryIt("Yes");
  assert.equal(clicks.length, 3);
  pilot.close();
});
test("a counter keeps its label when it goes up", async () => {
  const { pilot } = setup([], []);
  const shown = [];
  pilot.hands.board = {
    items: [{ name: "deaths" }],
    show: async (s) => shown.push(s.text),
  };
  pilot.watcher.run = async () => {};
  const job = pilot.watcher.start({
    what: "a death",
    name: "deaths",
    label: "Deaths",
    count: 2,
  });
  job.count++;
  await pilot.happened(job);
  assert.deepEqual(shown, ["Deaths: 3"]);
  pilot.close();
});
test("a name copied with its role and place still finds the control", async () => {
  const site = "Garden Club Garden Club https://garden.example.com";
  const { pilot, clicks } = setup([row("Images", 10), row(site, 300)], []);
  await pilot.look(() => {});
  await pilot.step({ do: "click", id: 2, on: `link "${site}"` }, () => {});
  await pilot.step({ do: "click", on: `2 link "${site}" 320,20` }, () => {});
  assert.deepEqual(clicks, [320, 320]);
  pilot.close();
});
test("asking someone to be told something is permission to send", async () => {
  const { pilot, clicks } = setup([row("Send", 100)], []);
  await pilot.look(() => {});
  for (const text of [
    "Tell Sam the bus is late",
    "Ask it to explain this",
    "Now say thanks",
    "Text mom I'm late",
  ]) {
    pilot.turn = { text };
    await pilot.step({ do: "click", on: "Send" }, () => {});
  }
  pilot.turn = null;
  assert.equal(clicks.length, 4);
  pilot.close();
});
test("the second half of a sentence joins the first", async () => {
  const { pilot } = setup([row("Message", 10)], []);
  const asked = [];
  pilot.ask = async function (text) {
    asked.push(text);
    this.turn = { text, rounds: 0, ms: () => 1200 };
  };
  const say = async (text) => {
    pilot.speech.transcript = async () => text;
    await pilot.hear(new Uint8Array(1));
  };
  await say("Remind me to water the plants");
  await say("on Sunday");
  assert.equal(asked.at(-1), "Remind me to water the plants on Sunday");
  // Once something is being done, the rest is added to it.
  pilot.turn.rounds = 1;
  await say("Open Spotify");
  assert.equal(asked.length, 2);
  assert.deepEqual(pilot.turn.said, ["Open Spotify"]);
  pilot.close();
});
test("shortcuts work however they are written", () => {
  for (const [text, want] of [
    ["ctrl+plus", ["ctrl+="]],
    ["Ctrl++", ["ctrl+="]],
    ["ctrl+minus", ["ctrl+-"]],
    ["Ctrl-Plus", ["ctrl+="]],
    ["Control + Return", ["ctrl+enter"]],
    ["ctrl+-", ["ctrl+-"]],
    ["-", ["-"]],
    ["ctrl+a, delete", ["ctrl+a", "delete"]],
    ["ctrl+k then ctrl+s", ["ctrl+k", "ctrl+s"]],
    ["page down", ["pagedown"]],
    ["Right Arrow", ["right"]],
    ["?", ["shift+/"]],
    ["ctrl+,", ["ctrl+,"]],
    ["ctrl+shift+t", ["ctrl+shift+t"]],
    ["f5", ["f5"]],
  ])
    assert.deepEqual(presses(text), want, text);
});
test("Claude is found however it is heard, and iCloud still opens", () => {
  const apps = [
    ["iCloud", 1],
    ["Claude", 2],
  ];
  for (const name of ["Cloud", "clot", "Claud", "Claude"])
    assert.equal(matchApp(name, apps)[1], 2, name);
  assert.equal(matchApp("iCloud", apps)[1], 1);
  assert.equal(matchApp("cloud", [["iCloud", 1]])[1], 1);
});
test("filler in the middle of a request changes nothing", async () => {
  const { pilot } = setup([], []);
  const asked = [];
  pilot.ask = async function (text) {
    asked.push(text);
    this.turn = { text, rounds: 0, ms: () => 900 };
  };
  const say = async (text) => {
    pilot.speech.transcript = async () => text;
    await pilot.hear(new Uint8Array(1));
  };
  await say("Ahem");
  assert.equal(asked.length, 0);
  await say("Tell Sam the bus is late");
  for (const text of ["Mm", "Uh, um", "That's it", "Okay"]) await say(text);
  assert.deepEqual(asked, ["Tell Sam the bus is late"]);
  assert.equal(pilot.queued ?? null, null);
  pilot.turn = null;
  // On its own, "okay" can be an answer.
  await say("Okay");
  assert.equal(asked.length, 2);
  pilot.close();
});
