// Drives real Mac apps through the same code voice requests use.
//   node scripts/start.js scripts/check-mac.js
const { app, clipboard, desktopCapturer, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { Desk } = require("../app/desk");
const { createHands } = require("../app/hands");
const driver = require("../app/native");
const { run } = require("../app/shell");

const out = path.join(__dirname, "..", "build", "check");
const script = (text) =>
  execFileSync("osascript", ["-e", text], { encoding: "utf8" }).trim();
const picture = async () => {
  const [source] = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 960, height: 600 },
  });
  return source.thumbnail;
};
let failed = 0;
async function check(name, run) {
  try {
    console.log("ok    " + name, (await run()) ?? "");
  } catch (e) {
    failed++;
    console.log("FAIL  " + name + ": " + e.message);
    fs.writeFileSync(
      path.join(out, name.replace(/\W+/g, "-") + ".png"),
      (await picture()).toPNG(),
    );
  }
}
const must = (ok, message) => {
  if (!ok) throw Error(message);
};
app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  const desk = new Desk();
  const alive = () => {};
  const hands = createHands({
    driver,
    screen,
    primary: () => screen.getPrimaryDisplay(),
    clipboard,
    media: async () =>
      createHash("md5")
        .update((await picture()).toBitmap())
        .digest("hex"),
    openExternal: (url) => execFileSync("open", [url]),
    park() {},
    label() {},
    ours: () => false,
  });
  const find = async (name) =>
    (await desk.list()).windows.find((w) => w.app === name && !w.min);
  const front = async () => (await desk.list()).windows.find((w) => w.front);
  const area = screen.getPrimaryDisplay().workArea;

  await check("permission to control the Mac", async () => {
    const state = await desk.list();
    must(state, "the helper did not answer");
    must(!state.error, state.error);
    return state.ms + " ms";
  });
  await check("installed apps", async () => {
    const list = await desk.apps();
    for (const name of ["Safari", "TextEdit", "Finder"])
      must(
        list.some(([n]) => n === name),
        name + " is missing",
      );
    return list.length + " apps";
  });
  await check("open Calculator", async () => {
    await hands.open("calculator", desk, alive);
    must((await front())?.app === "Calculator", "another app is in front");
  });
  await check("press its buttons by name", async () => {
    const press = async (names) => {
      const { items } = await desk.list();
      const b = items.find(
        (i) => i[0] === "button" && names.includes(i[1].toLowerCase()),
      );
      must(b, `no ${names[0]} among: ${items.map((i) => i[1]).slice(0, 40)}`);
      await hands.click({ x: b[2] + b[4] / 2, y: b[3] + b[5] / 2 }, "left", 1);
      await wait(250);
    };
    for (const key of [
      ["7", "seven"],
      ["add", "plus", "+"],
      ["5", "five"],
      ["equals", "=", "equal"],
    ])
      await press(key);
    await hands.press("primary+c");
    await wait(300);
    const sum = await clipboard.readText();
    must(/12/.test(sum), "7 + 5 gave " + sum);
    return "7 + 5 = " + sum;
  });
  await check("open TextEdit and type", async () => {
    // Scripting TextEdit would need a permission of its own. Files don't.
    const file = path.join(os.tmpdir(), "skydive-check.txt");
    fs.writeFileSync(file, "");
    execFileSync("open", ["-a", "TextEdit", file]);
    await wait(3000);
    await hands.open("textedit", desk, alive);
    await hands.type("Hello from Skydive, ünïcode too.", alive);
    await wait(500);
    await hands.press("primary+s");
    await wait(1500);
    const text = fs.readFileSync(file, "utf8");
    must(text === "Hello from Skydive, ünïcode too.", "it holds: " + text);
  });
  await check("bring Calculator back to the front", async () => {
    await hands.open("calculator", desk, alive, true);
    must((await front())?.app === "Calculator", "it stayed behind");
  });
  await check("put TextEdit on the left half", async () => {
    await hands.window(
      { what: "place", name: "textedit", spot: "left" },
      desk,
      alive,
    );
    const [l, t, r] = (await find("TextEdit")).box;
    must(Math.abs(l - area.x) < 4 && Math.abs(t - area.y) < 4, `at ${l},${t}`);
    must(Math.abs(r - area.x - area.width / 2) < 12, "right edge " + r);
  });
  await check("drag a window by its title bar", async () => {
    await hands.open("calculator", desk, alive, true);
    const [l, t, r] = (await find("Calculator")).box;
    const from = { x: Math.round((l + r) / 2), y: t + 10 };
    await hands.drag([from, { x: from.x + 160, y: from.y + 90 }], alive);
    await wait(400);
    const now = (await find("Calculator")).box;
    must(
      Math.abs(now[0] - l - 160) < 12 && Math.abs(now[1] - t - 90) < 12,
      `moved ${now[0] - l},${now[1] - t}`,
    );
    return `moved ${now[0] - l},${now[1] - t}`;
  });
  await check("full screen and back", async () => {
    await hands.window({ what: "fullscreen", name: "textedit" }, desk, alive);
    await wait(1200);
    const full = (await find("TextEdit"))?.box;
    const { width } = screen.getPrimaryDisplay().bounds;
    must(full && full[2] - full[0] >= width - 2, "size " + full);
    await hands.window({ what: "windowed" }, desk, alive);
    await wait(1200);
    const back = (await find("TextEdit"))?.box;
    must(back && back[2] - back[0] < width - 2, "still full screen");
  });
  await check("minimize everything but TextEdit", async () => {
    await hands.window({ what: "only", name: "textedit" }, desk, alive);
    await wait(900);
    must(!(await find("Calculator")), "Calculator is still there");
    must(await find("TextEdit"), "TextEdit went away too");
  });
  await check("minimized windows come back", async () => {
    await hands.open("calculator", desk, alive, true);
    must((await front())?.app === "Calculator", "it stayed minimized");
  });
  const names = ["Essay.txt", "Math.txt", "Game.txt", "Notes.txt"];
  await check("arrange desktop icons and put them back", async () => {
    for (const n of names)
      fs.writeFileSync(path.join(os.homedir(), "Desktop", n), n);
    await wait(2500);
    const before = await desk.icons();
    must(before?.icons.length >= 4, "icons: " + JSON.stringify(before));
    await hands.arrange(
      {
        groups: [
          { at: "left", names: names.slice(0, 2) },
          { at: "bottom right", names: names.slice(2) },
        ],
      },
      desk,
    );
    const now = Object.fromEntries(
      (await desk.icons()).icons.map(([n, x, y]) => [n, [x, y]]),
    );
    must(now["Essay.txt"][0] < 200, "Essay at " + now["Essay.txt"]);
    must(now["Game.txt"][0] > area.width / 2, "Game at " + now["Game.txt"]);
    fs.writeFileSync(path.join(out, "icons.png"), (await picture()).toPNG());
    await hands.arrange({ back: true }, desk);
    const gone = JSON.stringify((await desk.icons()).icons);
    must(gone === JSON.stringify(before.icons), "not where they were");
    return `${before.icons.length} icons, ${before.mode}`;
  });
  for (const n of names)
    fs.rmSync(path.join(os.homedir(), "Desktop", n), { force: true });
  await check("open a website in the browser", async () => {
    await hands.go("https://www.iana.org/help/example-domains", desk, alive);
    let state, w;
    for (let i = 0; i < 25; i++) {
      await wait(1000);
      state = await desk.list();
      w = state?.windows.find((i) => i.front);
      if (/example/i.test(w?.title)) break;
    }
    await wait(1500);
    state = await desk.list();
    must(
      /example/i.test(w?.title),
      "windows: " + JSON.stringify(state?.windows.slice(0, 5)),
    );
    const link = state.items.find(
      (i) => i[0] === "link" && i[1] === "Protocols",
    );
    must(
      link,
      "no Protocols link among: " +
        state.items.map((i) => i[0] + " " + i[1]).slice(0, 60),
    );
    await hands.click(
      { x: link[2] + link[4] / 2, y: link[3] + link[5] / 2 },
      "left",
      1,
    );
    for (let i = 0; i < 15 && !/protocol/i.test(w?.title); i++) {
      await wait(1000);
      w = (await desk.list())?.windows.find((i) => i.front);
    }
    must(/protocol/i.test(w?.title), "clicking it led to: " + w?.title);
    return w.app + ", " + state.items.length + " controls";
  });
  await check("close an app", async () => {
    const said = await hands.close({ text: "calculator" }, desk, alive);
    const state = await desk.list();
    must(
      !state?.windows.some((i) => /calculator/i.test(i.app)),
      "Calculator is still there",
    );
    return said;
  });
  await check("run a command", async () => {
    const said = await run("ps -A | wc -l", "how many programs are running");
    must(/\d/.test(said), said);
    return said.replace(/\s+/g, " ").slice(-12);
  });
  await check("volume keys", async () => {
    const volume = () =>
      Number(script("output volume of (get volume settings)"));
    const before = volume();
    if (!Number.isFinite(before)) return "skipped: this Mac has no speakers";
    script("set volume output volume 40");
    await desk.key("volumeup");
    await wait(400);
    must(volume() > 40, "volume " + volume());
  });
  desk.close();
  console.log(failed ? failed + " failed" : "All Mac checks passed");
  app.exit(failed ? 1 : 0);
});
