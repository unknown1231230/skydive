const assert = require("node:assert/strict");
const test = require("node:test");
const { quick, windowPlan } = require("../app/quick");
const { Pilot, repair, address: addresses } = require("../app/pilot");
const {
  matchWindow,
  address,
  playButton,
  createHands,
} = require("../app/hands");

test("ways of asking for Chrome all bring Chrome to the front", () => {
  for (const text of [
    "Put back Chrome",
    "Put my Chrome tab in front",
    "bring chrome to the front",
    "Go back to Chrome.",
    "switch to Chrome",
    "get chrome back up",
    "Hey Skydive, put Chrome back",
  ])
    assert.deepEqual(
      quick(text),
      { do: "open", text: "chrome", exact: true },
      text,
    );
});
test("window requests name the right window", () => {
  assert.deepEqual(
    windowPlan("Minimize everything but Chrome and maximize Chrome"),
    {
      what: "only",
      name: "chrome",
      then: "maximize",
    },
  );
  assert.deepEqual(windowPlan("Open Claude and full screen"), {
    what: "fullscreen",
    name: "claude",
  });
  assert.equal(windowPlan("Go fullscreen").what, "fullscreen");
  assert.equal(windowPlan("what should I do"), undefined);
});
test("songs play, vague requests go to the model", () => {
  assert.equal(quick("Play Imagine on Spotify").do, "play");
  assert.equal(quick("play my liked songs").liked, true);
  assert.equal(quick("play imagine").ifFront, true);
  for (const text of [
    "Play it",
    "play the first video",
    "play chess",
    "Do it",
    "play lofi on youtube",
  ])
    assert.equal(quick(text), undefined, text);
  assert.equal(quick("Pause the song").text, "pause");
  assert.equal(
    quick("Open YouTube in a new tab").text,
    "https://www.youtube.com/",
  );
});
test("misplaced fields are read as intended", () => {
  // Both came from real sessions.
  assert.deepEqual(repair({ app: "go", text: "spotify:search:Imagine" }), {
    do: "go",
    text: "spotify:search:Imagine",
  });
  assert.deepEqual(repair({ do: "wait", app: "chrome" }), {
    do: "open",
    text: "chrome",
  });
  assert.deepEqual(repair({ do: "wait" }), { do: "wait" });
  assert.deepEqual(repair({ do: "press", text: "nexttrack", app: "Spotify" }), {
    do: "press",
    text: "nexttrack",
  });
  assert.equal(
    repair({ do: "press", text: "f", app: "chrome" }).within,
    "chrome",
  );
});
test("the song people mean is the one that plays", () => {
  // The layout of a real Spotify search for "imagine".
  const row = (y, h, title, kind, by, button) => [
    ["item", title, 1474, y, 787, h, 0, 0],
    ["link", title, 1583, y + 11, 60, 22, 0, 0],
    ["item", kind + (by ? " • " + by : ""), 1583, y + 35, 135, 20, 0, 0],
    ...(by ? [["link", by, 1636, y + 35, 82, 20, 0, 0]] : []),
    ["button", button, h > 70 ? 2196 : 1486, y + 8, 49, 48, 0, 0],
  ];
  const items = [
    ...row(
      144,
      104,
      "Imagine - Remastered 2010",
      "Music video",
      "John Lennon",
      "Play",
    ),
    ...row(264, 64, "Imagine", "Album", "John Lennon", "Play Imagine"),
    ...row(328, 64, "Imagine Dragons", "Artist", "", "Play Imagine Dragons"),
    ...row(
      392,
      64,
      "Imagine",
      "Song",
      "John Lennon Experience",
      "Play Imagine",
    ),
    ...row(
      456,
      64,
      "Happy Together",
      "Song",
      "The Turtles",
      "Play Happy Together",
    ),
  ];
  const state = { windows: [{ app: "Spotify" }, { app: "chrome" }], items };
  const y = (song) => playButton(song, state)?.[3];
  assert.equal(y("Imagine"), 152);
  assert.equal(y("Imagine by John Lennon"), 152);
  assert.equal(y("Imagine by John Lennon Experience"), 400);
  assert.equal(y("Imagine Dragons"), 336);
  assert.equal(y("Happy Together"), 464);
  assert.equal(y("Yesterday"), undefined);
  // Without a matching top result, the real artist still beats a cover band.
  const rest = { ...state, items: items.slice(4 + 1) };
  assert.equal(playButton("Imagine by John Lennon", rest)?.[3], 272);
  const stand = {
    windows: state.windows,
    items: row(
      264,
      64,
      "Stand by Me",
      "Song",
      "Ben E. King",
      "Play Stand by Me",
    ),
  };
  assert.ok(playButton("Stand by me", stand));
  assert.ok(playButton("Stand by me by Ben E King", stand));
});
// What each system calls its window.
const chrome = process.platform === "darwin" ? "Google Chrome" : "chrome";
test("only web pages and Spotify destinations open", () => {
  assert.equal(address("mail.google.com"), "https://mail.google.com/");
  for (const bad of [
    "file:///c:/x",
    "shell:AppsFolder",
    "ms-settings:",
    "javascript:alert(1)",
    "https://a:b@c.com",
  ])
    assert.throws(() => address(bad), bad);
  assert.equal(
    matchWindow("google chrome", [{ app: "Spotify" }, { app: chrome }]).app,
    chrome,
  );
});

// A pretend desktop and ChatGPT connection for the whole engine.
function setup({ focusWorks = true, stolen = false } = {}) {
  const windows = [
    {
      h: "1",
      app: "Spotify",
      title: "Spotify",
      front: true,
      min: false,
      box: [0, 0, 800, 600],
    },
    {
      h: "2",
      app: chrome,
      title: "Page",
      front: false,
      min: false,
      box: [0, 0, 800, 600],
    },
  ];
  const desk = {
    list: async () => ({ windows: windows.map((w) => ({ ...w })), items: [] }),
    apps: async () => [["Google Chrome", "Chrome"]],
    focus: async (h) => {
      if (focusWorks && !stolen) for (const w of windows) w.front = w.h === h;
      return focusWorks;
    },
    show: async () => true,
    media: async () => ({ did: 0, sessions: [] }),
    close() {},
  };
  const sent = [];
  class Transport {
    async account() {
      return {};
    }
    async request(method, params) {
      sent.push([method, params]);
      if (method === "model/list")
        return {
          data: [
            {
              id: "gpt-6-luna",
              model: "gpt-6-luna",
              displayName: "Luna",
              inputModalities: ["text", "image"],
              supportedReasoningEfforts: [],
            },
          ],
        };
      if (method === "thread/start") return { thread: { id: "t" } };
      if (method === "turn/start") return { turn: { id: "u" } };
      return {};
    }
    send(message) {
      sent.push(["reply", message]);
    }
    close() {}
  }
  const said = [];
  const hands = createHands({
    driver: { press() {}, active: () => 1 },
    screen: {
      dipToScreenRect: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    },
    primary: () => ({ bounds: {} }),
    media: async () => true,
    park() {},
    ours: () => false,
  });
  const jpeg =
    "data:image/jpeg;base64," +
    Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 2, 88, 3, 32, 3, 1, 34, 0, 2, 17, 1, 3,
      17, 1, 0xff, 0xd9,
    ]).toString("base64");
  const pilot = new Pilot(
    "",
    {
      hands,
      frame: async () => jpeg,
      status() {},
      done: (text) => said.push(text),
      error: (text) => said.push("ERROR " + text),
      cancel() {},
    },
    { Transport, desk },
  );
  const call = (args) =>
    pilot.receive({
      id: 9,
      method: "item/tool/call",
      params: { threadId: "t", turnId: "u", tool: "desktop", arguments: args },
    });
  return { pilot, said, sent, windows, call };
}
test("putting Chrome back really does it, without the model", async () => {
  const { pilot, said, sent, windows } = setup();
  await pilot.ask("Put back Chrome");
  assert.deepEqual(said, [
    process.platform === "darwin"
      ? "Google Chrome is in front"
      : "Chrome is in front",
  ]);
  assert.equal(windows[1].front, true);
  assert.ok(!sent.some(([m]) => m === "turn/start"));
});
test("waiting can't be reported as success, and alt+tab is refused", async () => {
  const { pilot, said, sent, call } = setup();
  await pilot.ask("could you sort of get me over to that browser thing");
  await call({ steps: [{ do: "wait" }], finished: "Chrome is back in front" });
  assert.deepEqual(said, []);
  let text = sent.at(-1)[1].result.contentItems[0].text;
  assert.match(text, /only waited/);
  await call({
    steps: [{ do: "press", text: "alt+tab" }],
    finished: "Chrome is in front",
  });
  assert.deepEqual(said, []);
  text = sent.at(-1)[1].result.contentItems[0].text;
  assert.match(text, /Use open with the app's name/);
  await call({
    steps: [{ do: "open", text: "Chrome" }],
    finished: "Chrome is in front",
  });
  assert.deepEqual(said, ["Chrome is in front"]);
  pilot.close();
});
test("a failed switch is never called a success", async () => {
  const { pilot, said, call } = setup({ focusWorks: false });
  await pilot.ask("could you sort of get me over to that browser thing");
  await call({
    steps: [{ do: "open", text: "Chrome" }],
    finished: "Chrome is in front",
  });
  assert.deepEqual(said, []);
  pilot.close();
});
test("another window jumping in front is reported, not hidden", async () => {
  const { pilot, said, sent, call } = setup({ stolen: true });
  await pilot.ask("could you sort of get me over to that browser thing");
  await call({
    steps: [{ do: "open", text: "Chrome" }],
    finished: "Chrome is in front",
  });
  assert.deepEqual(said, []);
  assert.match(
    sent.at(-1)[1].result.contentItems[0].text,
    /did not stay in front. Spotify is in front/,
  );
  pilot.close();
});

const work = { x: 0, y: 0, width: 3440, height: 1400 };
function mover(windows, { fixed } = {}) {
  const events = [];
  const desk = {
    list: async () => ({ windows, items: [] }),
    place: async (h, x, y, w, c) => {
      const t = windows.find((v) => v.h === h);
      const [l, u, r, b] = t.box;
      const size = w && !fixed ? [w, c] : [r - l, b - u];
      return (t.box = [x, y, x + size[0], y + size[1]]);
    },
  };
  const at = { x: 0, y: 0 };
  const hands = createHands({
    driver: {
      move: (p) => Object.assign(at, p),
      button: (p, down) => events.push([down ? "down" : "up", p.x, p.y]),
      dragTo: (p) => (Object.assign(at, p), events.push(["to", p.x, p.y])),
    },
    screen: {
      dipToScreenRect: (_, r) => r,
      dipToScreenPoint: (p) => p,
      screenToDipPoint: (p) => p,
      getCursorScreenPoint: () => ({ ...at }),
    },
    primary: () => ({
      bounds: { x: 0, y: 0, width: 3440, height: 1440 },
      workArea: work,
    }),
    media: async () => true,
    park: () => false,
    label() {},
    ours: () => false,
  });
  const go = (text) => hands.window(windowPlan(text), desk, () => {});
  return { go, hands, events, windows };
}
const spotify = () => [
  {
    h: "m",
    app: "Spotify",
    title: "Here Comes The Sun",
    front: true,
    min: false,
    box: [0, 927, 344, 1277],
  },
  {
    h: "c",
    app: "chrome",
    title: "Psych test - YouTube",
    front: false,
    min: false,
    box: [0, 0, 3440, 1400],
  },
  {
    h: "s",
    app: "Spotify",
    title: "The Beatles",
    front: false,
    min: false,
    box: [1117, 16, 2717, 1400],
  },
];
test("the mini player moves, not the main Spotify window", async () => {
  const { go, windows } = mover(spotify());
  assert.equal(
    await go("Put the Spotify mini player in the top left"),
    "Moved Spotify mini player to the top left",
  );
  assert.deepEqual(windows[0].box, [0, 0, 344, 350]);
  await go("Move the mini player to the bottom right");
  assert.deepEqual(windows[0].box, [3096, 1050, 3440, 1400]);
  assert.deepEqual(windows[2].box, [1117, 16, 2717, 1400]);
  assert.equal(matchWindow("spotify", windows).h, "s");
});
test("sides, thirds and two windows at once", async () => {
  const { go, windows } = mover(spotify());
  await go("put chrome on the left and spotify on the right");
  assert.deepEqual(windows[1].box, [0, 0, 1720, 1400]);
  assert.deepEqual(windows[2].box, [1720, 0, 3440, 1400]);
  await go("put the youtube window in the right third");
  assert.deepEqual(windows[1].box, [2293, 0, 3440, 1400]);
  await assert.rejects(go("move the knight to the right"), /isn't open/);
});
test("a window that can't be resized still reaches its side", async () => {
  const { go, windows } = mover(spotify(), { fixed: true });
  await go("move spotify to the right");
  assert.equal(windows[2].box[2], 3440);
});
test("on top means in front, and the apple isn't a window", () => {
  assert.equal(quick("put chrome on top").do, "open");
  assert.equal(quick("put an apple in my hand"), undefined);
});
test("dragging holds the button the whole way and always lets go", async () => {
  const { hands, events } = mover(spotify());
  await hands.drag([{ x: 100, y: 100 }, { x: 900, y: 500 }], () => {});
  assert.deepEqual(events[0], ["down", 100, 100]);
  assert.deepEqual(events.at(-1), ["up", 900, 500]);
  assert.ok(events.length > 14);
  await assert.rejects(
    hands.drag([{ x: 5, y: 5 }, { x: 6, y: 5 }], () => {}),
    /same/,
  );
});

test("Mac app names resolve to what macOS calls them", () => {
  const open = [
    { app: "Google Chrome", title: "x" },
    { app: "Finder", title: "Downloads" },
  ];
  assert.equal(
    matchWindow("chrome", open, false, "darwin").app,
    "Google Chrome",
  );
  assert.equal(matchWindow("files", open, false, "darwin").app, "Finder");
  assert.equal(matchWindow("chrome", open, false, "win32"), undefined);
});

test("a new tab and a site is one instant step, and never replaces the page", () => {
  for (const text of [
    "Open a new tab in Chrome and open Gmail",
    "open a new tab and go to gmail",
    "open new tab in chrome and then gmail",
  ])
    assert.equal(quick(text)?.text, "https://mail.google.com/", text);
  assert.equal(quick("open a new tab and fix my essay"), undefined);
  const typed = [
    { do: "press", text: "ctrl+l" },
    { do: "type", text: "https://mail.google.com", enter: true },
  ];
  assert.deepEqual(addresses(typed, "open gmail"), [
    { do: "go", text: "https://mail.google.com" },
  ]);
  assert.deepEqual(addresses(typed, "open gmail in this tab"), typed);
  assert.deepEqual(
    addresses(
      [
        typed[0],
        { do: "type", text: "a.com" },
        { do: "press", text: "alt+enter" },
      ],
      "x",
    ),
    [{ do: "go", text: "https://a.com" }],
  );
  const words = [
    { do: "press", text: "ctrl+l" },
    { do: "type", text: "cats", enter: true },
  ];
  assert.deepEqual(addresses(words, "x"), words);
});
test("tidying the desktop goes to the model, not to an app search", () => {
  for (const text of [
    "Can you clean up my desktop",
    "Make my desktop look good",
    "rearrange everything on my desktop to be cleaner",
  ])
    assert.equal(quick(text), undefined, text);
  assert.equal(quick("show my desktop").what, "all");
});
