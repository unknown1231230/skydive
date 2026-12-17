// Bind once. No shell or helper process on the input path.
const ffi = require("koffi");
const {
  windowsTyping,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("./input-guard");
const { normalizeShortcut } = require("./commands");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

if (mac) {
  Object.assign(keys, {
    ";": [41],
    "`": [50],
    "\\": [42],
    "'": [39],
  });
  [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111].forEach(
    (code, i) => (keys["f" + (i + 1)] = [code]),
  );
} else {
  Object.assign(keys, {
    ";": [0, 186],
    "`": [0, 192],
    "\\": [0, 220],
    "'": [0, 222],
    insert: [0, 45],
    printscreen: [0, 44],
    capslock: [0, 20],
    menu: [0, 93],
    playpause: [0, 179],
    nexttrack: [0, 176],
    prevtrack: [0, 177],
    volumemute: [0, 173],
    volumedown: [0, 174],
    volumeup: [0, 175],
  });
  for (let i = 1; i <= 12; i++) keys["f" + i] = [0, 111 + i];
}

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  const emit = (e) => {
    post(0, e);
    release(e);
  };
  return {
    typing: () => idle(1, 10) < 0.032,
    move: (p) => emit(mouse(null, 5, p, 0)),
    button: (p, down) => emit(mouse(null, down ? 1 : 2, p, 0)),
    dragTo: (p) => emit(mouse(null, 6, p, 0)),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = mouse(null, type, p, +right);
          field(e, 1, i);
          emit(e);
        }
    },
    scroll: (dy) => emit(wheel(null, 0, 1, "int", -dy)),
    key(code, down, mask) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      emit(e);
    },
    type(value) {
      for (const chunk of value.match(/.{1,12}/gsu) || []) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, chunk.length, Buffer.from(chunk, "utf16le"));
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const held = lib.func("int16_t GetAsyncKeyState(int)");
  // Page Up through the arrows and Delete share scan codes with the keypad.
  // Without the extended flag, Num Lock makes Windows release Shift around them.
  const extended = new Set([
    33, 34, 35, 36, 37, 38, 39, 40, 45, 46, 91, 173, 174, 175, 176, 177, 179,
  ]);
  function key(code, down, unicode = false) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? 10 : 8);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      12,
    );
    if (!send(1, b, 40)) throw Error("Windows blocked input to this window.");
  }
  return {
    active,
    focus,

    typing: () => windowsTyping(held),
    enterHeld: () => held(13) < 0,
    waitForApprovalRelease: (options) => waitForApprovalRelease(held, options),
    waitForEnterRelease: (options) => waitForEnterRelease(held, options),
    move: (p) => {
      if (!move(p.x, p.y))
        throw Error(
          "Windows blocks the mouse there. That window probably runs as administrator, like Task Manager. Use close or run instead.",
        );
    },
    button: (_, down, button) =>
      mouse(
        button === "right"
          ? down
            ? 8
            : 16
          : button === "middle"
            ? down
              ? 32
              : 64
            : down
              ? 2
              : 4,
        0,
        0,
        0,
        0,
      ),
    dragTo: (p) => {
      if (!move(p.x, p.y))
        throw Error(
          "Windows blocks the mouse there. That window probably runs as administrator, like Task Manager. Use close or run instead.",
        );
    },
    click(p, button, count) {
      const flag = button === "right" ? 8 : button === "middle" ? 32 : 2;
      for (let i = 0; i < count; i++) {
        mouse(flag, 0, 0, 0, 0);
        mouse(flag * 2, 0, 0, 0, 0);
      }
    },
    scroll: (dy) => mouse(2048, 0, 0, -dy >>> 0, 0),
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
// Keeps ctrl, shift or alt down while something else happens.
driver.hold = async (names, act, any) => {
  const down = [];
  try {
    for (const name of names) {
      const k = normalizeShortcut(name);
      if (!keys[k] || (!any && !/^(?:primary|ctrl|shift|alt|meta)$/.test(k)))
        throw Error(`${name} can't be held. Use ctrl, shift or alt.`);
      driver.key(keys[k][mac ? 0 : 1], true, 0);
      down.unshift(k);
    }
    return await act();
  } finally {
    for (const k of down) driver.key(keys[k][mac ? 0 : 1], false, 0);
  }
};
// A key and what is held with it, as Windows numbers. Nothing for keys that
// aren't meant for one window, like volume and the Windows key.
driver.chord = (value) => {
  const held = normalizeShortcut(value).split("+");
  const code = keys[held.pop()]?.[1];
  const names = held.map((k) => (k === "primary" ? "ctrl" : k));
  if (!code || (code >= 0xa6 && code <= 0xb7) || code === 91) return;
  if (names.some((k) => !/^(?:ctrl|shift|alt)$/.test(k))) return;
  return { names, code };
};
driver.press = (value) => {
  const chord = normalizeShortcut(value).split("+");
  const modifiers = {
    primary: 1 << 20,
    meta: 1 << 20,
    shift: 1 << 17,
    ctrl: 1 << 18,
    alt: 1 << 19,
  };
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  let mask = 0;
  const held = [];
  try {
    for (const k of chord) {
      mask |= modifiers[k] || 0;
      driver.key(keys[k][mac ? 0 : 1], true, mask);
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], false, mask);
    }
  }
};
module.exports = driver;
