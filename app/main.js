const {
  app,
  BrowserWindow,
  globalShortcut,
  dialog,
  Notification,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  shell,
  Menu,
  Tray,
} = require("electron");
const { BubbleWindow } = require("./bubble-window");
// The request must survive failed session detection. Exit before registering
// provider handlers or loading saved auto-listen preferences on any fallback.
const waylandOnly = process.env.OPENSKY_WAYLAND_LOCAL === "1";
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
const { wayland } = driver;
if (waylandOnly && !wayland) {
  console.error(
    "OPENSKY_WAYLAND_LOCAL requires a niri or Sway Wayland session.",
  );
  return app.exit(1);
}

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
} = require("./languages");
const { LocalCommands, folders, programs, validate } = require("./commands");
const { windowsApps, openWindowsApp } = require("./windows-apps");
const Live = require("./realtime");
const { Gemini } = require("./gemini");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { Vercel, CustomGateway, gatewayModels } = require("./vercel");
const { DeepSeek, deepseekModels } = require("./deepseek");
const {
  ready,
  discover,
  localSetup,
  endpoint,
  WhisperUnavailable,
} = require("./local-services");
const { Subscription, Server } = require("./codex");
const { Pilot } = require("./pilot");
const { Board } = require("./board");
const speechServer = require("./speech-server");
const { createHands } = require("./hands");
const { OpenRouter, catalog } = require("./openrouter");
const { TrustedRouter, trustedRouterModels } = require("./trustedrouter");
const {
  takeProviderEnvironment,
  availableKey,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  codexModels,
  liveModels,
  defaults,
} = require("./providers");
const { Updates } = require("./updates");
const { permissions, requestMicrophone } = require("./permissions");
const { compact, BarBounds } = require("./bar-bounds");
const { Visibility, watchActiveWindow } = require("./visibility");
const { Guard, needsReview } = require("./controls/guard");
const traces = require("./trace");
const { Numbers, numberCommand } = require("./controls/numbers");
const { platformAccess } = require("./controls/platform");
const { pointTarget } = require("./controls/map");
const { closeLabelWorker } = require("./pointing");
const { isWorkflow, workflow } = require("./workflows");
const {
  approve,
  patchMatches,
  reviewing,
  reviewCount,
} = require("./controls/review");
const { paste } = require("./paste");
const { portalDisplay, portalSource } = require("./gnome");
const { Login, LOGIN_FLAG } = require("./login");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  typeWindowsText,
} = require("./input-guard");
const { language, translate } = require("./i18n");
let locale = "en";
// Shown as Skydive on this PC. Files and settings keep the project name.
const tr = (text, values) =>
  translate(locale, text, values).replaceAll("Opensky", "Skydive");
let visibility;
const provider = () =>
  config.provider || availableKey(config, providerEnv) || "chatgpt";
let auth;
let accountName = "";
async function account(login, home, open = (url) => shell.openExternal(url)) {
  const client = new Server([], home);
  // Only another sign-in replaces one that is going on in the browser. Just
  // looking which account is used must leave it alone.
  if (login) {
    auth?.close("Sign-in cancelled.");
    auth = client;
  }
  try {
    const list = async () => {
      const { account: who } = await client.request("account/read", {
        refreshToken: false,
      });
      if (!home) {
        accountName = who?.email || "";
        own?.remember(accountName);
      }
      return codexModels((await client.request("model/list")).data);
    };
    if (await client.account()) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        home ? 600000 : 180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      Promise.resolve(open(authUrl)).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    if (!home) return await list();
    const { account: who } = await client.request("account/read", {
      refreshToken: false,
    });
    return who;
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
// The email of a sign-in, without starting one.
async function emailOf(home) {
  const client = new Server([], home);
  try {
    if (!(await client.account())) return "";
    const { account: who } = await client.request("account/read", {
      refreshToken: false,
    });
    return who?.email || "";
  } catch {
    return "";
  } finally {
    client.close();
  }
}
// Give Skydive a ChatGPT account of its own. The ChatGPT app keeps its own.
let own;
let trayMenu = () => {};
// spare: one more account to go on with when the others reach their limit.
async function changeAccount(spare = false) {
  const { dialog, clipboard } = require("electron");
  // In front of the bar, which stays on top of everything else.
  const over = bar?.isVisible() ? bar : undefined;
  // So the main account can't become its own backup.
  const main =
    spare && (own.read().email || emailOf(own.mainHome()).catch(() => ""));
  const { response } = await dialog.showMessageBox(over, {
    type: "info",
    title: "Skydive",
    message: spare
      ? "Add a backup ChatGPT account"
      : "Use a different ChatGPT account for Skydive",
    detail:
      (spare
        ? "When an account reaches its ChatGPT limit, Skydive goes on with the next one, and goes back once the first is free again. You sign in on ChatGPT's own page in your browser."
        : "You sign in on ChatGPT's own page in your browser. Only Skydive changes. The ChatGPT app stays signed in as it is. Backup accounts stay.") +
      "\n\nIf your browser is already signed in to another account, choose Copy link and paste it into a private window, so that you can pick the right account.",
    buttons: ["Open sign-in page", "Copy link", "Cancel"],
    cancelId: 2,
  });
  if (response === 2) return;
  if (!spare) stop();
  try {
    const signIn = (home) =>
      account(true, home, async (url) => {
        if (response === 0) return shell.openExternal(url);
        clipboard.writeText(url);
        // Not awaited: the sign-in goes on behind it.
        dialog.showMessageBox(over, {
          type: "info",
          title: "Skydive",
          message: "Link copied",
          detail: "Paste it into a private window within 10 minutes.",
        });
      });
    const who = spare
      ? await own.add(signIn, (await main) || "")
      : await own.change(signIn);
    if (!spare) stop();
    await dialog.showMessageBox(over, {
      type: "info",
      title: "Skydive",
      message: spare
        ? "Added " + (who?.email || "the account") + " as a backup"
        : "Skydive now uses " + (who?.email || "the other account"),
      detail: spare
        ? "Skydive goes on with it when the others reach their ChatGPT limit."
        : "The ChatGPT app was not changed.",
    });
  } catch (e) {
    await dialog.showMessageBox(over, {
      type: "warning",
      title: "Skydive",
      message: spare ? "No account was added" : "The account was not changed",
      detail: e.message || "Sign-in did not finish.",
    });
  }
  trayMenu();
}
const localOnlyMessage = "Try scroll, screenshot, open or label.";
function setupHandler(name, fn) {
  if (!waylandOnly) ipcMain.handle(name, fn);
}
setupHandler("account", (_, login) => account(login));
setupHandler("accountName", () => accountName);
setupHandler("changeAccount", () => changeAccount());
setupHandler("addAccount", () => changeAccount(true));
setupHandler("accounts", () => {
  const now = own.current.folder;
  return own.all.map((a) => ({
    folder: a.folder,
    email: a.email || (a.folder === now ? accountName : ""),
    main: !!a.main,
    using: a.folder === now,
    freeAt: own.free(a) ? 0 : own.out.get(a.folder),
  }));
});
setupHandler("dropAccount", (_, folder) => {
  const using = own.current.folder === folder;
  own.drop(String(folder));
  if (using) stop();
  trayMenu();
});
const shortcuts = new LocalCommands();
// Keep overlay bounds and input transparency under XWayland. Hyprland handles
// actual input and capture, including native Wayland clients.
// GNOME does the same through its desktop portal.
const compositor = Boolean(driver.hypr || driver.gnome);
if (compositor) app.commandLine.appendSwitch("ozone-platform", "x11");
// Electron selects Wayland or X11 before running this file. Let the GNOME
// relaunch pass the original environment to Opensky itself, once.
const relaunch =
  driver.gnome &&
  !process.argv.includes("--stop") &&
  !process.argv.some((arg) => arg.startsWith("--ozone-platform="));
const providerEnv = relaunch ? {} : takeProviderEnvironment(process.env);
const mac = process.platform === "darwin";
let bar,
  overlay,
  board,
  tray,
  live,
  voice = false,
  busy = false,
  epoch = 0,
  shareEpoch = 0,
  previous,
  escapeTime = 0,
  escapeTimer,
  idleTimer,
  clearMarks,
  stopActiveWatch;
let config = {},
  configPath,
  shortcut,
  barReady = false,
  startedAtLogin = false;
const ui = (name, data) =>
  bar && !bar.isDestroyed() && bar.webContents.send("ui", name, data);
// The logo says what Skydive is doing: idle, listening, thinking or working.
let said = "";
let mood = "";
let thinking;
const states = path.join(__dirname, "../assets/states");
function logo(name) {
  const image = nativeImage.createFromPath(path.join(states, name + "-16.png"));
  image.addRepresentation({
    scaleFactor: 2,
    buffer: fs.readFileSync(path.join(states, name + "-32.png")),
  });
  return image;
}
function feel() {
  const now = !busy
    ? voice
      ? "listening"
      : "idle"
    : /^(?:Listening|Go on)/.test(said)
      ? "listening"
      : /^(?:Thinking|Connecting|Checking|Heard|Sign in)/.test(said) || !said
        ? "thinking"
        : "working";
  if (now === mood) return;
  mood = now;
  ui("mood", now);
  clearInterval(thinking);
  if (!tray || tray.isDestroyed?.()) return;
  if (now !== "thinking") return tray.setImage(logo(now));
  let frame = 0;
  const frames = Array.from({ length: 8 }, (_, i) => logo("thinking" + i));
  tray.setImage(frames[0]);
  thinking = setInterval(() => {
    if (tray && !tray.isDestroyed?.()) tray.setImage(frames[++frame % 8]);
  }, 130);
}
const status = (text) => {
  said = String(text || "");
  ui("status", text);
  setTimeout(feel);
};
const primary = () => screen.getPrimaryDisplay();
// On GNOME the person picks which display to share.
const shared = () => {
  if (!driver.gnome) return primary();
  const display = portalDisplay(screen.getAllDisplays(), driver.portal.bounds);
  if (!display) throw Error("Can't verify the display selected in GNOME.");
  return display;
};
const apiKey = () => readKey(provider(), config, safeStorage, providerEnv);
const guard = new Guard({
  access: platformAccess(),
  bounds: () => {
    if (
      compositor ||
      (mac && !systemPreferences.isTrustedAccessibilityClient(false))
    )
      return null;
    const display = primary();
    if (mac) return display.bounds;
    if (linux && display.scaleFactor !== 1) return null;
    return linux
      ? display.bounds
      : screen.dipToScreenRect(null, display.bounds);
  },
  showLabel: mark,
  read: () => media("frame"),
  approve: async (proposal) => {
    let keyboard = false;
    const allowed = await approve(proposal, tr, {
      locale,
      display: shared(),
      globalKeys: !driver.gnome,
      onVisible: (visible) => {
        ui("review", visible);
        visibility.review(visible);
      },
      onShortcut: () => {
        keyboard = true;
      },
    });
    if (allowed && keyboard && driver.waitForApprovalRelease) {
      const origin = screen.getCursorScreenPoint();
      const window = driver.active();
      await driver.waitForApprovalRelease({
        signal: proposal.signal,
        interrupted: () =>
          bar.isDestroyed() ||
          bar.isFocused() ||
          !window ||
          driver.active() !== window ||
          movedDuringAction(
            config.pointerMode,
            origin,
            screen.getCursorScreenPoint(),
          ),
      });
    }
    // The click on Allow belongs to the review. Subsequent input still pauses.
    if (allowed && driver.gnome && !proposal.signal.aborted)
      await driver.reviewed();
    return allowed;
  },
  reviewMode: () => config.reviewMode || "all",
  patchMatches,
});
const numbers = new Numbers({
  guard,
  size: () => primary().bounds,
  show: (points) => mark({ action: "numbers", points }),
  hide: clearOverlay,
  click: (step) => act([step]),
  expire: () => {
    if (!busy && !voice) globalShortcut.unregister("Escape");
    if (!busy) status(tr("Numbers hidden."));
  },
});
let numberedEpoch;
async function navigate(command) {
  shortcuts.reset();
  if (command === "show" && voice && !live?.speech?.recognize)
    return tr("Stop live sharing before showing numbers.");
  const token = (numberedEpoch = epoch);
  try {
    if (command === "show" || Number.isInteger(command)) visibility.park();
    return tr(await numbers.run(command));
  } finally {
    if (numberedEpoch === token) numberedEpoch = undefined;
  }
}
const permissionState = () =>
  permissions(
    process.platform,
    systemPreferences,
    driver.hypr,
    undefined,
    undefined,
    driver.gnome,
  );
const login = new Login({ app });
const updates = new Updates({
  tr,
  app,
  dialog,
  shell,
  Notification,
  busy: () => busy || voice,
  beforeRestart: () => stop(),
  progress: (text) => {
    tray?.setToolTip(text || (voice ? listeningTip() : "Skydive"));
    ui("updateProgress", text);
  },
});
setupHandler("checkUpdates", () => updates.check());
// Like update checks, pointer tolerance is available without a provider.
setupHandler("pointerMode", (_, mode) => {
  if (mode !== pointerMode(mode)) throw Error("Unknown pointer tolerance.");
  const next = { ...config, pointerMode: mode };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
// Keys that show Skydive. Letters need two keys held with them, so copy and
// paste stay what they are.
let bindShortcut;
let shortcutKeys;
const goodShortcut = (keys) =>
  /^(?:(?:Control|Alt|Shift)\+){1,3}(?:Space|F\d{1,2})$|^(?:(?:Control|Alt|Shift)\+){2,3}[A-Z0-9]$|^F(?:[6-9]|1\d|2[0-4])$/.test(
    keys || "",
  )
    ? keys
    : undefined;
setupHandler("setShortcut", (_, keys) => {
  if (!bindShortcut || driver.gnome) throw Error("That can't be changed here.");
  if (!goodShortcut(keys))
    throw Error("Use Space or an F key, or a letter with two keys held.");
  const now = bindShortcut(keys);
  if (shortcutKeys !== keys)
    throw Error("Another program already uses those keys.");
  const next = { ...config, shortcut: keys };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  return now;
});
setupHandler("startAtLogin", (_, enabled) => {
  if (typeof enabled !== "boolean") throw Error("Choose on or off.");
  login.set(enabled);
  return login.enabled();
});
setupHandler("automaticUpdates", (_, enabled) => {
  const next = { ...config, automaticUpdates: enabled === true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  updates.schedule(false);
});
function settings() {
  if (waylandOnly)
    return {
      wayland: true,
      locale,
      language: languageCode(config.language),
      languages: languageCatalog(),
    };
  // A broken autostart path must not stop the rest of Settings from loading.
  const loginStatus = login.status();
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    automaticUpdates: !!config.automaticUpdates,
    provider: provider(),
    locale,
    fallbackProvider: availableKey(config, providerEnv) || "gemini",
    defaults,
    models: modelSettings(config, providerEnv),
    liveModels,
    credentials: credentials(config, providerEnv),
    customBaseUrl: config.customBaseUrl || "",
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    slow: !!config.slow,
    reviewMode: config.reviewMode || "all",
    shareControls: config.shareControls === true,
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut,
    startAtLogin: loginStatus.enabled,
    startAtLoginAvailable: loginStatus.available,
    startAtLoginError: loginStatus.error,
    startedAtLogin,
    autoListen: !!config.autoListen,
    localVoice: !!config.localVoice,
    onboarded: !!config.onboarded,
    platform: process.platform,
    hypr: !!driver.hypr,
    gnome: !!driver.gnome,
    permissions: permissionState(),
  };
}
setupHandler("gatewayModels", async (_, id) => {
  const list = {
    trustedrouter: trustedRouterModels,
    vercel: gatewayModels,
    deepseek: async () =>
      deepseekModels(readKey("deepseek", config, safeStorage, providerEnv)),
  }[id];
  const [models, speech] = await Promise.all([
    list ? list().catch(() => []) : [],
    ready("whisper").then(
      () => true,
      () => false,
    ),
  ]);
  return { models, speech };
});
let routerList;
setupHandler("routerModels", async () => {
  routerList = await catalog();
  return routerList;
});
const openMicrophone = () =>
  shell.openExternal(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
setupHandler("permissions", async (_, action) => {
  if (action === "input" && mac) {
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
  }
  if (action === "input" && driver.gnome) await testSharing();
  if (action === "screen" && mac)
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  if (action === "mic" && mac)
    await requestMicrophone(systemPreferences, openMicrophone);
  if (action === "mic" && process.platform === "win32")
    shell.openExternal("ms-settings:privacy-microphone");
  if (action === "help" && linux)
    shell.openExternal(
      "https://github.com/saadkamal/opensky/blob/main/docs/linux.md",
    );
  return permissionState();
});
setupHandler("testScreen", async () => {
  if (driver.gnome) await testSharing();
  else if (driver.hypr) await capture();
  else return false;
  return true;
});
const layout = new BarBounds();
let showingSettings = false;
function position(height) {
  const bounds = bar.getBounds();
  const next = layout.fit(screen, bounds, height, showingSettings);
  if (Object.keys(next).some((key) => next[key] !== bounds[key]))
    bar.setBounds(next);
}
async function show() {
  if (!bar || bar.isDestroyed()) return;
  undock();
  if (visibility) visibility.parked = false;
  if (!bar.isFocused()) {
    if (waylandOnly) {
      if (busy) stop();
      const { signal } = guard;
      const target = await wayland.target(signal).catch((error) => ({ error }));
      if (signal.aborted || bar.isDestroyed()) return;
      previous = target;
    } else previous = driver.active?.();
  }
  bar.show();
  bar.focus();
  ui("open");
  ui("focus");
  if (waylandOnly && previous?.error) status(tr(previous.error.message));
}
// The bar stays above other windows, so it would cover GNOME's dialog.
async function share() {
  if (!driver.gnome) return;
  const token = epoch;
  if (!driver.ready() && bar.isVisible()) {
    visibility.parked = true;
    bar.hide();
  }
  try {
    await driver.open();
  } finally {
    // After Stop, the bar may be hidden for the next request instead.
    if (token === epoch) visibility.restore();
  }
}
// Checking the permission isn't a reason to keep sharing.
async function testSharing() {
  const token = epoch;
  try {
    await share();
    await capture();
  } finally {
    if (token === epoch) {
      if (!busy && !voice) driver.close();
      show();
    }
  }
}
async function release() {
  await share();
  if (!bar || bar.isDestroyed()) return;
  if (!bar.isFocused()) {
    if (driver.gnome) await driver.release();
    return;
  }
  if (driver.hypr) {
    await driver.release();
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    if (driver.gnome) await driver.release();
    return;
  }
  bar.blur();
  if (previous) driver.focus?.(previous);
}
// Twice within a second stops the task, and once more ends everything. On
// Windows it only looks at the key, so Escape still works in every program.
const ownEscape = { at: 0 };
const { escapeTaps } = require("./own-mouse");
function followEscape() {
  if (ownEscape.timer) return;
  const { key } = require("./own-mouse").connect();
  let was = key(27).down;
  let taps = [];
  ownEscape.timer = setInterval(() => {
    if (!busy && !voice) return leaveEscape();
    const { down: is, tapped } = key(27);
    const tap = !was && (is || tapped) && Date.now() - ownEscape.at > 250;
    was = is;
    if (!tap) return;
    const what = escapeTaps(taps, Date.now(), !!live?.turn);
    taps = what.taps;
    if (what.pause) live.pause();
    if (what.end) {
      stop();
      bar.hide();
    }
  }, 25);
}
function leaveEscape() {
  clearInterval(ownEscape.timer);
  ownEscape.timer = null;
}
function watchEscape() {
  if (process.platform === "win32" && live?.pause) return followEscape();
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      const now = Date.now();
      if (now - escapeTime < 1000) {
        stop();
        bar.hide();
      } else if (voice && busy && live?.pause) {
        // Once stops the task and keeps listening. Twice ends everything.
        live.pause();
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!busy && !numbers.active) globalShortcut.unregister("Escape");
        }, 1050);
      } else {
        stop();
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!busy && !voice && !numbers.active)
            globalShortcut.unregister("Escape");
        }, 1050);
        status(tr("Paused · Esc again to close"));
      }
      escapeTime = now;
    });
}
function clearOverlay() {
  clearTimeout(clearMarks);
  if (overlay && !overlay.isDestroyed()) {
    overlay.hide();
    overlay.webContents.send("clear");
  }
}
// Windows can leave the bar out of screenshots while the user still sees it.
// Undo this between requests so the user can take screenshots of the bar.
let unseen = false;
function hideFromCapture(value) {
  if (process.platform !== "win32" || unseen === value) return;
  if (!bar || bar.isDestroyed()) return;
  unseen = value;
  bar.setContentProtection(value);
}
function cancel() {
  // Whisper interrupts at speech onset, before we know the next command.
  guard.reset(numbers.active);
  disarm();
  epoch++;
  ui("cancel");
  if (!numbers.active) clearOverlay();
}
function stop(message = "", from = "") {
  traces.trace("stop", { message, busy, voice, from });
  numbers.clear();
  shortcuts.reset();
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  cancel();
  // A new utterance cancels its turn, not the screen capture still opening.
  shareEpoch++;
  live?.close();
  live = null;
  // Ends GNOME's screen sharing. Only a new command or voice session opens it.
  driver.close?.();
  // Release the OCR pool with the session; a new one is built on demand.
  closeLabelWorker();
  voice = busy = false;
  leaveEscape();
  hideFromCapture(false);
  visibility?.restore();
  tray?.setToolTip("Skydive");
  globalShortcut.unregister("Escape");
  ui("reset");
  status(message);
}
function listeningTip() {
  return liveModels[provider()] || provider() === "minicpm"
    ? tr("Opensky · Sharing screen and microphone")
    : tr("Opensky · Listening");
}
function finish(message) {
  if (guard.unverifiedClick)
    message = tr(
      "No visible change near the click. Check the result before continuing.",
    );
  else if (guard.unverified)
    message = tr("No visible change. Check the result before continuing.");
  guard.reset(numbers.active);
  hideFromCapture(false);
  visibility?.restore();
  tray?.setToolTip(voice ? listeningTip() : "Skydive");
  disarm();
  busy = false;
  status(message);
  ui("busy", false);
  // Other apps need Escape too. Only take it while something is running.
  if (!numbers.active) globalShortcut.unregister("Escape");
  if (!voice) {
    ui("release");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 600000);
  }
}
// What was said and done, for as long as Skydive is open. Never on disk.
const memory = {};
// Only monitor physical input while a model is deciding what to do.
const cursor = () =>
  compositor ? driver.cursor() : screen.getCursorScreenPoint();
let monitor;
function disarm() {
  clearInterval(monitor);
  monitor = null;
}
function arm() {
  disarm();
  const moved = watchMovement(config.pointerMode);
  let reading = false;
  const id = (monitor = setInterval(
    async () => {
      if (reading) return;
      reading = true;
      let current;
      try {
        current = await cursor();
      } catch (e) {
        if (id === monitor) stop(e.message);
        return;
      } finally {
        reading = false;
      }
      if (id !== monitor) return;
      if (bar.isDestroyed()) return disarm();
      const jolt = moved(current);
      if (jolt || driver.typing() || bar.isFocused()) {
        traces.trace("takeover-wait", {
          mouse: jolt,
          keys: driver.typing(),
          bar: bar.isFocused(),
        });
        live?.interrupt();
        finish(tr("Paused · You took control"));
      }
    },
    driver.hypr ? 140 : 45,
  ));
}
let requestId = 0;
const requests = new Map();
ipcMain.on("board", (event, ...args) => board?.reply(event.sender, ...args));
ipcMain.on("result", (_, id, value, error) => requests.get(id)?.(value, error));
async function capture() {
  const output = await driver.monitor();
  const shot = await driver.screenshot(output.name);
  const img = driver.gnome
    ? nativeImage.createFromBitmap(shot.image, {
        width: shot.width,
        height: shot.height,
      })
    : nativeImage.createFromBuffer(shot);
  if (img.isEmpty()) throw Error("No screen image from the desktop.");
  return img;
}
async function media(kind, arg, limit = 25000) {
  if (driver.gnome && kind === "record") shared();
  if (compositor && kind !== "record") {
    let img = await capture();
    const { width, height } = img.getSize();
    if (kind === "crop") {
      const x = Math.floor((width * arg.x) / 1000),
        y = Math.floor((height * arg.y) / 1000);
      return img
        .crop({
          x,
          y,
          width: Math.max(1, Math.floor((width * arg.w) / 1000)),
          height: Math.max(1, Math.floor((height * arg.h) / 1000)),
        })
        .toDataURL();
    }
    if (Math.max(width, height) > 1440)
      img = img.resize(width >= height ? { width: 1440 } : { height: 1440 });
    return "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
  }
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Screen capture timed out."),
      limit,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
    ui("media", { id, kind, arg, fresh: driver.gnome && kind === "record" });
  });
}
// Skydive's own pointer, so the person keeps theirs.
let pointerTimer;
let ownOne;
function ownMouse() {
  if (process.platform !== "win32") return;
  const { OwnMouse, connect } = require("./own-mouse");
  return (ownOne ??= new OwnMouse({
    win: connect(),
    real: driver,
    cursor: () => screen.dipToScreenPoint(screen.getCursorScreenPoint()),
    show: showPointer,
  }));
}
function showPointer(p, action) {
  if (!overlay || overlay.isDestroyed()) return;
  const at = screen.screenToDipPoint(p);
  const b = primary().bounds;
  if (!overlay.isVisible()) {
    overlay.setBounds(b);
    overlay.showInactive();
  }
  overlay.webContents.send("mark", {
    action: "pointer",
    how: action,
    x: at.x - b.x,
    y: at.y - b.y,
  });
  clearTimeout(pointerTimer);
  pointerTimer = setTimeout(() => {
    if (overlay && !overlay.isDestroyed())
      overlay.webContents.send("mark", { action: "pointer", gone: true });
  }, 2500);
}
function mark(s) {
  if (!overlay || overlay.isDestroyed()) return;
  if (!overlay.isVisible()) overlay.setBounds(shared().bounds);
  overlay.showInactive();
  overlay.webContents.send("mark", s);
  clearTimeout(clearMarks);
  if (s.action !== "numbers") clearMarks = setTimeout(clearOverlay, 7000);
}
async function openProgram(name) {
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) throw Error("Could not open the " + name + " folder.");
    return;
  }
  if (linux) return driver.launch(name);
  if (process.platform === "win32" && windowsApps.includes(name))
    return openWindowsApp(name);
  const target = programs[name][mac ? 0 : 1];
  if (mac) await promisify(execFile)("/usr/bin/open", ["-a", target]);
  else if (target.endsWith(".exe"))
    await new Promise((resolve, reject) => {
      const child = require("node:child_process").spawn(target, [], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  else await shell.openExternal(target);
}
let executing;
async function act(steps, localOnly = false) {
  validate(steps);
  return runBatch(steps, localOnly);
}
// A workflow resolves names as the desktop changes. Keep ownership of the
// desktop and the expected pointer for the entire sequence, including waits.
async function runBatch(steps, localOnly, resolveStep) {
  if (executing === epoch || reviewing())
    throw Error("Paused · Another action is pending.");
  const token = (executing = epoch);
  try {
    return await execute(steps, localOnly, resolveStep);
  } finally {
    if (executing === token) executing = undefined;
  }
}
async function execute(steps, localOnly, resolveStep) {
  disarm();
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const { signal } = guard;
  const bounds = compositor ? await driver.monitor() : primary().bounds;
  const mode = pointerMode(config.pointerMode);
  let last = await cursor(),
    result = "";
  const check = async (reviewed = false) => {
    if (token !== epoch) throw Error("Cancelled");
    const current = await cursor();
    if (reviewed) last = current;
    if (token !== epoch) throw Error("Cancelled");
    if (
      movedDuringAction(mode, last, current) ||
      bar.isFocused() ||
      driver.typing()
    ) {
      traces.trace("takeover-act", {
        mouse: movedDuringAction(mode, last, current),
        keys: driver.typing(),
        bar: bar.isFocused(),
        last,
        current,
      });
      throw Error("Paused · You took control");
    }
    return current;
  };
  for (const [index, step] of steps.entries()) {
    let s = step;
    if (resolveStep) {
      await check();
      s = await resolveStep(step, check);
      await check();
      if (!s) continue;
      validate([s]);
    }
    const a = s.action;
    if (token !== epoch) throw Error("Cancelled");
    const pointerInput = a.includes("click") || a === "scroll";
    let observed;
    if (!["label", "line", "box", "open", "record"].includes(a))
      observed = await check();
    status(tr(a.replaceAll("_", " ") + "…"));
    // Approval may move the pointer. Preserve the original destination for
    // model clicks that omitted a position. Explicit built-in commands keep
    // their existing behavior, including the local scroll shortcut.
    if (!localOnly && a.includes("click") && s.x == null) {
      const x = ((last.x - bounds.x) * 1000) / bounds.width,
        y = ((last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the primary display.");
      s = { ...s, x, y };
    }
    traces.trace("step", { action: a, x: s.x, y: s.y, text: s.text });
    const before = localOnly
      ? {}
      : await guard.before(s, check, { requireReview: !!resolveStep });
    traces.trace("step-ready", { native: !!before.pressed });
    if (token !== epoch) throw Error("Cancelled");
    const verify = async () => {
      if (localOnly) return;
      if (token !== epoch) throw Error("Cancelled");
      const feedback = await guard.after(s, index < steps.length - 1);
      if (feedback) result = [result, feedback].filter(Boolean).join(" ");
    };
    if (before.pressed) {
      await delay(55);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (["label", "box", "line"].includes(a)) {
      mark(s);
      continue;
    }
    if (a === "copy_region") {
      const data = await media("crop", s);
      await check();
      const prefix = "data:image/png;base64,";
      if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
      const image = new Blob(
        [Buffer.from(data.slice(prefix.length), "base64")],
        {
          type: "image/png",
        },
      );
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
      continue;
    }
    if (a === "record") {
      const data = await media("record", s.seconds);
      if (token !== epoch) return;
      const file = path.join(
        app.getPath("videos"),
        "Opensky-" + Date.now() + ".webm",
      );
      await fs.promises.writeFile(file, Buffer.from(data));
      result = localOnly
        ? tr("Saved {file}", { file })
        : "Saved " + path.basename(file);
      continue;
    }
    if (a === "open") {
      const front = process.platform === "win32" && driver.active();
      await openProgram(s.text);
      if (!localOnly) {
        await delay(220);
        // Apps can take seconds to show a window. Wait before typing into it.
        if (process.platform === "win32") {
          const until = performance.now() + 4000;
          while (driver.active() === front && performance.now() < until) {
            await delay(100);
            if (token !== epoch) throw Error("Cancelled");
          }
          await delay(350);
        }
      }
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (a === "wait") {
      await delay(400);
      continue;
    }
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      throw Error("Allow Accessibility in Settings to control apps.");
    if (s.x != null && (a === "move" || pointerInput)) {
      const p = {
        x:
          bounds.x +
          Math.min(bounds.width - 1, Math.round((s.x * bounds.width) / 1000)),
        y:
          bounds.y +
          Math.min(bounds.height - 1, Math.round((s.y * bounds.height) / 1000)),
      };
      const start = last;
      const frames = config.slow ? 16 : 1;
      for (let i = 1; i <= frames; i++) {
        await check();
        last = {
          x: Math.round(start.x + ((p.x - start.x) * i) / frames),
          y: Math.round(start.y + ((p.y - start.y) * i) / frames),
        };
        await driver.move(
          mac || compositor ? last : screen.dipToScreenPoint(last),
        );
        if (frames > 1) await delay(12);
      }
      if (a.includes("click")) await delay(15);
      if (
        a.includes("click") ||
        (a === "scroll" && process.platform === "win32")
      )
        observed = await check();
    }
    if (pointerInput) {
      if (visibility.park(last)) {
        await delay(35);
        observed = await check();
      }
      if (process.platform === "win32")
        alignWindowsPointer(last, observed, screen, driver.move, mode);
    }
    if (a.includes("click")) {
      if (!localOnly) {
        await guard.recheck(before, s);
        const current = await check();
        if (process.platform === "win32")
          alignWindowsPointer(last, current, screen, driver.move, mode);
      }
      await driver.click(
        last,
        a === "right_click" ? "right" : "left",
        a === "double_click" ? 2 : 1,
      );
    }
    if (a === "scroll") {
      await check();
      await driver.scroll(s.dy);
    }
    if (a === "press") {
      // Otherwise our global stop shortcut intercepts Escape before it
      // reaches the active app (e.g. leaving a text box in Excalidraw).
      const sendEscape =
        s.text.trim().toLowerCase() === "escape" &&
        globalShortcut.isRegistered("Escape");
      if (sendEscape) globalShortcut.unregister("Escape");
      try {
        await driver.press(s.text);
      } finally {
        if (sendEscape && token === epoch && (busy || voice)) watchEscape();
      }
    }
    if (a === "type" && driver.gnome && !(await driver.typable(s.text)))
      // Terminals paste from the selection, other apps from the clipboard.
      await paste(s.text, {
        places: [clipboard, clipboard.selection],
        ClipboardItem,
        signal,
        beforeSend: async () => {
          await delay(60);
          await check();
        },
        send: async () => {
          await driver.paste();
          await delay(250);
        },
      });
    else if (a === "type" && process.platform === "win32")
      await typeWindowsText(s.text, driver, check, (ms) => {
        if (!localOnly && token === epoch) live?.typingPause?.(ms);
        return delay(ms);
      });
    else if (a === "type") {
      for (const chunk of linux && !driver.gnome
        ? [s.text]
        : s.text.match(/.{1,60}/gsu)) {
        await check();
        await driver.type(chunk);
        await delay(12);
      }
    }
    if (!localOnly) await delay(config.slow ? 250 : 55);
    await verify();
    if (guard.unverified) break;
  }
  return result;
}
function configured() {
  return Boolean(config.provider || availableKey(config, providerEnv));
}
function connect() {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  if (!configured())
    throw Error(
      tr(
        "Choose a connection in Settings and save before sharing your screen.",
      ),
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = apiKey();
  if (mode === "vercel" && !key)
    throw Error(tr("Add your Vercel AI Gateway API key in Settings."));
  if (mode === "deepseek" && !key)
    throw Error(tr("Add your DeepSeek API key in Settings."));
  if (mode === "openrouter" && !key)
    throw Error(tr("Add your OpenRouter API key in Settings."));
  if (mode === "trustedrouter" && !key)
    throw Error(tr("Add your TrustedRouter API key in Settings."));
  if (mode === "api" && !key)
    throw Error(
      tr("Add an OpenAI API key in Settings for voice and screen requests."),
    );
  const Client = {
    // Local speech and Windows controls together make the faster engine.
    chatgpt: !linux && config.localVoice ? Pilot : Subscription,
    api: Live,
    gemini: Gemini,
    routerlive: Gemini,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: OpenRouter,
    trustedrouter: TrustedRouter,
    vercel: Vercel,
    deepseek: DeepSeek,
    custom: CustomGateway,
  }[mode];
  // A new conversation starts with the first account that has use left.
  if (mode === "chatgpt") own?.choose();
  let settled;
  function prepare() {
    if (process.platform === "win32") {
      if (!unseen) {
        hideFromCapture(true);
        settled = delay(150);
      }
      return;
    }
    if (!reviewing() && visibility.park()) {
      tray.setToolTip(voice ? listeningTip() : tr("Opensky · Working"));
      settled = delay(55);
    }
  }
  return (live = new Client(key, {
    prepare,
    tr,
    provider: mode,
    model: modelSettings(config, providerEnv)[mode],
    ...(mode === "custom" ? { baseUrl: config.customBaseUrl } : {}),
    speed: config.speed,
    selected: (model) => ui("model", model),
    audioEnabled: !!config.routerAudio,
    localVoice: mode === "chatgpt" && !!config.localVoice,
    language: languageCode(config.language),
    preferences: [languageInstructions(config.language), config.preferences]
      .filter(Boolean)
      .join("\n"),
    cancel,
    shortcuts,
    workflow: (text) =>
      isWorkflow(text) ? runWorkflow(text, true) : undefined,
    observe: (frame, share = true) =>
      guard.observe(frame, share && config.shareControls === true),
    point: (text) => guard.point(text, config.language),
    partial: (text) => ui("partial", text),
    openSignIn: (url) => shell.openExternal(url),
    sheet: (options) => media("sheet", options),
    numbers: (text) => {
      const command = numberCommand(text, numbers.active, config.language);
      if (command !== undefined) return navigate(command);
      numbers.clear();
    },
    memory,
    prewarm: true,
    // Backup accounts, for when this one reaches its ChatGPT limit.
    accounts: {
      spent: (until) => {
        const next = own.spent(until);
        trayMenu();
        return next;
      },
      count: () => own.all.length,
      freeAt: () => own.freeAt(),
    },
    // Ends listening, and says so.
    sleep: () => stop("Not listening. Press the microphone to start again."),
    hands:
      !linux &&
      createHands({
        driver,
        screen,
        primary,
        clipboard: require("electron").clipboard,
        media,
        openExternal: (url) => shell.openExternal(url),
        openPath: (file) => shell.openPath(file),
        documents: () => app.getPath("documents"),
        stopRecording: () => ui("stopRecording"),
        ownEscape,
        record: async (seconds) => {
          const data = await media(
            "record",
            { seconds },
            seconds * 1000 + 25000,
          );
          const file = path.join(
            app.getPath("videos"),
            "Skydive " +
              new Date().toLocaleString("sv").replace(/:/g, ".") +
              ".webm",
          );
          await fs.promises.writeFile(file, Buffer.from(data));
          return file;
        },
        park: (point) => visibility.park(point),
        label: mark,
        board,
        ours: () => bar.isFocused() || (!mac && !driver.active()),
        own: ownMouse(),
      }),
    act: (steps, localOnly) =>
      act(steps, !!localOnly && !steps.some((s) => needsReview(s))),
    done: finish,
    preview: () => visibility?.restore(),
    error: (message) => {
      stop(message);
      if (
        mode === "chatgpt" &&
        /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
          message,
        )
      )
        ui("reconnect");
    },
    status: (text) => {
      busy = true;
      ui("busy", true);
      watchEscape();
      status(text);
    },
    frame: async (background = false) => {
      const token = epoch;
      // Keep the sharing indicator and Stop button visible between commands.
      if (background !== true) prepare();
      await settled;
      if (token !== epoch || reviewing()) return "";
      const count = reviewCount();
      const frame =
        (background !== true && guard.takeFrame()) || (await media("frame"));
      return token === epoch && count === reviewCount() && !reviewing()
        ? frame
        : "";
    },
    arm,
  }));
}
ipcMain.handle("settings", settings);
setupHandler("localModels", (_, id) => discover(id));
setupHandler("localSetup", () => localSetup());
function whisperMessage(error) {
  if (!(error instanceof WhisperUnavailable)) throw error;
  return tr(error.text, { url: endpoint("whisper") });
}
setupHandler("checkWhisper", () =>
  ready("whisper").then(() => null, whisperMessage),
);
setupHandler("localGuide", (_, section) =>
  shell.openExternal(
    "https://github.com/saadkamal/opensky/blob/main/docs/local.md" +
      (section === "whisper" ? "#add-voice-with-whisper" : ""),
  ),
);
setupHandler("getKey", (_, id) => {
  if (id === "vercel")
    return shell.openExternal(
      "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
    );
  if (id === "deepseek")
    return shell.openExternal("https://platform.deepseek.com/api_keys");
  if (id === "gemini")
    return shell.openExternal("https://aistudio.google.com/apikey");
  if (id === "routerlive" || id === "openrouter")
    return shell.openExternal("https://openrouter.ai/settings/keys");
  if (id === "trustedrouter")
    return shell.openExternal("https://trustedrouter.com/console/api-keys");
  if (id === "api")
    return shell.openExternal("https://platform.openai.com/api-keys");
});
setupHandler("save", (_, prefs) => {
  const next = saveConfig(config, prefs, safeStorage, providerEnv);
  if (prefs.provider === "openrouter") {
    const entry = routerList?.find((m) => m.id === prefs.model);
    next.routerAudio = entry?.audio ?? prefs.model === defaults.openrouter;
    if (!next.routerAudio) next.autoListen = false;
  }
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  stop();
  return settings();
});
ipcMain.on("resize", (event, height, settings) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    !Number.isFinite(height) ||
    typeof settings !== "boolean"
  )
    return;
  showingSettings = settings;
  position(height);
});
// Resting Skydive is a half bubble at the top middle of the screen. The bar
// says when to rest (rest.js); main swaps the two windows.
let bubble,
  resting,
  docked = false,
  lastRest,
  restTimer,
  foldTimer;
// Long enough for the bar to shrink into the bubble (style.css).
const foldTime = 220;
// A short wait lets a message that follows a stop keep the bar open.
function dock(now = false, force = false) {
  clearTimeout(restTimer);
  if (!now) {
    restTimer = setTimeout(() => dock(true), 300);
    return;
  }
  if (docked || !bubble || bubble.isDestroyed() || !bar || bar.isDestroyed())
    return;
  if (!force && (voice || busy || reviewing() || showingSettings)) return;
  docked = true;
  traces.trace("dock", { force });
  if (visibility) visibility.parked = false;
  const fold = bar.isVisible();
  if (fold) ui("fold");
  clearTimeout(foldTimer);
  foldTimer = setTimeout(
    () => {
      if (!docked || bar.isDestroyed()) return;
      bar.hide();
      resting.show();
    },
    fold ? foldTime : 0,
  );
}
function undock() {
  clearTimeout(restTimer);
  if (!docked) return false;
  docked = false;
  clearTimeout(foldTimer);
  resting?.hide(true);
  return true;
}
function hideBar() {
  if (bubble && !bubble.isDestroyed()) dock(true, true);
  else if (bar && !bar.isDestroyed()) bar.hide();
}
ipcMain.on("rest", (event, rest) => {
  if (!bar || bar.isDestroyed() || event.sender !== bar.webContents) return;
  lastRest = rest === true;
  if (!bubble) return;
  if (lastRest) return dock();
  clearTimeout(restTimer);
  if (undock()) {
    bar.showInactive();
    ui("open");
  }
});
// A click on the bubble opens the bar and starts voice, and leaves the focus
// with the app the user was in. Main sees the press itself on Windows; the
// page reports it too, and whichever comes first opens.
ipcMain.on("open", (event) => {
  if (!bubble || bubble.isDestroyed() || event.sender !== bubble.webContents)
    return;
  openFromBubble("page");
});
function openFromBubble(from) {
  if (!docked || !bar || bar.isDestroyed()) return;
  traces.trace("open", { from });
  undock();
  previous = driver.active?.();
  if (visibility) visibility.parked = false;
  bar.showInactive();
  ui("open");
  ui("listen");
}

ipcMain.on("stop", (_, from) =>
  stop("", typeof from === "string" ? from.slice(0, 120) : "bar"),
);
ipcMain.on("quit", (event) => {
  if (event.sender === bar?.webContents) app.quit();
});
ipcMain.on("hide", () => {
  stop("", "escape");
  hideBar();
});
ipcMain.on("mic", (_, name, silent) => {
  traces.trace("mic", { name, silent });
  if (!voice || busy) return;
  status(
    silent
      ? "No sound from your headset mic. Check it's on and unmuted."
      : tr("Listening…"),
  );
});
ipcMain.on("audio", (_, bytes) => {
  if (voice && !reviewing()) live?.audio(bytes);
});
ipcMain.handle("voice", async (_, automatic = false) => {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  const requested = epoch;
  if (
    ([
      "studio",
      "ollama",
      "trustedrouter",
      "vercel",
      "deepseek",
      "custom",
    ].includes(provider()) ||
      (provider() === "chatgpt" && config.localVoice)) &&
    !whisperLanguage(config.language)
  )
    throw Error(
      "Whisper cannot transcribe this language. Use text or change your connection or language.",
    );
  if (provider() === "api" && !apiKey())
    throw Error("Add an OpenAI API key in Settings first.");
  if (mac)
    await requestMicrophone(
      systemPreferences,
      automatic ? null : openMicrophone,
    );
  if (requested !== epoch) return;
  let client;
  try {
    client = connect();
  } catch (e) {
    if (provider() === "chatgpt") ui("reconnect");
    throw e;
  }
  if (requested !== epoch) return;
  if (!client.speech?.recognize) numbers.clear();
  if (client.voiceReady) {
    watchEscape();
    ui("busy", true);
    status(
      provider() === "chatgpt" && !config.localVoice
        ? tr("Connecting to ChatGPT…")
        : liveModels[provider()]
          ? tr("Connecting to Gemini Live…")
          : provider() === "openrouter"
            ? tr("Preparing OpenRouter…")
            : provider() === "minicpm"
              ? tr("Loading MiniCPM Live…")
              : tr("Checking local Whisper…"),
    );
    try {
      await client.voiceReady();
    } catch (error) {
      if (requested !== epoch) return;
      const message = whisperMessage(error);
      stop();
      ui("whisperUnavailable", message);
      return;
    }
  }
  if (requested !== epoch) return;
  const target = previous;
  try {
    await release();
  } catch (e) {
    // Stop closes the GNOME session that release() was waiting for.
    if (requested === epoch) throw e;
  }
  if (requested !== epoch) return;
  // Windows can leave the bar focused after blur and SetForegroundWindow.
  // Yield once before listening; a later refocus must still interrupt the turn.
  if (
    process.platform === "win32" &&
    !bar.isDestroyed() &&
    bar.isVisible() &&
    bar.isFocused()
  ) {
    bar.hide();
    if (requested !== epoch || bar.isDestroyed()) return;
    bar.showInactive();
    if (!target || bar.isFocused() || driver.active() !== target) {
      stop(tr("Paused · Focus the intended window and try voice again."));
      return;
    }
  }
  voice = true;
  ui("busy", false);
  tray.setToolTip(listeningTip());
  watchEscape();
  status(tr("Listening…"));
  return {
    capture: !compositor,
    rate: client.rate || 24000,
    mic: config.mic || "",
  };
});
// Prepare the local CLI during typing. No microphone, frames or prompt are sent.
ipcMain.on("warm", () => {
  if (
    waylandOnly ||
    !configured() ||
    provider() !== "chatgpt" ||
    live ||
    busy ||
    voice
  )
    return;
  try {
    const candidate = connect();
    const report = candidate.error;
    candidate.error = (message) => {
      if (busy || voice) report(message);
      else if (live === candidate) {
        live = null;
        if (
          /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
            message,
          )
        )
          ui("reconnect");
      }
    };
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 600000);
  } catch (e) {
    if (/Codex CLI/.test(e.message)) ui("reconnect");
  }
});
function runWorkflow(input, voice) {
  shortcuts.reset();
  numbers.clear();
  return workflow(input, {
    directory: app.getPath("userData"),
    voice,
    guard,
    run: (steps, resolveStep) => {
      // The bar can retain focus on Windows when no other window is open.
      // Pure labels use the same validated path as a direct overlay command.
      // Even one non-label step requires takeover checks from the start.
      if (steps.every((step) => step.action === "label")) return act(steps);
      return runBatch(steps, false, resolveStep);
    },
  }).catch((error) => error.message);
}
// Only direct bar submissions can run these commands. Never fall through
// to model requests, numbered controls or the normal desktop driver.
async function waylandCommand(event, input) {
  if (!bar?.isFocused() || event.sender !== bar.webContents) return;
  const step = shortcuts.match(input, config.language);
  if (!["scroll", "copy_region", "open", "label"].includes(step?.action))
    return status(tr(localOnlyMessage));
  cancel();
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    validate([step]);
    if (step.action === "open" || step.action === "label") {
      bar.hide();
      if (step.action === "open") await openProgram(step.text);
      else mark(step);
    } else {
      if (previous?.error) throw previous.error;
      if (!previous) throw Error("Focus a window before opening Opensky.");
      await wayland.send(step, previous, guard.signal, () => {
        if (!bar.isFocused() || !previous)
          throw Error("Paused · The target changed. Ask again.");
        bar.hide();
      });
    }
    if (token !== epoch) return;
    shortcuts.completed(step);
    finish(tr(step.action === "copy_region" ? "Screenshot copied" : "Done"));
  } catch (e) {
    if (token === epoch) stop(tr(e.message));
  }
}
async function waitInputRelease(token) {
  const origin = screen.getCursorScreenPoint();
  const window = driver.active?.();
  await driver.waitForEnterRelease({
    signal: guard.signal,
    interrupted: () =>
      token !== epoch ||
      bar?.isDestroyed() ||
      bar?.isFocused() ||
      !window ||
      driver.active?.() !== window ||
      movedDuringAction(
        config.pointerMode,
        origin,
        screen.getCursorScreenPoint(),
      ),
  });
}
ipcMain.on("command", async (event, input) => {
  if (!input.trim()) return;
  traces.trace("typed", { text: input });
  if (waylandOnly) return waylandCommand(event, input);
  const command = numberCommand(input, numbers.active, config.language);
  if (command === undefined) numbers.clear();
  let step =
    command === undefined
      ? shortcuts.match(input, config.language)
      : { action: "numbers", command };
  if (
    !linux &&
    provider() === "chatgpt" &&
    config.localVoice &&
    step?.action === "open"
  )
    step = undefined;
  const target = !step && pointTarget(input, config.language);
  const saved = isWorkflow(input);
  if (!saved && !step && !configured() && !target) {
    ui("setup", input);
    return;
  }
  if (live) live.interrupt();
  else cancel();
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    // Only grant a release window to Enter already held at submission.
    // A button submit or a later keypress must use the normal input guard.
    const enterHeld = driver.enterHeld?.();
    // Wayland has no local control map. Don't open GNOME's screen-sharing
    // dialog just to report that a number command has no matching control.
    if (command === undefined || !compositor) await release();
    if (token !== epoch) return;
    if (enterHeld) {
      await waitInputRelease(token);
      if (token !== epoch) return;
    }

    if (saved) {
      await delay(35);
      if (token !== epoch) return;
      const { signal } = guard;
      const result = await runWorkflow(input, false);
      if (token === epoch && !signal.aborted) finish(result);
    } else if (step) {
      if (!["label", "open", "record"].includes(step.action)) await delay(35);
      if (token !== epoch) return;
      const result =
        step.action === "numbers"
          ? await navigate(step.command)
          : await act([step], true);
      if (token === epoch) {
        shortcuts.completed(step);
        finish(result || tr("Done"));
      }
    } else {
      if (target) {
        arm();
        status(tr("Looking…"));
      }
      if (await guard.point(input, config.language)) {
        if (token === epoch) finish(tr("Marked"));
        return;
      }
      if (token !== epoch) return;
      if (!configured()) {
        finish(tr("Couldn’t match a control in the active window."));
        ui("setup", input);
        return;
      }
      const client = connect();
      const request = client.ask(input);
      // Realtime starts its own epoch synchronously inside ask().
      const requestEpoch = epoch;
      await request.catch((e) => {
        if (requestEpoch === epoch) client.fail(e.message);
      });
    }
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
});
function windowFor(file, options) {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function cleanup() {
  numbers.clear();
  guard.reset();
  epoch++;
  disarm();
  stopActiveWatch?.();
  stopActiveWatch = null;
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  clearTimeout(clearMarks);
  updates.schedule(false);
  driver.close?.();
  board?.close();
  speechServer.stop();
  closeLabelWorker();
  live?.close();
  live = null;
  auth?.close();
  auth = null;
}
if (relaunch) {
  app.relaunch({
    // An AppImage unmounts its own executable when it exits.
    execPath: process.env.APPIMAGE || process.execPath,
    args: [...process.argv.slice(1), "--ozone-platform=x11"],
  });
  app.exit();
} else if (
  !app.requestSingleInstanceLock({ waylandOnly }) ||
  process.argv.includes("--stop")
)
  app.quit();
else
  app.whenReady().then(() => {
    startedAtLogin = login.launchedAtLogin();
    locale = language(app.getPreferredSystemLanguages()[0] || app.getLocale());
    configPath = path.join(app.getPath("userData"), "preferences.json");
    own = new (require("./own-account").OwnAccount)(app.getPath("userData"));
    own.apply();
    // What people say stays out of files in the shared app.
    if (!app.isPackaged)
      traces.open(path.join(app.getPath("userData"), "trace.jsonl"));
    speechServer.start().catch(() => {});
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      systemPreferences.isTrustedAccessibilityClient(true);
    if (!linux) setTimeout(() => new (require("./desk").Desk)().apps(), 2000);
    if (driver.gnome) {
      const file = path.join(app.getPath("userData"), "gnome-session");
      driver.portal.token = {
        load: () => {
          try {
            return fs.readFileSync(file, "utf8");
          } catch {
            return null;
          }
        },
        save: (token) => fs.writeFileSync(file, token, { mode: 0o600 }),
      };
      // GNOME has its own stop button. Stop listening too, not just sharing.
      driver.portal.ended = (message) => {
        if (busy || voice) stop(message);
      };
    }
    if (!linux) config = { ...require("./defaults") };
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object")
          config = waylandOnly ? { language: saved.language } : saved;
      } catch {
        console.warn("Could not read preferences. Using defaults.");
      }
    }
    session.defaultSession.setDisplayMediaRequestHandler(
      async (req, callback) => {
        if (
          waylandOnly ||
          ![bar.webContents.mainFrame, board.frame].includes(req.frame)
        )
          return callback({});
        // Following a moving thing reads the screen on this PC only and goes
        // on between voice sessions.
        const local = req.frame === board.frame;
        const token = shareEpoch;
        const selected = driver.gnome && driver.portal.bounds;
        if (driver.gnome && !selected) return callback({});
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: { width: 0, height: 0 },
          });
          if (!local && token !== shareEpoch) return callback({});
          if (driver.gnome) {
            const source =
              selected === driver.portal.bounds &&
              portalSource(sources, screen.getAllDisplays(), selected);
            return callback(source ? { video: source } : {});
          }
          const video =
            sources.find((s) => s.display_id === String(primary().id)) ||
            (sources.length === 1 ? sources[0] : null);
          callback(video ? { video } : {});
        } catch {
          callback({});
        }
      },
    );
    // GNOME forgets skipTaskbar when a window hides, then announces that it
    // “is ready” each time it returns. A toolbar never gets that notification.
    const type = driver.gnome ? { type: "toolbar" } : {};
    board = new Board({
      create: () =>
        windowFor("board", {
          focusable: false,
          ...type,
          ...primary().bounds,
        }),
      capture: (win, hidden) => win.setContentProtection(hidden),
      changed: () => {
        if (!bar.isDestroyed() && bar.isVisible()) bar.moveTop();
      },
    });
    overlay = windowFor("overlay", {
      focusable: false,
      ...type,
      ...primary().bounds,
    });
    overlay.setIgnoreMouseEvents(true);
    // It must not cover what the model is looking at.
    if (process.platform === "win32") overlay.setContentProtection(true);
    bar = windowFor("bar", {
      ...compact,
      ...(mac ? { type: "panel" } : type),
    });
    // On Windows "floating" tucks a window behind the taskbar, and one shown
    // without focus then sits under other apps. Both open that way now.
    if (process.platform === "win32") bar.setAlwaysOnTop(true, "screen-saver");
    // The bar is never left folded when it shows again.
    bar.on("show", () => ui("unfold"));
    if (!linux && !waylandOnly) {
      bubble = windowFor("bubble", {
        focusable: false,
        width: 104,
        height: 54,
      });
      resting = new BubbleWindow(bubble, {
        screen,
        area: () => primary().workArea,
        button:
          process.platform === "win32"
            ? () => require("./own-mouse").connect().key(1)
            : undefined,
        onPress: openFromBubble,
      });
      resting.place();
      if (process.platform === "win32")
        bubble.setAlwaysOnTop(true, "screen-saver");
      // Never in a screenshot the model looks at.
      if (process.platform === "win32") bubble.setContentProtection(true);
    }
    visibility = new Visibility(bar);
    if (waylandOnly)
      bar.on("blur", () => {
        previous = undefined;
      });
    bar.setBounds(layout.place(primary().workArea, null, compact.height));
    if (process.platform === "win32")
      stopActiveWatch = watchActiveWindow(bar, () => {
        previous = driver.active();
      });
    const toggle = () => {
      if (bar.isFocused()) {
        stop();
        hideBar();
      } else show();
    };
    // XWayland only sees keys while one of its own windows has focus, so a
    // shortcut registered here would look set up and then do nothing.
    bindShortcut = (keys) => {
      const taken = shortcutKeys;
      if (taken) globalShortcut.unregister(taken);
      for (const one of [keys, taken, "Control+Space", "Alt+Space"])
        if (one && globalShortcut.register(one, toggle)) {
          shortcutKeys = one;
          return (shortcut = one
            .replace(/CommandOrControl|Control/, "Ctrl")
            .replaceAll("+", " + "));
        }
      shortcutKeys = null;
      return (shortcut = tr("Tray only"));
    };
    shortcut =
      driver.gnome || waylandOnly
        ? tr("Tray only")
        : bindShortcut(goodShortcut(config.shortcut));
    tray = new Tray(logo("idle"));
    mood = "idle";
    tray.setToolTip("Skydive");
    trayMenu = () =>
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: tr("Show Opensky"), icon: logo("open"), click: show },
          { label: tr("Stop"), click: () => stop() },
          { label: "Remove pictures and drawings", click: () => board.close() },
          {
            label: tr("Check for Updates…"),
            visible: false,
            click: () => updates.check(),
          },
          { type: "separator" },
          {
            label: "Use a different ChatGPT account…",
            visible: !linux,
            click: () => changeAccount(),
          },
          {
            label: "Add a backup ChatGPT account…",
            visible: !linux,
            click: () => changeAccount(true),
          },
          {
            label: "Use the ChatGPT app's account again",
            visible: !!own.home,
            click: () => {
              stop();
              own.share();
              trayMenu();
            },
          },
          { type: "separator" },
          { label: tr("Quit Opensky"), click: () => app.quit() },
        ]),
      );
    trayMenu();
    tray.on("click", show);
    // Updates would come from the original Opensky and replace this version.
    // macOS activates the app on its first launch. That must not reveal a
    // login start; a later Dock click still opens the bar.
    app.on("activate", () => {
      if (!startedAtLogin || barReady) show();
    });
    app.on("second-instance", (_, argv, _cwd, data) => {
      if (argv.includes("--stop")) {
        stop();
        hideBar();
      } else if (
        !argv.includes(LOGIN_FLAG) &&
        Boolean(data?.waylandOnly) === waylandOnly
      )
        show();
    });
    function displayChanged() {
      if (bar.isDestroyed()) return;
      if (busy || reviewing() || numbers.active || numberedEpoch === epoch)
        stop(tr("Display changed. Ask again."));
      position();
      resting?.place();
    }
    screen.on("display-metrics-changed", displayChanged);
    screen.on("display-removed", displayChanged);
    if (waylandOnly) screen.on("display-added", displayChanged);
    // A login launch waits in the tray; the shortcut and tray menu still work.
    bar.once("ready-to-show", () => {
      barReady = true;
      if (bubble && lastRest !== false) dock(true);
      else if (!startedAtLogin) visibility.showOnReady(show, voice);
    });
    bar.on("closed", () => {
      cleanup();
      app.quit();
    });
  });
app.on("will-quit", () => {
  cleanup();
  globalShortcut.unregisterAll();
});
