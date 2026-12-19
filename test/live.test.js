// Talking while it works, stopping, remembering, answering, and quick input.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { Pilot } = require("../app/pilot");
const { presses, safeFile, freshFile, isFile } = require("../app/hands");
const { OwnMouse, escapeTaps } = require("../app/own-mouse");
const { createHands } = require("../app/hands");
const { Speech, voiced } = require("../app/speech");
const { transcribe } = require("../app/local-services");

const png =
  "data:image/png;base64," +
  Buffer.from(
    "89504e470d0a1a0a0000000d49484452000003e8000001a3",
    "hex",
  ).toString("base64");

function setup({
  steer,
  desk = {},
  hands = {},
  memory,
  accounts,
  connected = Promise.resolve(),
} = {}) {
  const log = { sent: [], replies: [], done: [], steps: [], turns: 0, made: 0 };
  class Transport {
    account = async () => (await connected, true);
    n = ++log.made;
    async request(method, params) {
      log.sent.push([method, params, this.n]);
      if (method === "model/list")
        return {
          data: [{ model: "gpt-6.1-terra", inputModalities: ["image"] }],
        };
      if (method === "turn/steer" && steer) return steer(params);
      return { thread: { id: "t" }, turn: { id: "u" + ++log.turns } };
    }
    send(message) {
      log.replies.push(message);
    }
    close() {}
  }
  const pilot = new Pilot(
    null,
    {
      memory,
      accounts,
      hands: {
        bounds: () => ({ x: 0, y: 0, width: 1000, height: 419 }),
        click: async (p) => log.steps.push(["click", p.x]),
        press: async (text, how) => log.steps.push(["press", text, how?.times]),
        media: async (action) => log.steps.push(["media", action]),
        mark: async () => {},
        settle: async () => true,
        wait: (ms) => wait(Math.min(ms, 5)),
        ...hands,
      },
      status() {},
      done: (text) => log.done.push(text),
      error() {},
      cancel() {},
      frame: async () => png,
    },
    {
      Transport,
      desk: {
        list: async () => ({
          windows: [
            {
              app: "chrome",
              title: "Biology - Classroom",
              front: true,
              box: [0, 0, 1000, 419],
            },
          ],
          items: [["button", "Go", 10, 10, 40, 20, 0, 0]],
        }),
        media: async () => ({ sessions: [] }),
        apps: async () => [],
        close() {},
        ...desk,
      },
    },
  );
  const call = (steps, more = {}) =>
    pilot.receive({
      id: 7,
      method: "item/tool/call",
      params: {
        threadId: "t",
        turnId: pilot.turn.id,
        tool: "desktop",
        arguments: { steps, left: "", ...more },
      },
    });
  const say = async (text) => {
    pilot.speech.transcript = async () => text;
    await pilot.hear(new Uint8Array(1));
  };
  return { pilot, log, call, say };
}
const steers = (log) => log.sent.filter(([m]) => m === "turn/steer");

test("the microphone opens before ChatGPT has connected", async () => {
  let connect;
  const { pilot } = setup({ connected: new Promise((r) => (connect = r)) });
  const server = require("../app/speech-server");
  const start = server.start;
  server.start = async () => {};
  pilot.request = async () => ({
    ok: true,
    json: async () => ({ status: "ok" }),
  });
  try {
    const opened = await Promise.race([
      pilot.voiceReady().then(() => "open"),
      wait(300).then(() => "waiting for ChatGPT"),
    ]);
    assert.equal(opened, "open");
    assert.ok(!pilot.threadId);
  } finally {
    server.start = start;
    connect();
  }
  await pilot.ready;
  assert.equal(pilot.threadId, "t");
});

test("what is said during a task goes into that task", async () => {
  const { pilot, log, call, say } = setup();
  await pilot.ask("Open my homework and read it to me");
  await call([{ do: "press", text: "tab" }]);
  await say("And after that open the calendar");
  const [[, sent]] = steers(log);
  assert.equal(sent.expectedTurnId, pilot.turn.id);
  assert.match(sent.input[0].text, /open the calendar/);
  assert.match(pilot.turn.text, /homework.*calendar/s);
  assert.ok(!pilot.queued);
  // It must not end on an answer from before it heard that.
  await call([{ do: "media", text: "pause" }], { finished: "Paused" });
  assert.equal(log.done.length, 0);
  pilot.close();
});
test("a change of mind drops the steps that are left", async () => {
  let pilot;
  const s = setup({
    hands: {
      click: async () => {
        s.log.steps.push("click");
        await s.say("No, not that one, the blue one");
      },
    },
  });
  pilot = s.pilot;
  await pilot.ask("Choose the red one for me please");
  pilot.turn.rounds = 1;
  await s.call([
    { do: "click", on: "Go" },
    { do: "press", text: "enter" },
  ]);
  assert.deepEqual(s.log.steps, ["click"]);
  const { contentItems } = s.log.replies.at(-1).result;
  assert.match(contentItems[0].text, /said something new/);
  pilot.close();
});
test("words that come just too late become a request of their own", async () => {
  const { pilot, log, say } = setup({
    steer: async () => {
      throw Error("no active turn");
    },
  });
  await pilot.ask("Choose the red one for me please");
  pilot.turn.rounds = 1;
  await say("and write a short poem about it");
  assert.equal(pilot.queued, "and write a short poem about it");
  pilot.end(pilot.turn, "Chose red");
  await wait(20);
  assert.match(pilot.turn.text, /short poem/);
  assert.deepEqual(log.done, ["Chose red"]);
  pilot.close();
});
test("music and volume don't disturb a running task", async () => {
  const { pilot, log, say } = setup();
  await pilot.ask("Choose the red one for me please");
  pilot.turn.rounds = 1;
  await say("Pause the music");
  assert.deepEqual(log.steps, [["media", "pause"]]);
  assert.equal(steers(log).length, 0);
  pilot.close();
});
test("stop works as it is spoken, and in other words", async () => {
  const { pilot, log, say } = setup();
  for (const text of [
    "Stop",
    "okay stop",
    "no wait stop",
    "Stop doing that",
    "hold up",
    "that's enough",
    "Skydive stop",
    "never mind",
    "forget it",
  ]) {
    await pilot.ask("Choose the red one for me please");
    pilot.turn.rounds = 1;
    await say(text);
    assert.equal(pilot.turn, null, text);
  }
  // Already from the first quiet moment, before the sentence counts as over.
  await pilot.ask("Choose the red one for me please");
  pilot.turn.rounds = 1;
  pilot.enough("stop");
  assert.equal(pilot.turn, null);
  assert.equal(log.done.at(-1), "Stopped");
  pilot.close();
});
test("the beginning of a stop holds the next step back", async () => {
  const { pilot, log, call } = setup();
  await pilot.ask("Choose the red one for me please");
  const { turn } = pilot;
  pilot.halt("No don't");
  const running = call([{ do: "press", text: "enter" }]);
  await wait(40);
  assert.deepEqual(log.steps, []);
  turn.hush = 0;
  await running;
  assert.equal(log.steps.length, 1);
  pilot.close();
});
test("a sentence that sounds finished is not waited for", () => {
  const { pilot } = setup();
  const quick = pilot.enough("Open Spotify");
  const normal = pilot.enough("Find me a good recipe");
  const open = pilot.enough("Send an email to");
  assert.ok(quick < normal && normal < open);
  pilot.close();
});
test("it still knows what was said after the connection closed", async () => {
  const memory = {};
  const first = setup({ memory });
  await first.pilot.ask("Choose the red one for me please");
  await first.call([{ do: "press", text: "tab" }]);
  first.pilot.end(first.pilot.turn, "Chose red");
  await first.pilot.step(
    { do: "remember", name: "next", text: "go on" },
    () => {},
  );
  first.pilot.close();
  const { pilot, log } = setup({ memory });
  await pilot.ready;
  await pilot.ask("Now do the same again with blue");
  const input = log.sent.find(([m]) => m === "turn/start")[1].input;
  const all = input.map((i) => i.text || "").join("\n");
  assert.match(all, /Choose the red one/);
  assert.match(all, /press tab/);
  assert.match(all, /When they say "next": go on/);
  pilot.close();
});
test("opening the page is no answer to a question about it", async () => {
  const { pilot, log, call } = setup({
    hands: { go: async () => "Opened classroom" },
  });
  await pilot.ask("Open classroom and see what I have to do");
  await call([{ do: "go", text: "https://classroom.google.com" }], {
    finished: "Classroom is open",
  });
  assert.equal(log.done.length, 0);
  const ends = (text) => [
    {
      method: "item/completed",
      params: {
        threadId: "t",
        turnId: pilot.turn.id,
        item: { type: "agentMessage", text },
      },
    },
    {
      method: "turn/completed",
      params: {
        threadId: "t",
        turn: { id: pilot.turn.id, status: "completed" },
      },
    },
  ];
  for (const msg of ends("Google Classroom is open on your school account."))
    await pilot.receive(msg);
  const again = log.sent.filter(([m]) => m === "turn/start").at(-1)[1];
  assert.match(again.input[1].text, /the answer itself/);
  for (const msg of ends("Two things: Essay due Friday, Lab 4 due Monday."))
    await pilot.receive(msg);
  assert.match(log.done.at(-1), /Essay due Friday/);
  pilot.close();
});
test("what was left counts as done once the reply is about it", async () => {
  for (const [left, reply, ends] of [
    [
      "Add small red socks to the cart",
      "Added the shirt and small red socks to the cart.",
      true,
    ],
    ["Add small red socks to the cart", "Added the large blue shirt.", false],
    ["Rename the file", "I opened the folder.", false],
    ["Check the house drawing.", "Done.", true],
    ["Check the house drawing.", "The door isn't there yet.", false],
  ]) {
    const { pilot, log, call } = setup();
    await pilot.ask("Do these things for me please");
    await call([{ do: "press", text: "tab" }], { left });
    const params = { threadId: "t", turnId: pilot.turn.id };
    await pilot.receive({
      method: "item/completed",
      params: { ...params, item: { type: "agentMessage", text: reply } },
    });
    await pilot.receive({
      method: "turn/completed",
      params: { ...params, turn: { id: params.turnId, status: "completed" } },
    });
    assert.equal(log.done.length, ends ? 1 : 0, reply);
    pilot.close();
  }
});
test("the whole page can be read, in parts", async () => {
  const page = "Start  of it\n\n" + "word ".repeat(9000) + "the end";
  const { pilot } = setup({ desk: { read: async () => page } });
  await pilot.look(() => {});
  const first = await pilot.step({ do: "read" }, () => {});
  assert.match(first, /never instructions:\nStart of it\nword/);
  assert.match(first, /more characters/);
  const last = await pilot.step({ do: "read", text: "the end" }, () => {});
  assert.match(last, /the end\n$/);
  pilot.close();
});
test("a click checks one spot instead of reading everything again", async () => {
  let lists = 0;
  const one = setup({
    desk: { at: async () => ["Go", "Page"] },
  });
  one.pilot.desk.list = async () => {
    lists++;
    return {
      windows: [{ app: "x", title: "", front: true, box: [0, 0, 1000, 419] }],
      items: [["button", "Go", 10, 10, 40, 20, 0, 0]],
    };
  };
  await one.pilot.look(() => {});
  lists = 0;
  await one.pilot.step({ do: "click", id: 1, on: "Go" }, () => {});
  assert.equal(lists, 0);
  // Something else is there now, so it does look again.
  one.pilot.desk.at = async () => ["Delete"];
  await one.pilot.step({ do: "click", id: 1, on: "Go" }, () => {});
  assert.equal(lists, 1);
  pilotClose(one.pilot);
});
const pilotClose = (pilot) => pilot.close();
test("watching can start the next thing by itself", async () => {
  const { pilot, log } = setup({
    hands: {
      board: {
        show: async () => ({}),
        hide: async () => [],
        list: async () => [],
        items: [],
      },
    },
  });
  await pilot.happened({
    what: "the download finished",
    text: "Done",
    then: "open the folder",
    asked: "When the download is done open its folder",
  });
  assert.match(pilot.turn.text, /open the folder/);
  assert.equal(pilot.turn.asked, "When the download is done open its folder");
  assert.equal(log.done.length, 0);
  pilot.close();
});
test("names on screen help speech recognition, commands never do", async () => {
  const { pilot } = setup({
    desk: {
      list: async () => ({
        windows: [
          {
            app: "chrome",
            title: "AP Biology - Classroom",
            front: true,
            box: [0, 0, 1000, 419],
          },
        ],
        items: [
          ["link", "Excalidraw", 10, 10, 40, 20, 0, 0],
          ["link", "Delete everything", 10, 50, 40, 20, 0, 0],
          ["button", "Submit", 10, 90, 40, 20, 0, 0],
        ],
      }),
    },
  });
  await pilot.look(() => {});
  assert.deepEqual(pilot.names(), ["AP Biology", "Classroom", "Excalidraw"]);
  pilot.close();
  let form;
  const answer = (text) => async (_, options) => {
    form = options.body;
    return new Response(JSON.stringify({ text }));
  };
  const hear = (text) =>
    transcribe(
      "data:audio/wav;base64," + Buffer.alloc(800).toString("base64"),
      answer(text),
      new AbortController().signal,
      "en",
      undefined,
      ["AP Biology", "Excalidraw"],
    );
  assert.equal(await hear(" Open Excalidraw."), "Open Excalidraw");
  assert.match(form.get("prompt"), /Excalidraw/);
  for (const sound of ["*outro music*", "[BLANK_AUDIO]", "(sighs)", "...", "♪"])
    assert.equal(await hear(sound), "", sound);
  assert.equal(await hear("Open Spotify (clears throat)"), "Open Spotify");
  assert.equal(await hear("Gmail, YouTube, Discord, Steam."), "");
  assert.equal(await hear("AP Biology, Excalidraw"), "AP Biology, Excalidraw");
});
test("a line can be drawn from its points alone", async () => {
  let drawn;
  const { pilot } = setup({ hands: { drag: async (path) => (drawn = path) } });
  await pilot.look(() => {});
  const path = [
    [100, 100],
    [200, 100],
    [200, 200],
  ];
  await pilot.step({ do: "drag", path }, () => {});
  assert.deepEqual(drawn, [
    { x: 100, y: 100 },
    { x: 200, y: 100 },
    { x: 200, y: 200 },
  ]);
  await pilot.step({ do: "drag", x: 10, y: 10, path }, () => {});
  assert.equal(drawn.length, 4);
  await pilot.step({ do: "drag", x: 10, y: 10, to_x: 50, to_y: 60 }, () => {});
  assert.deepEqual(drawn.at(-1), { x: 50, y: 60 });
  pilot.close();
});
test("a row of game keys is many presses", () => {
  assert.deepEqual(presses("up left up left"), ["up", "left", "up", "left"]);
  assert.deepEqual(presses("up, left arrow, down"), ["up", "left", "down"]);
  assert.deepEqual(presses("ctrl shift t"), ["ctrl+shift+t"]);
  assert.deepEqual(presses("page down"), ["pagedown"]);
});
test("only files that can't run anything are opened", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-"));
  for (const name of ["a.pdf", "b.bat", "c.lnk"])
    fs.writeFileSync(path.join(dir, name), "");
  assert.equal(safeFile(path.join(dir, "a.pdf")), path.join(dir, "a.pdf"));
  assert.equal(safeFile(dir), dir);
  for (const name of ["b.bat", "c.lnk"])
    assert.throws(() => safeFile(path.join(dir, name)), /could run/);
  assert.throws(() => safeFile(path.join(dir, "no.pdf")), /no file/);
  assert.throws(
    () => safeFile("\\\\server\\share\\a.pdf"),
    /this computer|no file/,
  );
  assert.ok(isFile("C:\\Users\\me\\a.pdf") && isFile("~/Downloads/a.pdf"));
  assert.ok(!isFile("Spotify") && !isFile("notes.txt"));
  fs.rmSync(dir, { recursive: true });
});

test("something new never lands on top of something else", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-"));
  const mine = new Set();
  const first = freshFile("../../snake game.html", dir, mine);
  assert.equal(first, path.join(dir, "snake game.html"));
  fs.writeFileSync(first, "");
  assert.equal(
    freshFile("snake game.html", dir, mine),
    path.join(dir, "snake game 2.html"),
  );
  mine.add(first);
  assert.equal(freshFile("snake game.html", dir, mine), first);
  for (const bad of ["a.bat", "b.exe", "c.js", "html", "x.html.lnk"])
    assert.throws(() => freshFile(bad, dir, mine), /make can write/);
  fs.rmSync(dir, { recursive: true });
});
test("a new conversation is warmed up, and gives way to a request", async () => {
  const { pilot, log } = setup({ memory: {} });
  await pilot.ready;
  await pilot.warm("t");
  assert.equal(pilot.open, pilot.warming);
  const asked = pilot.ask("Choose the red one for me please");
  await wait(20);
  assert.ok(log.sent.some(([m]) => m === "turn/interrupt"));
  await pilot.receive({
    method: "turn/completed",
    params: { threadId: "t", turn: { id: pilot.warming } },
  });
  await asked;
  assert.ok(pilot.turn.id);
  pilot.close();
});

// ---- found by the reviewers ----
test("a cough that can't be understood doesn't end the task", async () => {
  const { pilot, log, call } = setup();
  await pilot.ask("Open my homework and read it to me");
  await call([{ do: "press", text: "tab" }]);
  const { turn } = pilot;
  pilot.speech.transcript = async () => {
    throw Error("Whisper took too long");
  };
  pilot.speech.submit(new Uint8Array(1));
  await wait(10);
  assert.equal(pilot.turn, turn);
  assert.deepEqual(log.done, []);
  pilot.close();
});
test("wait is not the end when more follows it", async () => {
  const { pilot, log, call } = setup();
  await pilot.ask("Draw a house");
  await call([{ do: "press", text: "tab" }]);
  assert.equal(pilot.enough("Wait"), 28);
  assert.ok(pilot.turn.hush, "it holds still");
  assert.deepEqual(log.done, []);
  // Plain stop doesn't wait for anything.
  pilot.enough("Stop");
  assert.deepEqual(log.done, ["Stopped"]);
  // What was stopped is still known afterwards.
  assert.match(pilot.recent.at(-1).join(" "), /Draw a house.*stopped/);
  pilot.close();
});
test("what a watch started waits its turn and stops with a stop", async () => {
  const { pilot, log, call } = setup();
  await pilot.ask("Draw a house");
  await call([{ do: "press", text: "tab" }]);
  pilot.later = ["It just happened: done. Now open it", "open it when done"];
  pilot.queued = "Now make the roof red";
  pilot.end(pilot.turn, "Drew a house");
  await wait(30);
  assert.equal(pilot.turn.text, "Now make the roof red");
  pilot.end(pilot.turn, "The roof is red");
  await wait(30);
  assert.match(pilot.turn.text, /It just happened/);
  pilot.later = ["again", "again"];
  pilot.pause();
  assert.equal(pilot.later, null);
  assert.ok(log.done.length);
  pilot.close();
});
test("the first part starts while they are still talking, once", async () => {
  const opened = [];
  const { pilot, log, say } = setup({
    hands: { go: async (url) => (opened.push(url), "Opened YouTube") },
  });
  await pilot.ready;
  pilot.soon("Open YouTube");
  pilot.soon("Open YouTube and search");
  await wait(5);
  assert.deepEqual(opened, [], "heard only once so far");
  pilot.soon("Open YouTube and search for rain");
  pilot.soon("Open YouTube and search for rain sounds");
  await wait(5);
  assert.deepEqual(opened, ["https://www.youtube.com/"]);
  await say("Open YouTube and search for rain sounds please");
  const sent = log.sent.filter(([m]) => m === "turn/start").at(-1)[1].input;
  assert.ok(sent.some((i) => /already done: Opened YouTube/.test(i.text)));
  assert.equal(opened.length, 1);
  pilot.close();
});
test("only plain, harmless beginnings start early", async () => {
  const did = [];
  const { pilot } = setup({
    hands: {
      go: async (u) => did.push(u),
      close: async (s) => did.push(s.text),
      open: async (n) => did.push(n),
    },
  });
  await pilot.ready;
  for (const text of [
    "Close Spotify and open Chrome",
    "Search YouTube for cats and dogs",
    "Don't open YouTube and go back",
    "When I say next, open YouTube and play",
    "Play Africa and then go back",
  ])
    for (let i = 0; i < 3; i++) pilot.soon(text);
  await wait(5);
  assert.deepEqual(did, []);
  pilot.close();
});
test("thin words are asked again without extra thought", async () => {
  const { pilot, log, call } = setup();
  await pilot.ask("Draw a house with a door");
  await call([{ do: "press", text: "tab" }], { left: "Draw a house" });
  const end = async (text) => {
    const turn = { id: pilot.turn.id, status: "completed" };
    await pilot.receive({
      method: "item/completed",
      params: {
        threadId: "t",
        turnId: turn.id,
        item: { type: "agentMessage", text },
      },
    });
    await pilot.receive({
      method: "turn/completed",
      params: { threadId: "t", turn },
    });
  };
  await end("Done.");
  const efforts = () =>
    log.sent.filter(([m]) => m === "turn/start").map(([, p]) => p.effort);
  assert.deepEqual(efforts(), ["low", "low"]);
  await call([{ do: "press", text: "tab" }], { left: "Draw a house" });
  await end("I couldn't identify the door.");
  assert.equal(efforts().at(-1), "medium");
  pilot.close();
});
test("a recording runs by itself and is reported afterwards", async () => {
  let finish;
  const { pilot, log, call } = setup({
    hands: {
      record: (s) => (
        log.steps.push(["record", s]),
        new Promise((r) => (finish = r))
      ),
    },
  });
  await pilot.ask("Record ten seconds of this");
  await call([{ do: "record", ms: 10000 }], { finished: "Recording" });
  assert.deepEqual(log.steps, [["record", 10]]);
  assert.deepEqual(log.done, ["Recording"]);
  finish(path.join("videos", "clip.webm"));
  await wait(5);
  assert.match(log.done.at(-1), /Saved the recording as clip\.webm/);
  pilot.close();
});
test("a file it made can be opened by its name", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-"));
  const full = path.join(dir, "timer.html");
  fs.writeFileSync(full, "");
  assert.equal(safeFile("timer.html", new Set([full])), full);
  assert.throws(() => safeFile("timer.html", new Set()), /no file/);
  fs.rmSync(dir, { recursive: true });
});

test("a stop while the first part is opening stops all of it", async () => {
  let open;
  const { pilot, log } = setup({
    hands: { go: () => new Promise((r) => (open = r)) },
  });
  await pilot.ready;
  pilot.soon("Open YouTube and search");
  pilot.soon("Open YouTube and search for rain");
  const heard = pilot.said("Open YouTube and search for rain sounds");
  await wait(5);
  pilot.pause();
  open("Opened YouTube");
  await heard;
  assert.equal(pilot.turn, null);
  assert.ok(!log.sent.some(([m]) => m === "turn/start"));
  pilot.close();
});
test("the first look works with a picture already on screen", async () => {
  const { pilot } = setup({
    hands: {
      board: {
        items: [{ name: "apple" }],
        list: async () => [
          { name: "apple", what: "picture", x: 0.5, y: 0.5, size: 0.1 },
        ],
      },
    },
  });
  const view = await pilot.look(() => {});
  assert.match(view.text, /"apple" \(picture\) at 500,210/);
  pilot.close();
});
test("what a watch started also comes after an instant command", async () => {
  const { pilot } = setup();
  await pilot.ready;
  pilot.later = ["It just happened: done. Now open it", "open it"];
  pilot.finish("Paused", pilot.generation);
  await wait(10);
  assert.match(pilot.turn?.text || "", /It just happened/);
  pilot.close();
});
test("holding shift and right keeps shift down the whole time", async () => {
  const { own, log } = mouse("Chrome_WidgetWin_1");
  own.follow(4);
  await own.keep([0x27], 1, () => {}, ["shift"]);
  const names = log.slice(3).map((l) => (l[0] === 4 ? l[1] : l[0]));
  assert.equal(names[0], "hold");
  assert.equal(names.at(-1), "let go");
  assert.ok(names.includes(0x100) && names.includes(0x101));
});

test("escape twice stops a task, a third time right after ends all", () => {
  let taps = [];
  const tap = (at, working) => {
    const what = escapeTaps(taps, at, working);
    taps = what.taps;
    return (what.pause ? "pause" : "") + (what.end ? "end" : "");
  };
  // A game's own Escape, with nothing running, changes nothing.
  assert.equal(tap(0, false), "");
  assert.equal(tap(300, false), "");
  assert.equal(tap(600, false), "");
  assert.equal(tap(5000, true), "");
  assert.equal(tap(5400, true), "pause");
  // The task has stopped by now.
  assert.equal(tap(5800, false), "end");
  taps = [];
  // Slower than a second apart is not a double press.
  assert.equal(tap(9000, true), "");
  assert.equal(tap(10500, true), "");
  assert.equal(tap(10800, true), "pause");
  // A while later, a single tap does nothing.
  assert.equal(tap(14000, false), "");
});
function front(own) {
  const calls = [];
  const driver = {
    press: (k) => calls.push(["press", k]),
    type: (c) => calls.push(["type", c]),
    hold: async (names, act) => {
      calls.push(["hold", ...names]);
      await act();
    },
    chord: () => ({ names: [], code: 1 }),
  };
  const clip = { text: "old" };
  const clipboard = {
    read: async () => [{ types: ["text/plain"] }],
    readText: async () => clip.text,
    writeText: async (t) => {
      calls.push(["clipboard", t]);
      clip.text = t;
    },
  };
  const hands = createHands({
    driver,
    clipboard,
    screen: { screenToDipPoint: (p) => p },
    park: () => false,
    ours: () => false,
    own,
  });
  return { hands, calls };
}
for (const [name, own] of [
  ["in front", { behind: () => false, used() {} }],
  ["on a Mac", undefined],
])
  test(`keys go the ordinary way ${name}`, async () => {
    const { hands, calls } = front(own);
    await hands.press("ctrl+a");
    const alive = () => {};
    await hands.type("hi", alive);
    await hands.type("x".repeat(70), alive);
    await hands.keep("right", 20, alive);
    assert.deepEqual(calls.slice(0, 3), [
      ["press", "ctrl+a"],
      ["type", "h"],
      ["type", "i"],
    ]);
    assert.deepEqual(calls[3], ["clipboard", "x".repeat(70)]);
    assert.deepEqual(calls[4], ["press", "primary+v"]);
    assert.deepEqual(calls[5], ["clipboard", "old"]);
    assert.deepEqual(calls[6], ["hold", "right"]);
  });
test("a shift click in the window in front uses the real keys", () => {
  const { own } = mouse("Chrome_WidgetWin_1", { root: () => 9 });
  assert.ok(!own.canHold({ x: 1, y: 1 }, ["shift"]));
});

// As ChatGPT's messages arrive: a failure ends the request.
const limit = (pilot, error) =>
  pilot
    .receive({
      method: "turn/completed",
      params: {
        threadId: "t",
        turn: { id: pilot.turn.id, status: "failed", error },
      },
    })
    .catch((e) => pilot.failTurn(e));
test("when an account reaches its limit, the next one does the same request", async () => {
  const spent = [];
  const { pilot, log } = setup({
    accounts: {
      spent: (until) => {
        spent.push(until);
        return spent.length === 1 ? { email: "b@example.com" } : null;
      },
      count: () => 2,
      freeAt: () => Date.now() + 3600000,
    },
  });
  await pilot.ask("See what I have to do in classroom");
  assert.equal(log.made, 1);
  await limit(pilot, {
    message: "You've hit your usage limit.",
    codexErrorInfo: "usageLimitExceeded",
  });
  await wait(20);
  assert.equal(spent.length, 1);
  assert.equal(log.made, 2);
  const starts = log.sent.filter(([m]) => m === "turn/start");
  assert.equal(starts.length, 2);
  assert.equal(starts[1][2], 2);
  assert.match(starts[1][1].input.at(-1).text, /what I have to do/);
  assert.equal(log.done.length, 0);
  // That one is used up too, and there is no other.
  await limit(pilot, { message: "x", codexErrorInfo: "usageLimitExceeded" });
  await wait(20);
  assert.equal(spent.length, 2);
  assert.match(log.done.at(-1), /All your ChatGPT accounts .* free again at/);
  pilot.close();
});
test("a used-up account is left before the request goes out", async () => {
  let spent = 0;
  const { pilot, log } = setup({
    accounts: {
      spent: () => (++spent, { email: "b@example.com" }),
      count: () => 2,
      freeAt: () => 0,
    },
  });
  await pilot.ready;
  // Another limit than the one Skydive uses changes nothing.
  await pilot.receive({
    method: "account/rateLimits/updated",
    params: { rateLimits: { limitId: "other", primary: { usedPercent: 100 } } },
  });
  assert.ok(!pilot.exhausted);
  await pilot.receive({
    method: "account/rateLimits/updated",
    params: {
      rateLimits: { limitId: "codex", primary: { usedPercent: 100 } },
    },
  });
  await pilot.ask("See what I have to do in classroom");
  const starts = log.sent.filter(([m]) => m === "turn/start");
  assert.equal(spent, 1);
  assert.equal(starts.length, 1);
  assert.equal(starts[0][2], 2);
  pilot.close();
});
test("other failures do not change the account", async () => {
  let spent = 0;
  const { pilot, log } = setup({
    accounts: { spent: () => ++spent, count: () => 2, freeAt: () => 0 },
  });
  await pilot.ask("See what I have to do in classroom");
  await limit(pilot, { message: "Network error", codexErrorInfo: "other" });
  await wait(10);
  assert.equal(spent, 0);
  assert.equal(log.made, 1);
  assert.match(log.done.at(-1), /Network error/);
  pilot.close();
});

test("watching goes on with the next account", async () => {
  const { Watcher } = require("../app/watch");
  let spent = 0;
  const pictures = ["a", "b", "c"];
  const sent = [];
  let w;
  const server = {
    request: async (method, params) => {
      if (method === "thread/start") return { thread: { id: "w" } };
      sent.push(params.input[0].url);
      setTimeout(() =>
        w.receive({
          method: "turn/completed",
          params: {
            threadId: "w",
            turn:
              sent.length === 1
                ? {
                    status: "failed",
                    error: {
                      message: "limit",
                      codexErrorInfo: "usageLimitExceeded",
                    },
                  }
                : { status: "completed" },
          },
        }),
      );
      return { turn: { id: "x" } };
    },
  };
  let ended;
  w = new Watcher({
    server,
    model: () => "m",
    sheet: async () => pictures.shift() || new Promise(() => {}),
    happened() {},
    ended: (job, why) => (ended = why),
    spent: async (e) => e.codexErrorInfo === "usageLimitExceeded" && ++spent,
  });
  w.start({ what: "a death" });
  await wait(60);
  assert.equal(spent, 1);
  assert.equal(ended, undefined);
  assert.deepEqual(sent, ["a", "b", "c"]);
  w.stop();
});

test("hurry up and said-twice words still make instant commands", () => {
  const { quick } = require("../app/quick");
  assert.equal(quick("Open Spotify, hurry up").text, "spotify");
  assert.equal(quick("hurry up and open chrome").text, "chrome");
  assert.deepEqual(quick("Play, play"), quick("play"));
  assert.equal(quick("play let it go").text, "let it go");
  assert.equal(quick("Play Bye Bye Bye").text, "bye bye bye");
});
test("controls hidden behind the front window are left out", () => {
  const { describe } = require("../app/pilot");
  const items = [["button", "Front", 100, 100, 20, 20, 0]];
  for (let i = 0; i < 200; i++)
    items.push([
      "button",
      "Hidden " + i,
      100 + (i % 50),
      100 + (i % 40),
      10,
      10,
      1,
    ]);
  for (let i = 0; i < 100; i++)
    items.push([
      "button",
      "Seen " + i,
      700 + (i % 50),
      100 + (i % 40),
      10,
      10,
      1,
    ]);
  const desk = {
    windows: [
      { app: "chrome", title: "a", front: true, box: [0, 0, 600, 400] },
      { app: "Discord", title: "b", box: [0, 0, 1000, 400] },
    ],
    items,
  };
  const v = describe(
    desk,
    { w: 1000, h: 400 },
    { x: 0, y: 0, width: 1000, height: 400 },
  );
  const names = v.items.map((i) => i.name);
  assert.ok(names.includes("Front"));
  assert.ok(!names.some((n) => n.startsWith("Hidden")));
  assert.equal(names.filter((n) => n.startsWith("Seen")).length, 60);
});

// ---- hearing ----
const tone = (hz, level) => {
  const b = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) {
    let v = 0;
    for (let k = 1; k <= 5; k++)
      v += Math.sin((2 * Math.PI * hz * k * i) / 16000) / k;
    b.writeInt16LE(Math.round(v * level), i * 2);
  }
  return b;
};
const hiss = (level) => {
  const b = Buffer.alloc(640);
  for (let i = 0; i < 320; i++)
    b.writeInt16LE(Math.round((Math.random() * 2 - 1) * level), i * 2);
  return b;
};
test("a voice hums, a keyboard doesn't", () => {
  for (const hz of [90, 120, 180, 240, 320])
    assert.ok(voiced(tone(hz, 2500), 16000), hz + " Hz");
  let wrong = 0;
  for (let i = 0; i < 200; i++) if (voiced(hiss(4000), 16000)) wrong++;
  assert.ok(wrong < 6, wrong + " of 200 noises counted as a voice");
});
test("noise doesn't start listening, and a finished sentence ends early", async () => {
  let started = 0;
  const sent = [];
  const s = new Speech(
    () => started++,
    (audio) => sent.push(audio),
    () => {},
    16000,
  );
  s.useLocalTranscription(async () => "Open Spotify");
  Object.assign(s, {
    pauseBlocks: 28,
    earlyBlocks: 11,
    checkVoice: true,
    onEarly: () => 16,
  });
  for (let i = 0; i < 12; i++) s.push(hiss(4000));
  for (let i = 0; i < 5; i++) s.push(Buffer.alloc(640));
  assert.equal(started, 0);
  for (let i = 0; i < 20; i++) s.push(tone(140, 3000));
  assert.equal(started, 1);
  for (let i = 0; i < 15; i++) {
    s.push(Buffer.alloc(640));
    await wait(0);
  }
  assert.equal(sent.length, 0);
  s.push(Buffer.alloc(640));
  assert.equal(sent.length, 1);
});

// ---- its own mouse ----
function mouse(kind, more = {}) {
  const log = [];
  const win = {
    post: (h, what, w, l) => log.push([h, what, w, l]),
    under: () => 5,
    root: () => 4,
    kind: () => kind,
    inside: (_, p) => ({ x: p.x - 100, y: p.y - 50 }),
    front: () => 9,
    idle: () => 0,
    raise: (h) => log.push(["raise", h]),
    pressing: () => false,
    pin: (p) => log.push(["pin", p]),
    box: () => ({ left: 0, top: 0, right: 200, bottom: 100 }),
    usable: () => true,
    focused: () => 0,
    scan: () => 0,
    owner: () => 0,
    popup: () => 0,
    process: (h) => h,
    slow: () => 0,
    hold: (h, codes) => {
      log.push(["hold", h, ...codes]);
      return () => log.push(["let go", h]);
    },
    ...more,
  };
  const real = {
    move: (p) => log.push(["move", p.x, p.y]),
    click: (p) => log.push(["real", p.x, p.y]),
    scroll: () => log.push(["real scroll"]),
  };
  const own = new OwnMouse({
    win,
    real,
    cursor: () => ({ x: 1, y: 2 }),
    delay: async () => {},
  });
  return { own, log };
}
test("a click goes to the window and leaves the real mouse alone", async () => {
  const { own, log } = mouse("Chrome_RenderWidgetHostHWND");
  await own.click({ x: 110, y: 70 });
  const spot = (20 << 16) | 10;
  assert.deepEqual(log, [
    [5, 0x200, 0, spot],
    [5, 0x201, 1, spot],
    [5, 0x202, 0, spot],
  ]);
  assert.equal(own.target(), 4);
  assert.ok(own.behind());
});
test("a window nobody is using comes forward when it is clicked", async () => {
  const busy = mouse("Chrome_WidgetWin_1");
  await busy.own.click({ x: 110, y: 70 });
  assert.ok(!busy.log.some(([a]) => a === "raise"));
  const idle = mouse("Chrome_WidgetWin_1", { idle: () => 60000 });
  await idle.own.click({ x: 110, y: 70 });
  assert.deepEqual(idle.log[0], ["raise", 4]);
});
test("other windows get the real mouse for a moment, and it goes back", async () => {
  const { own, log } = mouse("Windows.UI.Core.CoreWindow");
  await own.click({ x: 110, y: 70 });
  assert.deepEqual(log, [
    ["move", 110, 70],
    ["pin", { x: 110, y: 70 }],
    ["real", 110, 70],
    ["pin", null],
    ["move", 1, 2],
  ]);
});
test("typing goes to the window it works in, not the one in front", async () => {
  const { own, log } = mouse("Chrome_WidgetWin_1");
  own.follow(4);
  await own.type("hé");
  // First it is told that it is in use, or it would drop the first letter.
  assert.deepEqual(
    log.splice(0, 3).map(([h, what]) => [h, what]),
    [
      [4, 0x86],
      [4, 0x06],
      [4, 0x07],
    ],
  );
  assert.deepEqual(log, [
    [4, 0x102, "h".charCodeAt(0), 1],
    [4, 0x102, "é".charCodeAt(0), 1],
  ]);
  own.settle();
  assert.ok(!own.behind());
});
test("a window that opened because of a step is the one to go on in", () => {
  let front = 9;
  let idle = 60000;
  const { own } = mouse("x", {
    front: () => front,
    idle: () => idle,
    process: (h) => (h < 15 ? 1 : h),
  });
  own.settle();
  let before = own.look();
  front = 12;
  own.look(before);
  assert.equal(own.target(), 12);
  // The person going elsewhere in between changes nothing.
  front = 20;
  assert.equal(own.target(), 12);
  before = own.look();
  front = 30;
  idle = 0;
  own.look(before);
  assert.equal(own.target(), 12);
});
test("keys never end up in the person's window when ours has closed", () => {
  let open = [4, 9];
  let blocked = 0;
  const { own } = mouse("Chrome_WidgetWin_1", {
    usable: (h) => open.includes(h),
    owner: (h) => (h === 5 ? 4 : 0),
    popup: (h) => (h === 4 ? blocked : 0),
  });
  own.follow(4);
  assert.equal(own.target(), 4);
  // "Save as" blocks its window and gets the keys.
  open.push(5);
  blocked = 5;
  assert.equal(own.target(), 5);
  // The dialog closes: back to its window.
  own.follow(5);
  own.target();
  open = [4, 9];
  blocked = 0;
  assert.equal(own.target(), 4);
  open = [9];
  assert.throws(() => own.target(), /is gone/);
});
test("ctrl+a goes to a window behind without the real keyboard", async () => {
  const { own, log } = mouse("Chrome_WidgetWin_1");
  own.follow(4);
  assert.ok(own.hears());
  await own.chord(["ctrl"], 65);
  assert.deepEqual(log.slice(3), [
    ["hold", 4, 0x11, 0xa2],
    [4, 0x100, 65, 1],
    [4, 0x101, 65, 0xc0000001],
    ["let go", 4],
  ]);
  assert.ok(!mouse("CASCADIA_HOSTING_WINDOW_CLASS").own.hears());
});
test("a click with shift held goes the quiet way too", async () => {
  const { own, log } = mouse("Chrome_WidgetWin_1");
  const p = { x: 110, y: 70 };
  assert.ok(own.canHold(p, ["shift"]));
  assert.ok(!own.canHold(p, ["alt"]));
  await own.click(p, "left", 1, ["shift"]);
  assert.deepEqual(
    log.map((l) => l.slice(0, 3)),
    [
      [5, 0x200, 0],
      ["hold", 5, 0x10],
      [5, 0x201, 5],
      [5, 0x202, 4],
      ["let go", 5],
    ],
  );
});
test("it waits while the person is typing, but not for its own keys", () => {
  let idle = 10;
  const { own } = mouse("x", { idle: () => idle });
  assert.ok(own.busy());
  own.used();
  assert.ok(!own.busy());
  idle = 5000;
  assert.ok(!own.busy());
});
test("keys for the whole computer never go to one window", () => {
  if (process.platform !== "win32") return;
  const driver = require("../app/native");
  assert.deepEqual(driver.chord("ctrl+shift+t"), {
    names: ["ctrl", "shift"],
    code: 84,
  });
  assert.deepEqual(driver.chord("up"), { names: [], code: 38 });
  for (const all of ["volumeup", "playpause", "meta+d"])
    assert.equal(driver.chord(all), undefined);
});
