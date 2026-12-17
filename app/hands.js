// Moves the mouse, types and opens things for the Windows engine.
const { setTimeout: wait } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { plan, along, findIcon } = require("./icons");

const squash = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const alias = {
  vscode: "visualstudiocode",
  googlechrome: "chrome",
  browser: "chrome",
  files: "fileexplorer",
  explorer: "fileexplorer",
  // How speech recognition tends to hear "Claude".
  claud: "claude",
  clawd: "claude",
  clode: "claude",
  clot: "claude",
  cloud: "claude",
  clawed: "claude",
  claw: "claude",
  clod: "claude",
  cloth: "claude",
  clyde: "claude",
};
const mac = process.platform === "darwin";
// What the system calls these programs.
const programs = {
  win32: { fileexplorer: "explorer", visualstudiocode: "code" },
  darwin: {
    chrome: "googlechrome",
    fileexplorer: "finder",
    visualstudiocode: "code",
    settings: "systemsettings",
  },
};
// Windows itself needs these.
const needed =
  /^(?:explorer|applicationframehost|csrss|winlogon|wininit|services|lsass|svchost|dwm|system|registry|smss|fontdrvhost|sihost|searchhost|startmenuexperiencehost)$/i;
const extras =
  /uninstall|readme|website|reset|help|documentation|release notes/i;
function matchApp(name, apps, exact) {
  const want = squash(name);
  return (
    (alias[want] && pickApp(want, alias[want], apps, exact)) ||
    pickApp(want, want, apps, exact)
  );
}
function pickApp(want, meant, apps, exact) {
  const key = (mac && programs.darwin[meant]) || meant;
  if (key.length < 2) return;
  const rows = apps
    .filter(([n]) => !extras.test(n))
    .map(([n, id]) => [squash(n), id, n]);
  const shortest = (list) =>
    list.sort((a, b) => a[0].length - b[0].length)[0] || undefined;
  return (
    rows.find(([n]) => n === key || n === want) ||
    (key === "chrome" && rows.find(([n]) => n === "googlechrome")) ||
    (!exact &&
      key.length > 3 &&
      shortest(rows.filter(([n]) => n.startsWith(key)))) ||
    (!exact &&
      key.length > 4 &&
      shortest(rows.filter(([n]) => n.includes(key)))) ||
    undefined
  );
}
const small =
  /\b(?:mini ?player|mini|pop ?(?:up|out)|picture in picture|pip)\b/i;
const area = ({ box: [l, t, r, b] = [0, 0, 0, 0] }) => (r - l) * (b - t);
// An app can have a small floating window, like Spotify's mini player. Its
// plain name means the main one. loose also looks for the name in titles.
function matchWindow(name, all, loose, platform = process.platform) {
  const windows = all.filter((w) => !w.menu);
  const tiny = small.test(name);
  const base = name
    .replace(small, " ")
    .replace(/\bplayer\b/i, " ")
    .trim();
  const key = alias[squash(base)] || squash(base);
  const program = programs[platform]?.[key] || key;
  let own = windows.filter((w) => squash(w.app) === program);
  if (!own.length && loose && key.length > 2)
    own = windows.filter((w) => {
      const all = squash(w.app + w.title);
      return list(base).every((word) => all.includes(word));
    });
  if (tiny) {
    const floating = (own.length || base ? own : windows).filter((w) => !w.min);
    const biggest = Math.max(...windows.filter((w) => !w.min).map(area));
    return floating
      .filter((w) => area(w) < biggest * 0.35)
      .sort((x, y) => area(x) - area(y))[0];
  }
  const biggest = Math.max(...own.map((w) => (w.min ? 0 : area(w))));
  return own.find((w) => w.min || area(w) >= biggest * 0.3);
}
// Only web pages and Spotify destinations. Never file:, shell: or app links.
function address(text) {
  let value = text.trim();
  if (/^spotify:search:./i.test(value)) {
    let words = value.slice(15);
    try {
      words = decodeURIComponent(words);
    } catch {}
    return "spotify:search:" + encodeURIComponent(words);
  }
  if (/^spotify:[a-z]+(?::[\w-]+)*$/i.test(value)) return value;
  if (
    !/^[a-z][a-z0-9+.-]*:/i.test(value) &&
    /^[\w-]+(?:\.[\w-]+)+(?:\/|$)/.test(value)
  )
    value = "https://" + value;
  const url = URL.canParse(value) && new URL(value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw Error("go accepts https addresses and spotify: destinations.");
  return url.href;
}
const title = (app) => app.charAt(0).toUpperCase() + app.slice(1);
const list = (text) =>
  text
    .toLowerCase()
    .replace(/\bby\b|\bthe\b|\(.*?\)/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const alike = (asked, shown) => {
  const name = squash(shown);
  return list(asked).every((word) => name.includes(word));
};
// Every Spotify result that can be played, in Spotify's own order. The button of
// the top result is just called "Play", so read the row around each button.
function results(state) {
  const items = (state?.items || []).filter(
    (i) => state.windows[i[6]]?.app === "Spotify",
  );
  const inside = (a, b) =>
    a[2] >= b[2] - 1 &&
    a[3] >= b[3] - 1 &&
    a[2] + a[4] <= b[2] + b[4] + 1 &&
    a[3] + a[5] <= b[3] + b[5] + 1;
  return items
    .filter((i) => i[0] === "button" && /^(?:play|pause)(?: |$)/i.test(i[1]))
    .map((button) => {
      const row = items
        .filter(
          (i) =>
            i[0] === "item" && i[4] >= 300 && i[5] <= 170 && inside(button, i),
        )
        .sort((a, b) => a[4] * a[5] - b[4] * b[5])[0];
      const name = button[1].replace(/^(?:play|pause) ?/i, "");
      const names = row
        ? items.filter((i) => inside(i, row)).map((i) => i[1])
        : [name];
      return {
        button,
        top: !name && !!row,
        // Where a right-click means the song: its name, or else its row.
        spot:
          row &&
          (items.find(
            (i) =>
              i !== row &&
              i[0] !== "button" &&
              i[1] === row[1] &&
              inside(i, row),
          ) ||
            row),
        title: row ? row[1] : name.replace(/ by .*/i, ""),
        names,
        text: [name, ...names].join(" "),
      };
    })
    .filter((r) => r.title);
}
function playButton(song, state) {
  // "Stand by Me by Ben E. King" splits at the last "by", and "Stand by Me"
  // might not be split at all.
  const cut = song.toLowerCase().lastIndexOf(" by ");
  const rows = results(state);
  return [
    ...fits(rows, song, ""),
    ...(cut > 0 ? fits(rows, song.slice(0, cut), song.slice(cut + 4)) : []),
  ].sort((a, b) => a.score - b.score)[0]?.button;
}
function fits(rows, name, artist) {
  const want = squash(name);
  return rows.flatMap((r) => {
    // "Imagine - Remastered 2010" and "Hello (Live)" are still those songs.
    const title =
      squash(r.title.replace(/ - .*| ?\(.*/g, "")) || squash(r.title);
    const close =
      title === want
        ? 0
        : title.startsWith(want)
          ? 2
          : alike(name, r.title)
            ? 4
            : null;
    if (close === null || !alike(artist, r.text)) return [];
    const kind = /\bartist\b/i.test(r.text)
      ? 3
      : /\b(?:album|playlist|podcast|episode)\b(?! more)(?= •)/i.test(r.text)
        ? 2
        : 0;
    // "John Lennon" is not "John Lennon Experience".
    const other =
      artist && !r.names.some((n) => squash(n) === squash(artist)) ? 4 : 0;
    return [{ ...r, score: close + kind + other - (r.top ? 3 : 0) }];
  });
}
// "my rain playlist" is "soft rain for sleeping Playlist • Me".
function playlists(state) {
  const apps = state?.windows || [];
  const items = (state?.items || []).filter((i) =>
    /^spotify$/i.test(apps[i[6]]?.app || ""),
  );
  return items.flatMap((row) => {
    const m = /^(.+?)(?: Pinned)? Playlist •/.exec(row[1]);
    if (!m || row[0] !== "button") return [];
    const button = items.find(
      (i) =>
        i[0] === "button" &&
        (i[1] === "Play " + m[1] || i[1] === "Pause " + m[1]) &&
        Math.abs(i[3] + i[5] / 2 - row[3] - row[5] / 2) < row[5],
    );
    return button ? [{ title: m[1], button, row }] : [];
  });
}
function libraryRow(name, state) {
  const words = (s) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, "")
      .split(/\s+/)
      .filter((w) => w && !/^(?:my|the|a|playlist|music|songs?)$/.test(w));
  const want = words(name);
  const rows = playlists(state);
  return (
    rows.find((r) => squash(r.title) === squash(name)) ||
    (want.length
      ? rows
          .filter((r) => want.every((w) => words(r.title).includes(w)))
          .sort((a, b) => a.title.length - b.title.length)[0]
      : undefined)
  );
}
// Shortcuts as people and models write them: "Ctrl-Plus", "control + return",
// "ctrl+a, delete". Returns the presses in order.
const keyNames = {
  plus: "=",
  add: "=",
  equals: "=",
  equal: "=",
  minus: "-",
  dash: "-",
  hyphen: "-",
  subtract: "-",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  backslash: "\\",
  semicolon: ";",
  quote: "'",
  apostrophe: "'",
  backtick: "`",
  return: "enter",
  esc: "escape",
  del: "delete",
  bksp: "backspace",
  spacebar: "space",
  control: "ctrl",
  option: "alt",
  opt: "alt",
  pgup: "pageup",
  pgdn: "pagedown",
  pgdown: "pagedown",
  leftarrow: "left",
  rightarrow: "right",
  uparrow: "up",
  downarrow: "down",
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
  arrowdown: "down",
};
const shifted = {
  "?": "shift+/",
  ":": "shift+;",
  "<": "shift+,",
  ">": "shift+.",
  _: "shift+-",
  "{": "shift+[",
  "}": "shift+]",
  '"': "shift+'",
  "|": "shift+\\",
  "~": "shift+`",
};
const modifier =
  /^(?:ctrl|control|shift|alt|option|opt|cmd|command|win|windows|meta|super|primary)$/;
// "up left up left", as people write moves in a game.
const single =
  /^(?:up|down|left|right|enter|space|tab|escape|backspace|delete|[a-z0-9])$/;
function presses(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/\b(up|down|left|right) arrow\b/g, "$1")
    .split(/\s*(?:, (?=\S)|,(?=[a-z]{2})|\bthen\b)\s*/)
    .flatMap((part) => {
      const words = part.trim().split(/\s+/);
      return words.length > 1 && words.every((w) => single.test(w))
        ? words
        : [part];
    })
    .filter(Boolean)
    .map((chord) => {
      let s = chord
        .replace(/\b(page|arrow) (up|down|left|right)\b/g, "$1$2")
        .replace(/\b(left|right|up|down) arrow\b/g, "$1")
        .replace(/\s*\+\s*/g, "+");
      // ctrl++ zooms in, and = is the same key.
      s = s.replace(/\+\+$/, "+=").replace(/^\+$/, "=");
      const parts = s.split("+").flatMap((part) => {
        const bits = part.split(/[\s-]+/);
        return bits.length > 1 && modifier.test(bits[0])
          ? bits.map((b) => b || "-")
          : [part];
      });
      return parts
        .map((p) => keyNames[p] || (parts.length < 4 && shifted[p]) || p)
        .join("+");
    });
}
function launch(file, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: "ignore" });
    child.once("error", () => reject(Error("That could not be opened.")));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

const opens =
  /\.(?:pdf|docx?|odt|rtf|txt|md|csv|xlsx?|ods|pptx?|odp|png|jpe?g|gif|webp|bmp|heic|svg|mp3|wav|flac|m4a|mp4|mov|mkv|avi|webm|zip|epub)$/i;
// The full path of something that is safe to open.
function safeFile(text, mine = new Set(), home = os.homedir()) {
  const name = text.trim().replace(/^["']|["']$/g, "");
  const full =
    // Something it made itself can be called by its name alone.
    [...mine].find((f) => path.basename(f) === name) ||
    path.resolve(home, name.replace(/^~(?=[\\/]|$)/, home));
  if (/^[\\/]{2}/.test(full))
    throw Error("Only files on this computer can be opened.");
  let info;
  try {
    info = fs.statSync(full);
  } catch {
    throw Error(
      `there is no file ${JSON.stringify(name)}. Find its full path with run first.`,
    );
  }
  if (!info.isDirectory() && !opens.test(full) && !mine.has(full))
    throw Error(
      "that kind of file could run something, so it was not opened. Documents, pictures, music, video and folders are fine.",
    );
  return full;
}
const makes = /\.(?:html?|txt|md|csv|svg|json)$/i;
// Where something new goes: our own folder, never over something else.
function freshFile(name, folder, mine = new Set()) {
  const clean = path
    .basename(name.replace(/\\/g, "/"))
    .replace(/[^\p{L}\p{N} ._()-]+/gu, "")
    .replace(/^[. ]+/, "")
    .slice(-80);
  if (!makes.test(clean) || clean.length < 4)
    throw Error("make can write html, txt, md, csv, svg and json files.");
  const { name: stem, ext } = path.parse(clean);
  for (let i = 1; ; i++) {
    const full = path.join(folder, i > 1 ? `${stem} ${i}${ext}` : clean);
    // A better version of what it made itself may replace it.
    if (mine.has(full) || !fs.existsSync(full)) return full;
  }
}
const isFile = (text) =>
  /^\s*["']?(?:[a-z]:[\\/]|~[\\/]|\/(?:Users|home)\/)/i.test(text) ||
  (opens.test(text.trim()) && /[\\/]/.test(text));

function createHands({
  driver,
  screen,
  primary,
  clipboard,
  media,
  openExternal,
  openPath,
  documents,
  record,
  stopRecording,
  ownEscape,
  park,
  label,
  board,
  ours,
  own,
}) {
  // Icon layouts from before each change, so they can be put back.
  const layouts = [];
  // Files it made while the app is open.
  const made = new Set();
  // A Mac measures the mouse, windows and screen in the same units.
  const real = (rect) => (mac ? rect : screen.dipToScreenRect(null, rect));
  const dip = (p) => (mac ? p : screen.screenToDipPoint(p));
  const cursor = () => {
    const p = screen.getCursorScreenPoint();
    return mac ? p : screen.dipToScreenPoint(p);
  };
  const bounds = () => real(primary().bounds);
  async function move(p) {
    if (own) {
      driver.move(p);
      return wait(25);
    }
    for (let i = 0; i < 5; i++) {
      driver.move(p);
      await wait(i ? 40 : 25);
      const c = cursor();
      if (Math.hypot(c.x - p.x, c.y - p.y) <= 3) return;
    }
    throw Object.assign(Error("Stopped because you were moving the mouse."), {
      takeover: true,
    });
  }
  const settle = (min, max, idle) => media("settle", { min, max, idle });
  const front = (state) => state?.windows.find((w) => w.front);
  // Chrome gives up one pixel when it is full screen behind another window.
  const full = (w) => {
    const b = bounds();
    return (
      w.box[3] - w.box[1] >= b.height - 2 && w.box[2] - w.box[0] >= b.width - 2
    );
  };
  const screenArea = () => {
    const { workArea } = primary();
    return real(workArea ?? primary().bounds);
  };
  // Move a window to a named part of the screen. Corners keep the size of a
  // small window. Sides and thirds resize it to fit.
  async function put(w, spot, desk) {
    const s = screenArea();
    const size = { w: w.box[2] - w.box[0], h: w.box[3] - w.box[1] };
    const zoomed = w.min || size.w > s.width * 0.97;
    const [, third, side] = /^(left|middle|right) third$/.test(spot)
      ? [0, spot.split(" ")[0]]
      : [0, null, spot];
    let box;
    if (third) {
      const n = ["left", "middle", "right"].indexOf(third);
      const x = Math.round((s.width * n) / 3);
      box = [x, 0, Math.round((s.width * (n + 1)) / 3) - x, s.height];
    } else if (
      /^(?:bigger|smaller|wider|narrower|taller|shorter)$/.test(side)
    ) {
      const k = /bigger|wider|taller/.test(side) ? 1.25 : 0.8;
      const nw = /taller|shorter/.test(side) ? size.w : size.w * k,
        nh = /wider|narrower/.test(side) ? size.h : size.h * k;
      const fw = Math.round(Math.min(s.width, Math.max(240, nw))),
        fh = Math.round(Math.min(s.height, Math.max(160, nh)));
      const keep = (v, max) => Math.round(Math.max(0, Math.min(max, v)));
      box = [
        keep(w.box[0] - s.x + (size.w - fw) / 2, s.width - fw),
        keep(w.box[1] - s.y + (size.h - fh) / 2, s.height - fh),
        fw,
        fh,
      ];
    } else {
      const across = /left/.test(side) ? 0 : /right/.test(side) ? 1 : null;
      const down = /top/.test(side) ? 0 : /bottom/.test(side) ? 1 : null;
      const corner = across !== null && down !== null;
      const middle = across === null && down === null;
      const fits =
        !zoomed && size.w <= s.width * 0.55 && size.h <= s.height * 0.75;
      const little = size.w < s.width * 0.3 && size.h < s.height * 0.6;
      const keepSize = corner || middle ? fits : !zoomed && little;
      const nw = keepSize
        ? size.w
        : middle
          ? Math.round(s.width * 0.6)
          : across === null
            ? s.width
            : Math.round(s.width / 2);
      const nh = keepSize
        ? size.h
        : middle
          ? Math.round(s.height * 0.8)
          : down === null
            ? s.height
            : Math.round(s.height / 2);
      box = [
        Math.round((across ?? 0.5) * (s.width - nw)),
        Math.round((down ?? 0.5) * (s.height - nh)),
        keepSize ? 0 : nw,
        keepSize ? 0 : nh,
      ];
    }
    const [x, y] = [s.x + box[0], s.y + box[1]];
    const now = await desk.place(w.h, x, y, box[2], box[3]);
    if (!now) throw Error(`${title(w.app)} could not be moved.`);
    // Some windows refuse a size. Line them up with the edge they were sent to.
    const wide = now[2] - now[0],
      tall = now[3] - now[1];
    const off =
      (/right/.test(spot) ? s.x + s.width - now[2] : now[0] - x) ||
      (/bottom/.test(spot) ? s.y + s.height - now[3] : now[1] - y);
    let end = now;
    if (Math.abs(off) > 4 && !third)
      end =
        (await desk.place(
          w.h,
          /right/.test(spot) ? s.x + s.width - wide : x,
          /bottom/.test(spot) ? s.y + s.height - tall : y,
        )) || now;
    const moved = end.some((v, i) => Math.abs(v - w.box[i]) > 4);
    const there = Math.abs(end[0] - x) < 12 || Math.abs(end[1] - y) < 12;
    if (!moved && !there) throw Error(`${title(w.app)} would not move there.`);
    const what = small.test(w.said || "") ? " mini player" : "";
    return /er$/.test(spot)
      ? `Made ${title(w.app)} ${spot}`
      : `Moved ${title(w.app)}${what} to the ${spot}`;
  }
  async function bringForward(desk, name, alive, ms) {
    const until = performance.now() + ms;
    for (;;) {
      const state = await desk.list();
      alive();
      const w = state && matchWindow(name, state.windows);
      if (w && (w.front || (await desk.focus(w.h)))) return true;
      if (performance.now() > until) return false;
      await wait(150);
    }
  }
  const needFocus = () => {
    // Our own window may be in front while the keys belong to another one.
    if (own?.behind()) return;
    if (ours())
      throw Error(
        "No app has keyboard focus. Click a text box or a window first.",
      );
  };
  // Press, travel in small steps like a hand would, and always let go.
  async function pull([from, to], alive) {
    await move(from);
    alive();
    const far = Math.hypot(to.x - from.x, to.y - from.y);
    if (far < 3) throw Error("The start and end of the drag are the same.");
    const hops = Math.max(14, Math.min(40, Math.round(far / 40)));
    const at = (k) => ({
      x: Math.round(from.x + (to.x - from.x) * k),
      y: Math.round(from.y + (to.y - from.y) * k),
    });
    let here = from;
    driver.button(from, true);
    try {
      await wait(90);
      // Files and links are only picked up after a first small move.
      const nudge = Math.min(0.5, 10 / far);
      for (const k of [0.5, 1]) {
        driver.dragTo((here = at(nudge * k)));
        await wait(40);
      }
      await wait(110);
      for (let i = 1; i <= hops; i++) {
        const t = i / hops;
        driver.dragTo((here = at(nudge + (1 - nudge) * (t * t * (3 - 2 * t)))));
        await wait(15);
      }
      // Drop targets notice what is above them only while it moves.
      for (const off of [2, 0, 1, 0]) {
        await wait(50);
        driver.dragTo((here = { x: to.x + off, y: to.y }));
      }
      await wait(120);
    } finally {
      driver.button(here, false);
    }
  }

  // A stroke through many points, for drawing and signatures.
  async function draw(path, alive) {
    const from = path[0];
    if (own) driver.move(from);
    else await move(from);
    await wait(25);
    let here = from;
    driver.button(from, true);
    try {
      await wait(20);
      for (const next of path.slice(1)) {
        const far = Math.hypot(next.x - here.x, next.y - here.y);
        const start = here;
        const hops = Math.max(1, Math.ceil(far / 24));
        for (let i = 1; i <= hops; i++) {
          alive();
          here = {
            x: Math.round(start.x + ((next.x - start.x) * i) / hops),
            y: Math.round(start.y + ((next.y - start.y) * i) / hops),
          };
          driver.dragTo(here);
          own?.show(here, "drag");
          await wait(6);
        }
      }
      await wait(20);
    } finally {
      driver.button(here, false);
    }
  }
  // For ctrl+s and the like in a window the person isn't using: switch to it
  // for a blink and give their window back.
  async function borrowFront(act) {
    // Never between the person's own keystrokes.
    for (let i = 0; i < 80 && own.busy(); i++) await wait(50);
    if (own.busy())
      throw Error(
        "The person is typing in another window, and this one only takes the real keyboard. Try another way.",
      );
    const theirs = own.win.front();
    const ours = own.target();
    if (!own.win.raise(ours))
      throw Error("That window would not come to the front for the keys.");
    await wait(40);
    try {
      await act();
      await wait(40);
    } finally {
      own.used();
      // A window that opened because of it stays.
      if (theirs && own.win.front() === ours) own.win.raise(theirs);
    }
  }
  // One key or combination, where it belongs.
  async function chordTo(chord) {
    const keys = own?.behind() && driver.chord(chord);
    const really = () => {
      // Not the person's way of saying stop.
      if (ownEscape && /\besc/i.test(chord)) ownEscape.at = Date.now();
      own?.used();
      driver.press(chord);
    };
    if (!keys) really();
    else if (!own.hears()) await borrowFront(really);
    else if (keys.names.length) await own.chord(keys.names, keys.code);
    else await own.plain(keys.code);
  }
  // Typing with the real keyboard, into the window in front.
  async function typeFront(text, alive) {
    own?.used();
    // Paste long text, but never at the cost of a copied picture or file.
    if (text.length > 60) {
      const held = await clipboard.read();
      const kinds = held.flatMap((item) => item.types);
      if (kinds.every((kind) => kind.startsWith("text/"))) {
        const old = kinds.length ? await clipboard.readText() : "";
        await clipboard.writeText(text);
        alive();
        driver.press("primary+v");
        await wait(250);
        await clipboard.writeText(old);
        own?.used();
        return;
      }
    }
    for (const c of text.replace(/\r\n?/g, "\n")) {
      alive();
      if (c === "\n") driver.press("enter");
      else driver.type(c);
      await wait(12);
    }
    own?.used();
  }
  return {
    own,
    bounds,
    board,
    wait,
    settle,
    mark: () => media("baseline"),
    point(p, text) {
      const b = bounds();
      label({
        action: "label",
        text: text.slice(0, 80),
        x: ((p.x - b.x) * 1000) / b.width,
        y: ((p.y - b.y) * 1000) / b.height,
      });
    },
    // modifiers: keys to hold, like shift to select everything in between.
    async click(p, button, count, modifiers = []) {
      if (park(dip(p))) await wait(40);
      if (own && (!modifiers.length || own.canHold(p, modifiers)))
        return own.click(p, button, count, modifiers);
      const back = cursor();
      if (own) {
        own.follow(own.at(p).root);
        own.show(p, "click");
        await own.free();
        driver.move(p);
        await wait(25);
      } else await move(p);
      const act = async () => {
        driver.click(p, button, count);
        await wait(25);
      };
      try {
        await (modifiers.length ? driver.hold(modifiers, act) : act());
      } finally {
        // The mouse belongs to the person. Put it back where it was.
        if (own) {
          driver.move(back);
          own.used();
        }
      }
    },
    // path: every point to pass through, so it can also draw. drawn: it is a
    // line to draw, not a thing to carry.
    async drag(path, alive, modifiers = [], drawn = path.length > 2) {
      if (park(dip(path[0]))) await wait(40);
      const go = () => (drawn ? draw(path, alive) : pull(path, alive));
      if (own && drawn && !modifiers.length && own.canDraw(path[0]))
        return own.draw(path, alive);

      const held = () => (modifiers.length ? driver.hold(modifiers, go) : go());
      if (!own) return held();
      own.follow(own.at(path[0]).root);
      await own.free();
      const back = cursor();
      own.show(path[0], "drag");
      try {
        await held();
      } finally {
        driver.move(back);
        own.used();
      }
    },
    async scroll(p, dy, sideways) {
      if (own) return own.scroll(p, dy, sideways);
      if (p) await move(p);
      driver.scroll(dy);
    },
    // gap: time between keys. Games need a moment to finish each move.
    async press(text, { times = 1, gap = 45, alive = () => {} } = {}) {
      needFocus();
      const chords = presses(text);
      const all = Array.from({ length: Math.min(200, times) }, () => chords)
        .flat()
        .slice(0, 400);
      for (const [i, chord] of all.entries()) {
        if (i) await wait(gap);
        alive();
        try {
          await chordTo(chord);
        } catch (e) {
          if (!/unsupported/i.test(e.message)) throw e;
          // A lone symbol without a key of its own can still be typed.
          if ([...chord].length === 1) driver.type(chord);
          else
            throw Error(
              `there is no key called "${chord}". Write it like ctrl+shift+t, ctrl+=, enter or f5`,
            );
        }
      }
    },
    async type(text, alive) {
      needFocus();
      if (!own?.behind()) return typeFront(text, alive);
      if (own.hears()) return own.type(text, alive);
      return borrowFront(() => typeFront(text, alive));
    },
    // Keys meant for an app go to its window. Never launches anything.
    async aim(name, desk, alive) {
      const state = await desk.list();
      alive();
      const w = state && matchWindow(name, state.windows);
      if (!w) return;
      // Its keys find it without pushing the person's window away.
      if (own && !w.min) return own.follow(w.h);
      if (!w.front && !(await desk.focus(w.h)))
        throw Error(`Could not bring ${w.app} to the front.`);
      if (!w.front) await wait(120);
    },
    // Keeps keys down for a while, like running right in a game.
    async keep(text, ms, alive) {
      needFocus();
      const names = text
        .toLowerCase()
        .split(/[\s+,]+/)
        .filter(Boolean);
      const hold = () =>
        driver.hold(
          names,
          async () => {
            const until = performance.now() + Math.min(10000, ms);
            while (performance.now() < until) {
              alive();
              await wait(30);
            }
          },
          true,
        );
      if (!own?.behind()) {
        await hold();
        return own?.used();
      }
      const held = names.filter((n) => /^(?:ctrl|control|shift|alt)$/.test(n));
      const codes = names
        .filter((n) => !held.includes(n) || held.length === names.length)
        .map((n) => driver.chord(n)?.code);
      if (own.hears() && codes.every(Boolean))
        return own.keep(codes, Math.min(10000, ms), alive, held);
      return borrowFront(hold);
    },
    // A document, picture or folder, in the program that is set for it. Never
    // something that can run by itself.
    async file(text) {
      const full = safeFile(text, made);
      const problem = await openPath(full);
      if (problem) throw Error(problem);
      own?.follow(0);
      await settle(400, 3000);
      return `Opened ${path.basename(full)}`;
    },
    crop: (area) => media("crop", area),
    record,
    stopRecording,
    // A page, game, list or note of its own, opened right away.
    async make(name, text) {
      const folder = path.join(documents(), "Skydive");
      fs.mkdirSync(folder, { recursive: true });
      const full = freshFile(name, folder, made);
      fs.writeFileSync(full, text);
      made.add(full);
      await media("baseline");
      const problem = await openPath(full);
      if (problem) throw Error(problem);
      own?.follow(0);
      await settle(400, 3000);
      return `Made ${path.basename(full)} in Documents, Skydive, and opened it. Its full path is ${full}`;
    },
    async open(name, desk, alive, exact) {
      if (!name.trim()) throw Error("open needs an app name.");
      const state = await desk.list();
      alive();
      const w = state && matchWindow(name, state.windows);
      await media("baseline");
      if (w) {
        if (!w.front && !(await desk.focus(w.h)))
          throw Error(`Could not bring ${w.app} to the front.`);
        if (!w.front) await settle(120, 700);
        // Another window can jump in. Look again before saying it worked.
        const now = front(await desk.list());
        alive();
        if (now?.h !== w.h)
          throw Error(
            `${title(w.app)} did not stay in front${now ? ". " + title(now.app) + " is in front" : ""}.`,
          );
        own?.follow(w.h);
        return `${title(w.app)} is in front`;
      }
      // Don't hold up a request that probably isn't an app name.
      const apps = exact
        ? await Promise.race([desk.apps(), wait(500, [])])
        : await desk.apps();
      const app = matchApp(name, apps, exact);
      alive();
      if (!app) throw Error(`No installed app is called "${name}".`);
      if (mac) await launch("/usr/bin/open", ["-a", app[1]]);
      else
        await launch(
          path.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe"),
          ["shell:AppsFolder\\" + app[1]],
        );
      const old = front(state)?.h;
      let now;
      const until = performance.now() + 6000;
      while (performance.now() < until) {
        await wait(150);
        now = await desk.list();
        alive();
        if (front(now) && front(now).h !== old) break;
      }
      await settle(250, 1500);
      if (front(now) && front(now).h !== old) own?.follow(front(now).h);
      return front(now) && front(now).h !== old
        ? `Opened ${app[2]}`
        : `Started ${app[2]}, but its window hasn't appeared yet`;
    },
    // Closes an app's windows like their X does. fully also ends what stays
    // running in the background.
    async close({ text, fully }, desk, alive) {
      const name = text
        .replace(/^(?:the|my) /i, "")
        .replace(/ (?:app|windows?|completely|fully)$/i, "")
        .trim();
      if (mac) {
        const now = await desk.list();
        const app =
          matchWindow(name, now?.windows || [])?.app ||
          matchApp(name, await desk.apps())?.[2];
        alive();
        if (!app) throw Error(`No installed app is called "${name}".`);
        if (/^(?:electron|skydive)$/i.test(app))
          throw Error(
            "That is Skydive itself. It quits from its menu bar icon.",
          );
        const how = await desk.quit(app);
        alive();
        if (how === "gone") return `Closed ${app}`;
        throw Error(
          how === "none"
            ? `${app} isn't running.`
            : `${app} is still open. It may be asking about unsaved work, so look.`,
        );
      }
      const state = await desk.list();
      alive();
      if (!state) throw Error("The windows can't be read right now.");
      const store = /^applicationframehost$/i;
      const w =
        matchWindow(name, state.windows) ||
        matchWindow(
          name,
          state.windows.filter((i) => store.test(i.app)),
          true,
        );
      const key = alias[squash(name)] || squash(name);
      const want = programs.win32[key] || key;
      const program =
        w?.app ||
        ((await desk.running()) || []).find((i) => squash(i) === want);
      alive();
      if (!program) throw Error(`${title(name)} isn't running.`);
      if (/^(?:electron|skydive)$/i.test(program))
        throw Error("That is Skydive itself. It quits from its tray icon.");
      const own = state.windows.filter(
        (i) =>
          !i.menu && i.app === program && (!store.test(program) || i.h === w.h),
      );
      if (own.length) await desk.shut(own.map((i) => i.h));
      let left = own;
      for (let i = 0; i < 20 && left.length; i++) {
        await wait(150);
        const now = await desk.list();
        alive();
        if (now) left = now.windows.filter((i) => own.some((o) => o.h === i.h));
      }
      if (left.length)
        throw Error(
          `${title(name)} still has a window open. It may be asking about unsaved work, so look. If it is stuck and they want it gone, end it with run.`,
        );
      // Nothing but the background was left of it, or they want that gone too.
      if ((fully || !own.length) && !needed.test(program)) {
        await desk.quit(program);
        for (let i = 0; i < 8; i++) {
          const now = await desk.running();
          alive();
          if (now && !now.includes(program))
            return `Closed ${title(name)} completely, also in the background`;
          await wait(250);
        }
        throw Error(
          `${title(name)} is still running in the background. It may run as administrator.`,
        );
      }
      return `Closed ${title(name)}`;
    },
    async go(text, desk, alive, playing) {
      const url = address(text);
      await media("baseline");
      if (url.startsWith("spotify:")) {
        await openExternal(url);
        if (!(await bringForward(desk, "spotify", alive, 8000)))
          throw Error("Spotify did not open.");
        // Spotify switches pages after its window is already in front.
        const words = /^spotify:search:(.+)$/.exec(url)?.[1];
        const until = performance.now() + 4000;
        while (words && performance.now() < until) {
          await wait(120);
          const state = await desk.list();
          alive();
          if (results(state).some((r) => r.top)) break;
        }
        if (!playing) await settle(words ? 100 : 500, words ? 600 : 2200);
        return words
          ? `Spotify is in front, showing results for ${decodeURIComponent(words)}`
          : "Spotify is in front on that page";
      }
      await openExternal(url);
      await settle(700, 3500);
      alive();
      own?.follow(front(await desk.list())?.h);
      return `Opened ${new URL(url).hostname} in a new browser tab`;
    },
    // The best match for a song in Spotify's search.
    async song(song, liked, desk, alive) {
      await this.go(
        liked
          ? "spotify:collection:tracks"
          : "spotify:search:" + song.replace(/ by /i, " "),
        desk,
        alive,
        true,
      );
      let button, title, spot;
      for (let last = "", same = 0, i = 0; i < 30 && !button; i++) {
        const now = await desk.list();
        alive();
        const found = playButton(liked ? "Liked Songs" : song, now);
        const page = results(now)
          .map((r) => r.title + r.button[3])
          .join();
        same = page === last ? same + 1 : 0;
        last = page;
        // Results reshuffle while loading. Wait until the page holds still.
        if (found && same >= 3) {
          button = found;
          const hit = results(now).find(
            (r) => r.button.join() === found.join(),
          );
          title = hit?.title;
          spot = hit?.spot;
        } else await wait(100);
      }
      if (!button) throw Error(`Spotify has no Play button for "${song}".`);
      return { button, title, row: spot };
    },
    // Search Spotify, press Play on the best match and check that it started.
    async play(step, desk, alive) {
      const { text: song, liked } = step;
      const state = await desk.list();
      alive();
      if (!liked) {
        const done = await this.playlist(step, state, desk, alive);
        if (done) return done;
      }
      if (step.ifFront && front(state)?.app !== "Spotify")
        throw Error("Spotify isn't in front.");
      const { button } = await this.song(song, liked, desk, alive);
      const [, name, x, y, w, h] = button;
      if (/^play/i.test(name))
        await this.click(
          { x: Math.round(x + w / 2), y: Math.round(y + h / 2) },
          "left",
          1,
        );
      for (let i = 0; i < 16; i++) {
        await wait(250);
        const now = await desk.media("status", "spotify");
        alive();
        const s = now?.sessions.find((s) => /spotify/i.test(s.app));
        if (s?.playing && (liked || i > 10 || alike(song, s.title + s.artist)))
          return `Playing ${s.title}${s.artist ? " by " + s.artist : ""}`;
      }
      throw Error("Spotify didn't start playing.");
    },
    playlists: (state) => playlists(state).map((r) => r.title),
    // A playlist's row in the library, or else in the search.
    async library(name, desk, alive) {
      let hit;
      for (let i = 0; i < 12 && !hit; i++) {
        hit = libraryRow(name, await desk.list());
        alive();
        if (!hit) await wait(150);
      }
      if (!hit) {
        await this.go("spotify:search:" + name, desk, alive, true);
        for (let i = 0; i < 24 && !hit; i++) {
          await wait(150);
          hit = libraryRow(name, await desk.list());
          alive();
        }
      }
      if (!hit) throw Error(`There is no playlist called "${name}" in view.`);
      return hit;
    },
    // Adds to the queue with Spotify's own right-click menu.
    async queue({ text, playlist }, desk, alive) {
      const own = (state) =>
        (state?.items || []).filter((i) =>
          /^spotify$/i.test(state.windows[i[6]]?.app || ""),
        );
      const entry = (state) =>
        own(state).find(
          (i) => i[0] === "menuitem" && /^add to (?:the )?queue$/i.test(i[1]),
        );
      const middle = ([, , x, y, w, h]) => ({
        x: Math.round(x + w / 2),
        y: Math.round(y + h / 2),
      });
      let hit;
      if (playlist) {
        await this.open("spotify", desk, alive);
        const name = text.replace(/^(?:my|the) | playlist$/gi, "");
        hit = await this.library(name, desk, alive);
      } else hit = await this.song(text, false, desk, alive);
      await this.click(middle(hit.row || hit.button), "right", 1);
      let add;
      for (let last = "", i = 0; i < 20 && !add; i++) {
        await wait(100);
        const found = entry(await desk.list());
        alive();
        // Menus slide into place. Wait until it holds still.
        if (found && last === found.join()) add = found;
        last = found?.join() || "";
      }
      if (!add)
        throw Error(
          `Spotify's menu for "${hit.title || text}" has no Add to queue.`,
        );
      await this.click(middle(add), "left", 1);
      for (let i = 0; i < 15; i++) {
        await wait(100);
        const state = await desk.list();
        alive();
        if (state && !entry(state))
          return `Added ${hit.title || text} to the queue. It plays after the current song, then what was on goes on`;
      }
      throw Error("Spotify's menu stayed open, so nothing was added.");
    },
    // Playlists in the library have their own Play button in the sidebar.
    async playlist({ text, playlist }, state, desk, alive) {
      if (!playlist) return;
      const name = text.replace(/^(?:my|the) | playlist$/gi, "");
      const big = state?.windows.find(
        (w) => /^spotify$/i.test(w.app) && (w.min || w.box[2] - w.box[0] > 600),
      );
      if (!big || !big.front) await this.open("spotify", desk, alive);
      const before = await desk.media("status", "spotify");
      const { button, title } = await this.library(name, desk, alive);
      if (/^pause/i.test(button[1])) return `Already playing ${title}`;
      const [, , x, y, w, h] = button;
      await this.click(
        { x: Math.round(x + w / 2), y: Math.round(y + h / 2) },
        "left",
        1,
      );
      const was = before?.sessions.find((s) => /spotify/i.test(s.app));
      for (let i = 0; i < 20; i++) {
        await wait(200);
        const now = await desk.media("status", "spotify");
        alive();
        const s = now?.sessions.find((s) => /spotify/i.test(s.app));
        if (s?.playing && (!was?.playing || s.title !== was.title || i > 12))
          return `Playing ${title}: ${s.title}${s.artist ? " by " + s.artist : ""}`;
      }
      throw Error("Spotify didn't start the playlist.");
    },
    // Puts desktop icons in place without touching the mouse.
    async arrange({ groups, line, back }, desk) {
      const missing = [];
      const info = await desk.icons();
      if (!info?.icons?.length) throw Error("There are no desktop icons.");
      const { icons, mode, size } = info;
      let list,
        how = "grid";
      if (back) {
        const old = layouts.pop();
        if (!old) throw Error("No earlier icon layout was saved.");
        list = old.icons;
        how = old.mode;
      } else {
        const used = new Set();
        const pick = (names) =>
          (names || icons.map((i) => i[0])).flatMap((name) => {
            const n = findIcon(name, icons, used);
            if (n >= 0) used.add(n);
            else if (names) missing.push(name);
            return n < 0 ? [] : [n];
          });
        if (line) {
          const named = groups.flatMap((g) => g.names || []);
          const ids = pick(named.length ? named : undefined);
          how = "free";
          list = along(line, ids.length, Math.max(...info.gap)).map(
            ([x, y], k) => [
              icons[ids[k]][0],
              Math.round(x - size / 2),
              Math.round(y - size / 2),
            ],
          );
        } else
          list = plan(
            info,
            groups.map(({ at, names }) => ({ at, ids: pick(names) })),
            screenArea(),
          );
      }
      const now = await desk.arrange(list, how);
      if (!now) throw Error("The desktop did not answer.");
      if (!back) {
        layouts.push({ icons, mode });
        layouts.splice(0, layouts.length - 10);
      }
      const near = ([name, x, y]) =>
        now.icons.some(
          (i) =>
            i[0] === name &&
            Math.abs(i[1] - x) <= info.gap[0] / 2 &&
            Math.abs(i[2] - y) <= info.gap[1] / 2,
        );
      const wrong = list.filter((i) => !near(i));
      if (wrong.length > list.length / 10)
        throw Error(`${wrong.length} of ${list.length} icons did not move.`);
      return back
        ? "Put the icons back"
        : `Arranged ${list.length - wrong.length} icons` +
            (missing.length
              ? `. Not on the desktop: ${missing.join(", ")}`
              : "");
    },
    async media(action, app, desk) {
      const before = await desk.media("status", app);
      const mine = (r) =>
        r?.sessions.filter(
          (s) => !app || s.app.toLowerCase().includes(app.toLowerCase()),
        ) || [];
      if (!mine(before).length)
        throw Error("No app is offering playback controls.");
      const on = mine(before).find((s) => s.playing);
      if (action === "pause" && !on) return "Nothing is playing";
      if (action === "play" && on) return `Already playing ${on.title}`;
      const result = await desk.media(action, app);
      if (!result?.did) throw Error("The player didn't respond.");
      return {
        pause: "Paused",
        play: "Playing",
        next: "Skipped",
        previous: "Went back",
      }[action];
    },
    async window({ what, name, then, spot, also }, desk, alive) {
      let state = await desk.list();
      alive();
      if (
        ["fullscreen", "maximize"].includes(what) &&
        name &&
        state &&
        !matchWindow(name, state.windows)
      ) {
        await this.open(name, desk, alive, true);
        state = await desk.list();
        alive();
      }
      if (!state) throw Error("Could not read the open windows.");
      // "Exit full screen" means the window that is full screen.
      const w = name
        ? matchWindow(name, state.windows, true)
        : (what === "windowed" &&
            state.windows.find((w) => !w.min && full(w))) ||
          front(state);
      if (name && !w) throw Error(`${name} isn't open.`);
      await media("baseline");
      if (what === "place") {
        if (!w) throw Error("No window is in front.");
        const other = also && matchWindow(also.name, state.windows, true);
        if (also && !other) throw Error(`${also.name} isn't open.`);
        const done = [await put({ ...w, said: name }, spot, desk)];
        if (other) done.push(await put(other, also.spot, desk));
        await settle(150, 900);
        return done.join(" and ");
      }
      if (what === "minimize" && w) {
        await desk.show(w.h, "minimize");
        await settle(150, 700);
        return `Minimized ${title(w.app)}`;
      }
      if (what === "only" || what === "all")
        for (const other of state.windows)
          if (!other.min && (what === "all" || other.h !== w.h))
            await desk.show(other.h, "minimize");
      if (what === "all") {
        await settle(200, 900);
        return "Minimized everything";
      }
      if (!w) throw Error("No window is in front.");
      if (!(await desk.focus(w.h)))
        throw Error(`Could not bring ${w.app} to the front.`);
      const next = what === "only" ? then : what;
      if (next === "maximize" || next === "restore") await desk.show(w.h, next);
      if (next === "fullscreen" || next === "windowed") {
        await wait(80);
        const now = front(await desk.list());
        alive();
        if (now && mac) await desk.show(w.h, next);
        else if (now && full(now) !== (next === "fullscreen"))
          driver.press("f11");
      }
      await settle(200, 1200);
      let now = front(await desk.list());
      // A Mac slides full screen windows in and out, which takes a while.
      for (let i = 0; mac && now?.h !== w.h && i < 15; i++) {
        await wait(150);
        now = front(await desk.list());
      }
      alive();
      if (now?.h !== w.h)
        throw Error(`${title(w.app)} did not come to the front.`);
      const state2 =
        next === "fullscreen"
          ? full(now)
            ? " is full screen"
            : " is in front, but has no full screen mode"
          : next === "maximize"
            ? " is maximized"
            : " is in front";
      return title(w.app) + state2;
    },
  };
}
module.exports = {
  safeFile,
  freshFile,
  isFile,
  presses,
  libraryRow,
  createHands,
  matchApp,
  matchWindow,
  address,
  playButton,
};
