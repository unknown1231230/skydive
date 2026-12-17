// The Windows engine for a ChatGPT sign-in. The model picks numbered controls
// read from Windows. Pixels are only a fallback. Mistakes go back to the model.
const { tmpdir } = require("node:os");
const { Server, navigation } = require("./codex");
const { Speech } = require("./speech");
const { Desk } = require("./desk");
const { LocalCommands, validate } = require("./commands");
const { ready, transcribe } = require("./local-services");
const { size } = require("./pixels");
const {
  quick,
  plain,
  stopWords,
  unfinished,
  letter,
  choices,
  correction,
  windowPlan,
  removal,
} = require("./quick");
const { instructions, tool } = require("./pilot-prompt");
const { trace } = require("./trace");
const speech = require("./speech-server");
const { Watcher } = require("./watch");

// Keep the user's own Codex plugins, hooks and notes out of these requests.
const flags = [
  "features.plugins=false",
  "features.hooks=false",
  "features.multi_agent=false",
  "features.image_generation=false",
  "project_doc_max_bytes=0",
  "mcp_servers={}",
  'history.persistence="none"',
].flatMap((flag) => ["-c", flag]);

const rank = {
  button: 0,
  link: 0,
  tab: 0,
  menuitem: 0,
  checkbox: 0,
  radio: 0,
  textbox: 0,
  combobox: 1,
  slider: 1,
  password: 1,
  item: 2,
  icon: 2,
  document: 3,
};
const middle = (i) => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });
const within = (p, b) =>
  p.x >= b.x && p.y >= b.y && p.x < b.x + b.w && p.y < b.y + b.h;

// Turn the raw desktop reading into numbered rows in screenshot pixels.
function describe(desk, image, bounds) {
  const items = [];
  const display = {
    x: bounds.x,
    y: bounds.y,
    w: bounds.width,
    h: bounds.height,
  };
  const front = desk?.windows.findIndex((w) => w.front) ?? -1;
  // An open menu is what matters most, and apps list it last.
  const order = ([role, , , , , , win]) =>
    desk.windows[win]?.menu
      ? 3
      : win !== front
        ? 0
        : role === "menuitem"
          ? 2
          : 1;
  const rows = [...(desk?.items || [])].sort((a, b) => order(b) - order(a));
  for (const [role, name, x, y, w, h, win, focus] of rows) {
    const c = middle({ x, y, w, h });
    if (!within(c, display)) continue;
    const same = items.find((i) => {
      const m = middle(i);
      return (
        i.name === name &&
        i.win === win &&
        Math.abs(m.x - c.x) < 8 &&
        Math.abs(m.y - c.y) < 8
      );
    });
    if (same) {
      if (rank[role] < rank[same.role]) same.role = role;
    } else items.push({ role, name, x, y, w, h, win, focus });
  }
  items.forEach((i, n) => (i.id = n + 1));
  const lines = [`Screenshot: ${image.w}x${image.h} pixels.`];
  if (!desk) {
    lines.push("No control list this time. Use x and y.");
    return { items, text: lines.join("\n") };
  }
  const windows = desk.windows
    .filter((w) => !w.menu)
    .map((w) => {
      const x = (v) => Math.round(((v - bounds.x) * image.w) / bounds.width);
      const y = (v) => Math.round(((v - bounds.y) * image.h) / bounds.height);
      const [l, t, r, b] = w.box || [];
      const at = w.min || !w.box ? "" : ` at ${x(l)},${y(t)}-${x(r)},${y(b)}`;
      return `${w.app} ${JSON.stringify(w.title)}${w.front ? " (front)" : ""}${w.min ? " (minimized)" : at}`;
    });
  lines.push("Windows, front to back: " + windows.join("; "));
  let win;
  for (const i of items) {
    if (i.win !== win)
      lines.push(
        (win = i.win) < 0
          ? "Icons on the desktop:"
          : `${desk.windows[win].menu ? "Open menu" : "Controls"} in ${desk.windows[win].app}:`,
      );
    const p = target(i, items);
    const x = Math.round(((p.x - bounds.x) * image.w) / bounds.width);
    const y = Math.round(((p.y - bounds.y) * image.h) / bounds.height);
    lines.push(
      `${i.id} ${i.role} ${JSON.stringify(i.name)} ${x},${y}${i.focus ? " (has keyboard focus)" : ""}`,
    );
  }
  return { items, text: lines.join("\n") };
}
// A row can contain its own Play button. Pick a spot that isn't another control.
function target(item, items) {
  const inside = items.filter(
    (i) =>
      i !== item &&
      i.win === item.win &&
      i.w * i.h < item.w * item.h * 0.8 &&
      i.x >= item.x - 1 &&
      i.y >= item.y - 1 &&
      i.x + i.w <= item.x + item.w + 1 &&
      i.y + i.h <= item.y + item.h + 1,
  );
  for (const [a, b] of [
    [0.5, 0.5],
    [0.65, 0.5],
    [0.35, 0.5],
    [0.85, 0.5],
    [0.5, 0.2],
    [0.5, 0.85],
    [0.15, 0.5],
  ]) {
    const p = {
      x: Math.round(item.x + item.w * a),
      y: Math.round(item.y + item.h * b),
    };
    if (!inside.some((i) => within(p, i))) return p;
  }
  const { x, y } = middle(item);
  return { x: Math.round(x), y: Math.round(y) };
}

const players = /spotify|music|vlc|youtube|soundcloud|netflix|media player/i;
// The model sometimes copies the whole line: link "Sign up" 420,300.
const noise = /^(?:(?:m+|h+m+|u+h+|u+m+|a+h+|o+h+|ahem|er+m*)(?: |$))+$/;
const filler = new RegExp(
  noise.source +
    "|^(?:and|so|well|like|okay|ok|right|yeah|that's it|that's all|there you go)$",
);
const plainName = (s) =>
  String(s ?? "")
    .replace(/^\s*(?:\d+\s+)?[a-z]+\s+"(.+)"[\s\d,]*$/i, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// How well a control's name fits what the model called it.
function fit(name, called) {
  const n = plainName(name);
  if (!n || !called) return 0;
  if (n === called) return 4;
  if (n.startsWith(called + " ")) return 3;
  if (called.length > 2 && ` ${n} `.includes(` ${called} `)) return 2;
  if (called.length > 3 && n.length > 3 && called.startsWith(n)) return 2;
  return called.length > 3 && n.includes(called) ? 1 : 0;
}
// Things that can't be taken back, and the words that ask for them.
const final = [
  [
    "send",
    /^send\b(?! feedback)/i,
    /\b(?:send|sent|reply|respond|answer|forward|tell|text|ask|say|thank|write (?:to|back)|message (?:him|her|them|my))\b/,
  ],
  [
    "delete",
    /^(?:permanently )?(?:delete|discard|erase)\b|^(?:empty|move to) (?:the )?(?:recycle )?(?:trash|bin)\b/i,
    /\b(?:delete|discard|erase|remove|trash|bin|clear|empty|get rid|throw)\b/,
  ],
  [
    "throw away what isn't saved",
    /^(?:don['’]?t save|discard(?: changes)?|close without saving)\b/i,
    /\b(?:sav(?:e|ing)|discard|throw|nope?|anyway)\b/,
  ],
  [
    "buy",
    /^(?:buy|purchase|pay|place (?:your )?order|complete (?:purchase|order)|check ?out|confirm (?:purchase|order|payment))\b/i,
    /\b(?:buy|purchase|order|pay|check ?out)\b/,
  ],
  [
    "submit",
    /^(?:submit|turn in|hand in)\b(?! search)/i,
    /\b(?:submit|turn (?:it |this )?in|hand (?:it |this )?in)\b/,
  ],
  [
    "post",
    /^(?:post|publish|tweet)(?: now)?$/i,
    /\b(?:post|publish|tweet|upload|share)\b/,
  ],
];
const agreed =
  /^(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|go ahead|do it|confirm|please do|send it|that's right)\b/;
const gaveUp = (text) =>
  !text.includes("?") &&
  // Asking before something is sent, bought or deleted is right.
  !/\b(?:confirm|say yes|go ahead|are you sure|before i|ready to|permission|approve|sign in|log in|password)\b/i.test(
    text,
  ) &&
  (/(?:^|[.!:;,—-]\s*|\b(?:please|you can|you need to|you'll need to|you should|now) )(?:click|press|tap|select|choose|say|try)\b/i.test(
    text,
  ) ||
    /\b(?:couldn['’]?t|could not|can['’]?t|cannot|unable to|wasn['’]?t able|didn['’]?t (?:work|change|open|visibly|select|move))\b/i.test(
      text,
    ));
// It acted, and then said that something is missing, wrong or still to come.
const incomplete = (text) =>
  !text.includes("?") &&
  (gaveUp(text) ||
    /n['’]t\b|\b(?:not|yet|unable|failed|wrong|instead|still (?:need|have|has|missing|to)|next i|i['’]ll|i will|i['’]m (?:going|about)|let me|trying)\b/i.test(
      text,
    ));
// "I don't see it" before it searched or scrolled.
const unseen = (text) =>
  /\b(?:(?:do|did|could|can)(?:n['’]?t| not)|cannot|not|no)\b.{0,24}\b(?:see|find|found|confirm|tell (?:if|whether|which)|visible|listed|in the list|on screen|by that name|with that name|called)\b/i.test(
    text,
  );
// "Sent hi to Sam", but not "Leo replied that...", and only if asked to send.
const saysSent = (text, said) =>
  /^(?:(?:done|ok|okay)[.,!:]? )?(?:i(?:['’]ve| have)? )?(?:sent|messaged|replied|texted)\b|\b(?:message|reply|it) (?:was |is |has been )?sent\b/i.test(
    text,
  ) &&
  !text.includes("?") &&
  /\b(?:send|text|message|dm|reply|respond|answer|tell|ask|say|write)\b/i.test(
    said,
  );
const question =
  /\?\s*$|^(?:is|are|was|were|do|does|did|am|has|have|what|whats|who|where|when|why|how|which|should|any)\b/i;
const nothing =
  /^(?:$|nothing|none|no\b|done|all done|complete|n\/?a\b|empty|[-–—.]+$)/i;
const sends = (s) =>
  (s.do === "type" && s.enter) ||
  (s.do === "press" && /enter|return/i.test(s.text || "")) ||
  (/click$/.test(s.do) &&
    /\b(?:send|reply|post)\b/i.test(s.on || s.name || ""));
const asks =
  /^(?:yes|no|ok|okay|cancel|confirm|not now|discard|don['’]t save|save|leave|stay|continue|keep|close (?:all|tabs?|anyway|window))$/i;
// These check for themselves that they worked. A click or a key doesn't.
const sure = new Set([
  "play",
  "queue",
  "media",
  "open",
  "close",
  "go",
  "window",
  "arrange",
  "point",
  "show",
  "hide",
  "watch",
  "remember",
  "next_unanswered",
]);
const { run } = require("./shell");
const { matchWindow } = require("./hands");
class Stopped extends Error {}
const mac = process.platform === "darwin";
const mediaKey = /^(?:playpause|nexttrack|prevtrack|volume(?:up|down|mute))$/;
const known = new Set(
  tool.inputSchema.properties.steps.items.properties.do.enum,
);
// Models sometimes put the action or the app in the wrong field. Read what
// they meant instead of failing.
function repair(step) {
  if (!step || typeof step !== "object") return {};
  const { app, ...rest } = step;
  if (!known.has(rest.do)) {
    const verb = [app, step.action, step.type].find((v) => known.has(v));
    if (verb) rest.do = verb;
  } else if (typeof app === "string" && app && !known.has(app)) {
    if (rest.do === "wait") return { do: "open", text: app };
    if (rest.do === "open" && !rest.text) rest.text = app;
    // Media and volume keys work from anywhere, so leave the windows alone.
    if (
      ["press", "type", "scroll"].includes(rest.do) &&
      rest.id == null &&
      !(rest.do === "press" && /track|play|media|volume/i.test(rest.text || ""))
    )
      rest.within = app;
  }
  return rest;
}
// Typing an address after selecting the address bar replaces the page the
// user has open. go opens a new tab instead.
function address(steps, request = "") {
  if (/\b(?:this|same|current) (?:tab|page)\b/i.test(request)) return steps;
  const out = [];
  for (const step of steps) {
    const bar = out.at(-1);
    const url = String(step.text || "").trim();
    if (
      step.do === "type" &&
      bar?.do === "press" &&
      /^(?:(?:ctrl|cmd|command|primary) ?\+ ?[lt]|alt ?\+ ?d|f6)$/i.test(
        String(bar.text).trim(),
      ) &&
      /^(?:https:\/\/\S+|(?:[\w-]+\.)+(?:com|org|net|io|gov|edu|tv|co|ai|app|dev)(?:\/\S*)?)$/i.test(
        url,
      )
    ) {
      out.pop();
      out.push({
        do: "go",
        text: /^https:/i.test(url) ? url : "https://" + url,
      });
      continue;
    }
    // The address is already on its way. A separate Enter would hit the page.
    if (
      step.do === "press" &&
      /^(?:alt ?\+ ?)?enter$/i.test(url) &&
      bar?.do === "go" &&
      steps.length > out.length
    )
      continue;
    out.push(step);
  }
  return out;
}
const progress = {
  click: "Clicking…",
  type: "Typing…",
  open: "Opening…",
  close: "Closing…",
  run: "Running a command…",
  go: "Opening…",
  scroll: "Scrolling…",
  show: "Drawing…",
  drag: "Dragging…",
  window: "Moving…",
  arrange: "Moving…",
  watch: "Watching…",
};

class Pilot {
  constructor(
    _,
    callbacks,
    { Transport = Server, desk = new Desk(), effort } = {},
  ) {
    Object.assign(this, callbacks);
    this.desk = desk;
    this.effort = effort;
    this.generation = 0;
    this.rate = 16000;
    this.recent = [];
    // What the user wants done from now on. Forgotten when Skydive closes.
    this.rules = new Map();
    // Songs heard this session, newest last, and playlists seen in Spotify.
    this.heard = [];
    this.lists = [];
    this.shortcuts ??= new LocalCommands();
    this.server = new Transport(flags);
    this.server.onError = (message) => this.fail(message);
    this.server.onEvent = (msg) =>
      this.receive(msg).catch((e) => this.failTurn(e));
    this.watcher = new Watcher({
      server: this.server,
      model: () => this.modelId,
      sheet: (options) => this.sheet(options),
      happened: (job) => this.happened(job),
      ended: (job, why) => !this.turn && this.done(why),
    });
    this.speech = new Speech(
      () => {
        trace("speech-start", { busy: !!this.turn });
        if (this.held) this.hold(this.held.text, 15000);
        this.desk.list();
        if (!this.turn) this.status("Listening…");
      },
      (audio, pending) =>
        this.hear(audio, pending).catch((e) => this.failTurn(e)),
      () => !this.turn && this.prepare?.(),
      this.rate,
    );
    this.speech.useLocalTranscription(
      (audio, signal) =>
        transcribe(
          audio,
          this.request ?? fetch,
          signal,
          this.language,
          this.tr,
        ),
      this.partial && ((text) => this.partial(text)),
    );
    // People pause mid-sentence. 260 ms cut requests in half.
    this.speech.pauseBlocks = 28;
    this.desk.list();
    this.desk.apps();
    this.ready = this.start();
    this.ready.catch((e) => this.fail(e.message));
  }
  async start() {
    if (!(await this.server.account())) {
      if (!this.server.login)
        throw Error("Sign in with ChatGPT in Skydive Settings.");
      this.status("Sign in to ChatGPT in your browser…");
      await this.server.login(this.openSignIn);
    }
    const { data } = await this.server.request("model/list");
    const models = require("./providers").codexModels(data);
    const model = this.model
      ? models.find((m) => m.id === this.model) ||
        models.find((m) => /luna/.test(m.id)) ||
        models[0]
      : models[0];
    if (!model)
      throw Error("Select an available ChatGPT vision model in Settings.");
    this.modelId = model.id;
    // Luna needs more thought to get things right. The others are right with
    // little, and quicker.
    this.effort ||= /luna/.test(model.id) ? "medium" : "low";
    this.selected?.(model.id);
    this.threadId = await this.thread();
  }
  async thread() {
    const { thread, ...info } = await this.server.request("thread/start", {
      model: this.modelId,
      modelProvider: "openai",
      ephemeral: true,
      cwd: tmpdir(),
      sandbox: "read-only",
      approvalPolicy: "never",
      environments: [],
      baseInstructions: instructions,
      developerInstructions: this.preferences || null,
      dynamicTools: [tool],
    });
    this.turns = this.images = 0;
    trace("thread", { tier: info.serviceTier, model: this.modelId });
    return thread.id;
  }
  async voiceReady() {
    await Promise.all([this.ready, speech.start()]);
    return ready("whisper", this.request ?? fetch);
  }
  audio(bytes) {
    if (!this.closed) this.speech.push(bytes);
  }
  async hear(audio, pending) {
    const controller = pending?.controller ?? new AbortController();
    const text = await this.speech.transcript(
      audio,
      controller.signal,
      pending,
    );
    if (this.closed) return;
    trace("heard", { text, busy: !!this.turn });
    const words = plain(text || "");
    if (!/[\p{L}\p{N}]/u.test(words)) {
      if (this.held) return this.hold(this.held.text, 900);
      if (!this.turn) this.done("Listening…");
      return;
    }
    this.partial?.(text);
    if (stopWords.test(words)) {
      this.letGo();
      this.interrupt();
      return this.done("Stopped");
    }
    // "OpenCloud" is two words.
    const apart = text.replace(
      /^(Open|Close|Play|Start)([A-Z][a-z]{2,})/,
      "$1 $2",
    );
    const whole = this.held ? this.held.text + " " + apart : apart;
    this.letGo();
    if (unfinished.test(words) && !letter(words)) {
      if (!this.turn) this.status("Go on…");
      return this.hold(whole, 2200);
    }
    await this.said(whole);
  }
  // Keep the start of a sentence until the rest of it arrives.
  hold(text, ms) {
    this.letGo();
    const timer = setTimeout(() => {
      this.held = null;
      this.said(text).catch((e) => this.failTurn(e));
    }, ms);
    this.held = { text, timer };
  }
  letGo() {
    clearTimeout(this.held?.timer);
    this.held = null;
  }
  async said(text) {
    if (this.closed) return;
    const { turn } = this;
    // "Mm" or "that's it" in the middle of a request changes nothing.
    if (filler.test(plain(text)) && (turn || noise.test(plain(text)))) {
      trace("filler", { text });
      if (!turn) this.status("Listening…");
      return;
    }
    // The second half of a sentence, before anything was done about the first.
    if (
      turn &&
      !turn.rounds &&
      !turn.acting &&
      turn.ms() < 5000 &&
      !correction.test(plain(text))
    ) {
      trace("joined", { first: turn.text, second: text });
      const whole = turn.text + " " + text;
      this.interrupt();
      return this.command(whole);
    }
    // Noise or a second request must not kill the one in progress.
    if (this.turn && !correction.test(plain(text))) {
      this.queued = this.queued ? this.queued + " " + text : text;
      return;
    }
    if (this.turn) this.interrupt();
    await this.command(text);
  }
  // Voice enters here. Typed text with no built-in meaning goes to ask().
  async command(text) {
    const g = this.generation;
    if (this.ruled(text)) return this.ask(text);
    const special = this.workflow?.(text) || this.numbers?.(text);
    if (special) return this.finish(await special, g);
    const step = this.shortcuts.match(text, this.language);
    if (navigation(step) && step.action !== "open") {
      const result = await this.act(validate([step]), true);
      this.shortcuts.completed(step);
      return this.finish(result || "Done", g);
    }
    await this.ask(text);
  }
  // True when the user has said what these words should do.
  ruled(text) {
    const words = ` ${plain(text)} `;
    return [...this.rules.keys()].some((k) => words.includes(` ${k} `));
  }
  finish(message, g) {
    if (!this.closed && g === this.generation) this.done(message);
  }
  async ask(text) {
    if (this.closed) return;
    const g = this.generation;
    const turn = { text, started: performance.now(), rounds: 0 };
    this.turn = turn;
    turn.ms = () => Math.round(performance.now() - turn.started);
    turn.alive = () => {
      if (this.closed || g !== this.generation || this.turn !== turn)
        throw new Stopped();
    };
    trace("ask", { text });
    try {
      if (await this.shortcut(turn)) return;
      if (!this.threadId) this.status("Connecting to ChatGPT…");
      await this.ready;
      turn.alive();
      if (this.turns >= 10 || this.images >= 24) {
        this.threadId = await this.thread();
        turn.recap = this.recent
          .slice(-12)
          .map(([a, b]) => `User: ${a}\nYou: ${b}`)
          .join("\n");
        turn.alive();
      }
      this.status("Thinking…");
      const view = await this.look(turn.alive);
      await this.settled();
      turn.alive();
      this.turns++;
      const words = (text) => ({ type: "text", text, text_elements: [] });
      const { turn: started } = await this.server.request("turn/start", {
        threadId: this.threadId,
        effort: this.effort,
        input: [
          { type: "image", url: view.url },
          words(view.text),
          ...(this.rules.size
            ? [
                words(
                  "What the user told you to do from now on. Follow it exactly:\n" +
                    [...this.rules]
                      .map(([k, v]) => `- When they say "${k}": ${v}`)
                      .join("\n"),
                ),
              ]
            : []),
          ...(turn.note ? [words(turn.note)] : []),
          ...(turn.recap
            ? [words("Earlier in this conversation:\n" + turn.recap)]
            : []),
          words("The user says: " + text),
        ],
      });
      if (this.turn !== turn) {
        this.open = started.id;
        return this.abort(started.id);
      }
      turn.id = started.id;
      this.open = started.id;
      trace("turn-sent", {
        ms: turn.ms(),
        controls: view.items.length,
        size: view.text.length,
      });
    } catch (e) {
      this.failTurn(e, turn);
    }
  }
  // Requests with one obvious meaning finish here without the model.
  async shortcut(turn) {
    if (await this.choose(turn)) return true;
    if (this.ruled(turn.text)) return this.onward(turn);
    const step =
      this.restore(turn.text) ||
      (await this.erase(turn.text)) ||
      quick(turn.text);
    if (!step) return false;
    // Right after showing a picture, "move it" means the picture.
    if (
      step.what === "place" &&
      this.hands.board?.items.length &&
      (!step.name ||
        this.hands.board.items.some((i) => i.name === step.name)) &&
      (step.name || this.generation - this.shown < 3)
    )
      return false;
    this.status("Working…");
    let result;
    try {
      result = await this.step(step, turn.alive);
      turn.alive();
    } catch (e) {
      if (e instanceof Stopped) throw e;
      trace("quick-missed", { step, why: e.message });
      return false;
    }
    trace("quick", { step, ms: turn.ms() });
    this.end(turn, typeof result === "string" ? result : step.say);
    return true;
  }
  // A spoken letter picks that choice. Too important to leave to a guess.
  async choose(turn) {
    const said = letter(plain(turn.text));
    if (!said) return;
    const hit = choices(await this.desk.list())[said.letter];
    turn.alive();
    if (!hit) return;
    const [, name, x, y, w, h] = hit;
    await this.hands.mark?.();
    await this.hands.click(
      { x: Math.round(x + w / 2), y: Math.round(y + h / 2) },
      "left",
      1,
    );
    const changed = await this.hands.settle?.();
    turn.alive();
    trace("choice", { letter: said.letter, name, changed, ms: turn.ms() });
    if (said.rest) {
      if (
        this.ruled(said.rest) &&
        (await this.onward(turn, said.rest, `Chose ${said.letter}. `))
      )
        return true;
      turn.note = `You already chose ${said.letter} (${JSON.stringify(name)}) for them. Now do only the rest: ${said.rest}.`;
      return;
    }
    this.end(turn, `Chose ${said.letter}`);
    return true;
  }
  // "Next", once they said it means the next unanswered question.
  async onward(turn, text = turn.text, before = "") {
    const words = plain(text);
    const key = [...this.rules.keys()].find(
      (k) =>
        words
          .replace(/^(?:(?:ok|okay|and|then|now|go to|the) )+/, "")
          .replace(
            /(?: (?:one|question|please|now|that's all|thats all))+$/,
            "",
          ) === k,
    );
    if (!key || !/\bunanswered\b/i.test(this.rules.get(key))) return false;
    try {
      const said = await this.step({ do: "next_unanswered" }, turn.alive);
      turn.alive();
      trace("quick", { step: { do: "next_unanswered" }, ms: turn.ms() });
      this.end(turn, before + said);
      return true;
    } catch (e) {
      if (e instanceof Stopped) throw e;
      trace("quick-missed", { step: "unanswered", why: e.message });
      return false;
    }
  }
  // Quizzes with a "Question 12 of 50" button and a list behind it. Counting is
  // done here, because a model skips one now and then.
  async unanswered(alive) {
    const read = async () => {
      const state = await this.desk.list();
      alive();
      const items = (state?.items || []).filter(
        (i) => state.windows?.[i[6]]?.front,
      );
      const bar = items.find((i) => /^question \d+ of \d+/i.test(i[1]));
      const rows = items.flatMap((i) => {
        const m = /^question (\d+)\b(?! of ).*\bunanswered\b/i.exec(i[1]);
        return m ? [[Number(m[1]), i]] : [];
      });
      return { items, bar, rows, at: bar && Number(/\d+/.exec(bar[1])[0]) };
    };
    const press = (i) =>
      this.hands.click(
        { x: Math.round(i[2] + i[4] / 2), y: Math.round(i[3] + i[5] / 2) },
        "left",
        1,
      );
    const until = async (good) => {
      for (let i = 0; i < 16; i++) {
        const now = await read();
        if (good(now)) return now;
        await this.hands.wait(100);
      }
    };
    let now = await read();
    if (!now.bar) throw Error('There is no "Question … of …" button here.');
    const from = now.at;
    const filter = (s) => s.items.find((i) => /^unanswered$/i.test(i[1]));
    if (!now.rows.length) {
      if (!filter(now)) await press(now.bar);
      now = await until((s) => s.rows.length || filter(s));
      if (!now) throw Error("The question list didn't open.");
      if (!now.rows.length) {
        await press(filter(now));
        now = await until((s) => s.rows.length);
        if (!now) throw Error("No unanswered questions are in view.");
      }
    }
    const next = now.rows
      .filter(([n]) => n > from)
      .sort((a, b) => a[0] - b[0])[0];
    if (!next)
      throw Error(
        `No unanswered question after ${from} is in view. Scroll the list.`,
      );
    await press(next[1]);
    if (!(await until((s) => s.at === next[0])))
      throw Error(`Question ${next[0]} didn't open.`);
    return `Question ${next[0]}`;
  }
  // "Put it back" soon after moving the desktop icons means the icons.
  restore(text) {
    const words = plain(text);
    const back =
      /^(?:undo|revert|restore|reset)(?: |$)|^(?:put|move|change|get) .*\bback\b|^go back$/.test(
        words,
      );
    const recent = performance.now() - (this.arranged ?? -Infinity) < 180000;
    if (
      back &&
      (/\b(?:icons?|desktop)\b/.test(words)
        ? this.arranged
        : recent &&
          /^(?:undo|revert|restore|reset|go back|(?:put|move|change|get) (?:it|that|this|them|those|these|everything))(?: (?:it|that|this|them|back|all|to|how|the way|was|were|they|before|like))*$/.test(
            words,
          ))
    )
      return { do: "arrange", text: "back" };
  }
  // "Take it off" right after showing something means that picture.
  async erase(text) {
    const { board } = this.hands;
    const said = board?.items.length && removal(text);
    if (!said) return;
    if (said === "all") return { do: "hide", text: "" };
    if (said === "it")
      return this.generation - this.shown < 3
        ? { do: "hide", text: board.items.at(-1).name }
        : undefined;
    const item = board.items.find((i) =>
      said.split(" ").every((w) => i.name.toLowerCase().includes(w)),
    );
    return item && { do: "hide", text: item.name };
  }
  // Codex runs one turn per thread. Let the last one wind down first.
  async settled() {
    if (!this.open) return;
    const done = new Promise((resolve) => (this.release = resolve));
    const timer = setTimeout(() => {
      if (this.open) this.abort(this.open);
      setTimeout(() => this.release?.(), 1000);
    }, 1200);
    await done;
    clearTimeout(timer);
    this.open = this.release = null;
  }
  async look(alive) {
    const [url, desk, drawn, music] = await Promise.all([
      this.frame(),
      this.desk.list(),
      this.hands.board?.list(),
      this.music(),
    ]);
    alive();
    if (!url) throw Error("No picture of the screen. Try again.");
    this.images++;
    const image = size(url);
    const bounds = this.hands.bounds();
    const front = desk?.windows.find((w) => w.front && !w.min)?.box;
    this.view = {
      url,
      image,
      bounds,
      front,
      desk,
      ...describe(desk, image, bounds),
    };
    const lists = this.hands.playlists?.(desk);
    if (lists?.length) this.lists = lists;
    this.view.text += "\n" + music;
    if (
      this.lists.length &&
      /music|song|play|spotify|listen|study/i.test(this.turn?.text || "")
    )
      this.view.text +=
        "\nPlaylists in their Spotify library: " +
        this.lists.map((n) => JSON.stringify(n)).join(", ");
    const { job } = this.watcher;
    if (job)
      this.view.text += `\nYou are already watching for: ${job.what}. Seen ${job.count} so far${job.name ? `, counted in "${job.name}"` : ""}.`;
    if (drawn?.length)
      this.view.text +=
        "\nShown by you on top of the screen: " + this.drawn(drawn);
    return this.view;
  }
  // What is playing, so "play" and "put back what was on" make sense.
  async music() {
    const state = await this.desk.media?.("status").catch(() => null);
    const on = state?.sessions?.find((s) => s.playing);
    const name = (s) => `"${s.title}"${s.artist ? " by " + s.artist : ""}`;
    if (on?.title && this.heard.at(-1) !== name(on)) {
      this.heard = this.heard.filter((h) => h !== name(on)).slice(-9);
      this.heard.push(name(on));
    }
    this.playing = !!on;
    const held = state?.sessions?.find((s) => s.title);
    const before = this.heard.filter((h) => !on || h !== name(on)).reverse();
    return (
      "Music: " +
      (on ? "playing " + name(on) : held ? "paused on " + name(held) : "none") +
      (before.length ? ". Earlier, latest first: " + before.join("; ") : "") +
      "."
    );
  }
  // Something being watched for has just happened.
  async happened(job) {
    const { board } = this.hands;
    if (job.name) {
      // Taken off the screen by hand means stop counting.
      if (!board.items.some((i) => i.name === job.name)) this.watcher.stop();
      else
        await board.show({
          name: job.name,
          text: `${job.label}: ${job.count}`,
        });
      return;
    }
    this.watcher.stop();
    if (!this.turn) this.done(job.text);
    await board.show({ name: "notice", text: job.text, x: 0.5, y: 0.12 });
    setTimeout(() => board.hide("notice").catch(() => {}), 9000);
  }
  // Our own pictures, in the model's screenshot pixels.
  drawn(items) {
    const { image } = this.view;
    return items
      .map((i) => {
        if (i.whole) return `${JSON.stringify(i.name)}, covering the screen`;
        const at = `${Math.round(i.x * image.w)},${Math.round(i.y * image.h)}`;
        const state = !i.following
          ? ""
          : i.lost
            ? ", following but out of sight"
            : ", following what is under it, hidden from screenshots";
        return `${JSON.stringify(i.name)} (${i.what}) at ${at} size ${Math.round(i.size * image.h)}${state}`;
      })
      .join("; ");
  }
  // Controls can move while the model thinks. Find the same one again.
  async locate(step, alive) {
    const { image, bounds, items } = this.view ?? {};
    const called = plainName(step.on);
    if (step.id == null && !called) {
      const { x, y } = step;
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw Error(step.do + " needs an id, or x and y.");
      if (x < 0 || y < 0 || x > image.w || y > image.h)
        throw Error("That position is outside the screenshot.");
      return {
        x: Math.round(bounds.x + (x * bounds.width) / image.w),
        y: Math.round(bounds.y + (y * bounds.height) / image.h),
      };
    }
    const old = items.find((i) => i.id === step.id);
    if (!old && !called)
      throw Error(`There is no control ${step.id} in the latest list.`);
    // Names are right more often than numbers. Believe the name.
    const named = old && (!called || fit(old.name, called) > 0);
    const desk = await this.desk.list();
    alive();
    if (!desk) {
      if (named) return target(old, items);
      throw Error("The controls can't be read right now.");
    }
    const now = describe(desk, image, bounds).items;
    // A menu that opened after the list was made changes what is where. The
    // model was guessing at it, so show it before anything else is clicked.
    if (!named) {
      const near = (i) => (old ? Math.hypot(i.x - old.x, i.y - old.y) : 0);
      const [best] = now
        .map((i) => ({ i, fit: fit(i.name, called) }))
        .filter((c) => c.fit > 0)
        .sort((a, b) => b.fit - a.fit || near(a.i) - near(b.i));
      if (!best)
        throw Error(
          `there is no ${JSON.stringify(step.on)} on screen${old ? `, and ${step.id} is ${JSON.stringify(old.name)}` : ""}. Nothing was clicked.`,
        );
      trace("by-name", { on: step.on, id: step.id, was: old?.name });
      return target(best.i, now);
    }
    if (this.followup && !called && /click$/.test(step.do)) {
      const had = new Set(
        describe(this.view.desk, image, bounds).items.map((i) => i.name),
      );
      if (now.filter((i) => !had.has(i.name)).length >= 3)
        throw Error(
          "the step before it opened something new, so this was not clicked. Pick from the new list.",
        );
    }
    const far = (i) => Math.hypot(i.x - old.x, i.y - old.y);
    const [best] = now
      .filter((i) => i.name === old.name && i.role === old.role)
      .sort((a, b) => far(a) - far(b));
    if (!best)
      throw Error(`${JSON.stringify(old.name)} is no longer on screen.`);
    return target(best, now);
  }
  // "Save changes?" means it hasn't happened yet.
  asking(was, now) {
    const had = new Set((was?.items || []).map((i) => i.name));
    const popped = now.items.filter(
      (i) => i.role !== "menuitem" && asks.test(i.name) && !had.has(i.name),
    );
    // One new Save button is just a button. A question has two answers.
    return popped.length > 1
      ? `A question popped up, with ${popped
          .slice(0, 5)
          .map((i) => JSON.stringify(i.name))
          .join(
            " and ",
          )}. What they asked for has not happened until that is answered.`
      : "";
  }
  // "Closed Chrome" while its window is still there.
  async stillOpen(text) {
    const m =
      /\b(?:closed|quit|exited|ended)\s+(?:the |your )?([\p{L}\p{N} .+-]+?)(?= (?:completely|fully|and|without|window|app)\b|[,;!]|\.(?:\s|$)|$)/iu.exec(
        text,
      ) ||
      /^(?:the |your )?([\p{L}\p{N} .+-]+?) (?:is|was|has been) (?:now |completely |fully )*(?:closed|ended)\b/iu.exec(
        text,
      );
    if (!m || text.includes("?")) return "";
    const state = await this.desk.list();
    const w = state && matchWindow(m[1], state.windows);
    return w ? `${w.app} is still open: ${JSON.stringify(w.title)}` : "";
  }
  // What the steps did, in names, so it doesn't have to guess from a picture.
  changes(was, now) {
    if (!was?.desk || !now?.desk) return "";
    const names = (v) => new Set(v.items.map((i) => i.name).filter(Boolean));
    const [a, b] = [names(was), names(now)];
    const fresh = [...b].filter((n) => !a.has(n));
    const gone = [...a].filter((n) => !b.has(n));
    if (!fresh.length && !gone.length)
      return "No control appeared or went away.";
    const some = (l) =>
      l
        .slice(0, 14)
        .map((n) => JSON.stringify(n))
        .join(", ") + (l.length > 14 ? ` and ${l.length - 14} more` : "");
    return [
      fresh.length && "New on screen: " + some(fresh) + ".",
      gone.length && "Gone: " + some(gone) + ".",
    ]
      .filter(Boolean)
      .join(" ");
  }
  // Steps that can't be called finished without looking.
  unsure(steps) {
    if (steps.at(-1).do === "right_click")
      return "That only opened a menu. Pick from it.";
    if (steps.some((s) => s.do === "run"))
      return "Read what the command printed, and tell them the answer or check that it worked.";
    if (steps.some((s) => !sure.has(s.do)))
      return "Not finished yet: look at the screen now. Did that really do what they asked? If not, go on. If it did, say so.";
  }
  // The smallest control under a point.
  under({ x, y }) {
    const { desk, image, bounds } = this.view || {};
    if (!desk) return "";
    return (
      describe(desk, image, bounds)
        .items.filter((i) => within({ x, y }, i))
        .sort((a, b) => a.w * a.h - b.w * b.h)[0]?.name || ""
    );
  }
  // Sending, deleting, buying and the like need the user's own words.
  guard(name) {
    const hit = final.find(([, button]) => button.test(name.trim()));
    if (!hit || !this.turn) return;
    const said = plain(this.turn.text);
    const rule = [...this.rules].filter(([k]) =>
      ` ${said} `.includes(` ${k} `),
    );
    const refused =
      /\b(?:don['’]?t|do not|without|never|not)\b[^.]{0,20}\b(?:send|delet|buy|pay|submit|post|publish)/.test(
        said,
      );
    if (!refused && [said, ...rule.flat()].some((s) => hit[2].test(plain(s))))
      return;
    if (
      agreed.test(said) &&
      /\?|\byes\b|confirm/i.test(this.recent.at(-1)?.[1] || "")
    )
      return;
    trace("guarded", { name });
    throw Error(
      `nothing was clicked, because the user didn't ask to ${hit[0]}. Don't try another way. Tell them in one short sentence what you would ${hit[0]} and ask if you should.`,
    );
  }
  // Returns false when nothing visibly changed.
  async step(step, alive) {
    const { hands } = this;
    const text = typeof step?.text === "string" ? step.text : "";
    const placed =
      step?.id != null || step?.x != null || typeof step?.on === "string";
    if (step?.within) await hands.aim(step.within, this.desk, alive);
    switch (step?.do) {
      case "click":
      case "double_click":
      case "right_click": {
        const p = await this.locate(step, alive);
        this.guard(this.under(p));
        await hands.mark();
        alive();
        await hands.click(
          p,
          step.do === "right_click" ? "right" : "left",
          step.do === "double_click" ? 2 : 1,
        );
        return hands.settle(250, 1300);
      }
      case "type": {
        if (!text && !step.clear) throw Error("type needs text.");
        if (placed) {
          await hands.click(await this.locate(step, alive), "left", 1);
          await hands.wait(90);
          alive();
        }
        await hands.mark();
        if (step.clear) await hands.press("primary+a");
        if (text) await hands.type(text, alive);
        else await hands.press("delete");
        if (step.enter) {
          await hands.wait(60);
          alive();
          await hands.press("enter");
        }
        await hands.settle(step.enter ? 300 : 60, step.enter ? 1600 : 400);
        return true;
      }
      case "press": {
        if (!text) throw Error("press needs keys.");
        if (
          /^(?:alt|win|meta|windows|cmd|command)\s*\+\s*tab$/i.test(text.trim())
        )
          throw Error(
            "Switching that way lands on a random window. Use open with the app's name, which brings it to the front.",
          );
        if (
          /^(?:ctrl|control|cmd|command|primary)\s*\+\s*(?:enter|return)$/i.test(
            text.trim(),
          )
        )
          this.guard("Send");
        if (/^shift\s*\+\s*del(?:ete)?$/i.test(text.trim()))
          this.guard("Delete");
        await hands.mark();
        for (let i = 0; i < (step.times || 1); i++) {
          if (mac && mediaKey.test(text.trim()))
            await this.desk.key(text.trim());
          else await hands.press(text);
          if (step.times) await hands.wait(25);
        }
        if (/track|playpause|volume/.test(text)) return true;
        return hands.settle(120, 1000);
      }
      case "drag": {
        const from = await this.locate(step, alive);
        const to = await this.locate(
          {
            do: "The end of the drag",
            id: step.to_id,
            x: step.to_x,
            y: step.to_y,
          },
          alive,
        );
        await hands.mark();
        alive();
        await hands.drag(from, to, alive);
        return hands.settle(250, 1300);
      }
      case "scroll": {
        const p = placed ? await this.locate(step, alive) : null;
        await hands.mark();
        const dy = Math.max(-3000, Math.min(3000, step.dy || 600));
        await hands.scroll(p, dy);
        return hands.settle(150, 700);
      }
      case "open":
        return hands.open(text, this.desk, alive, step.exact);
      case "close":
        if (!text) throw Error("close needs the name of an app.");
        return hands.close({ ...step, text }, this.desk, alive);
      case "run": {
        if (!text) throw Error("run needs a command.");
        const result = await run(text, this.turn?.text);
        alive();
        return result;
      }
      case "go":
        return hands.go(text, this.desk, alive);
      case "play":
        if (!text && !step.liked) throw Error("play needs a song.");
        return hands.play({ ...step, text }, this.desk, alive);
      case "queue":
        if (!text) throw Error("queue needs a song.");
        return hands.queue({ ...step, text }, this.desk, alive);
      case "media": {
        const action = text
          .trim()
          .toLowerCase()
          .replace(/^(?:resume|unpause)$/, "play")
          .replace(/^stop$/, "pause")
          .replace(/^skip$/, "next");
        if (!["play", "pause", "next", "previous"].includes(action))
          throw Error("media takes play, pause, next or previous.");
        if (step.bare) {
          const [list, now] = await Promise.all([
            this.desk.list(),
            action === "play"
              ? this.desk.media?.("status").catch(() => null)
              : null,
          ]);
          const w = list?.windows.find((i) => i.front);
          alive();
          // "Play" with something paused means carry on.
          // Unless the page has a Play button of its own, like a game.
          const paused =
            now?.sessions?.length &&
            !now.sessions.some((s) => s.playing) &&
            !list?.items.some(
              (i) =>
                /^(?:play|start)$/i.test(i[1]) &&
                !players.test(list.windows[i[6]]?.app || ""),
            );
          if (!paused && !players.test(w ? w.app + " " + w.title : ""))
            throw Error("This is about what is on screen, not music.");
          if (now?.sessions?.some((s) => s.playing))
            throw Error("Something is already playing.");
        }
        return hands.media(action, step.player || "", this.desk);
      }
      case "window": {
        const plan = step.what ? step : windowPlan(text);
        if (!plan) throw Error("Say it like: maximize Chrome.");
        return hands.window(plan, this.desk, alive);
      }
      case "arrange": {
        const b = hands.bounds();
        const { image } = this.view ?? {};
        const back = /^(?:back|undo|restore)/i.test(text.trim());
        const groups = step.groups?.length
          ? step.groups.map((g) => ({ at: g.at, names: g.icons || [] }))
          : [{ at: text || "left" }];
        const line = step.line?.map(([x, y]) => [
          b.x + (x * b.width) / image.w,
          b.y + (y * b.height) / image.h,
        ]);
        const said = await hands.arrange({ back, line, groups }, this.desk);
        this.arranged = performance.now();
        return said;
      }
      case "show": {
        const { image } = this.view;
        const { picture, svg, name, size: height, follow } = step;
        const counted = this.watcher.job;
        if (counted?.name && counted.name === name && /^\d+$/.test(text.trim()))
          return this.step(
            { ...step, text: `${counted.label}: ${text.trim()}` },
            alive,
          );
        const spot = placed ? await this.locate(step, alive) : null;
        const held = Number.isFinite(step.on_x)
          ? await this.locate({ do: "show", x: step.on_x, y: step.on_y }, alive)
          : null;
        const b = hands.bounds();
        const item = await hands.board.show(
          {
            name: String(name || picture || text || "drawing").slice(0, 60),
            picture,
            text,
            svg,
            ...(spot && {
              x: (spot.x - b.x) / b.width,
              y: (spot.y - b.y) / b.height,
            }),
            ...(Number.isFinite(height) && { size: height / image.h }),
            ...(typeof follow === "boolean" && { follow }),
            ...(held && {
              follow: true,
              ax: (held.x - b.x) / b.width,
              ay: (held.y - b.y) / b.height,
            }),
            seen: this.view.url,
          },
          alive,
        );
        this.shown = this.generation;
        // Correcting a counter by hand corrects the count too.
        const { job } = this.watcher;
        const fixed = job?.name === item.name && /(\d+)\D*$/.exec(text);
        if (fixed) job.count = Number(fixed[1]);
        return "On screen now: " + this.drawn([item]);
      }
      case "watch": {
        if (step.stop || /^stop\b/i.test(text.trim())) {
          const job = this.watcher.stop();
          return job ? "Stopped watching" : "Nothing was being watched";
        }
        if (!text.trim()) throw Error("watch needs what to look for.");
        const b = hands.bounds();
        const { front } = this.view;
        const part = front && [
          Math.max(0, (front[0] - b.x) / b.width),
          Math.max(0, (front[1] - b.y) / b.height),
          Math.min(1, (front[2] - b.x) / b.width),
          Math.min(1, (front[3] - b.y) / b.height),
        ];
        const box = part && [
          part[0],
          part[1],
          part[2] - part[0],
          part[3] - part[1],
        ];
        const whole = !box || box[2] * box[3] > 0.85 || box[2] * box[3] < 0.02;
        const label = String(step.counter || "")
          .replace(/[:\d\s]+$/, "")
          .slice(0, 40);
        const job = {
          what: text.slice(0, 400),
          box: whole ? undefined : box,
          count: Math.max(0, Math.round(step.start || 0)),
          text: String(step.say || "It happened").slice(0, 120),
        };
        if (label) {
          Object.assign(job, { label, name: label.toLowerCase() });
          const spot = placed ? await this.locate(step, alive) : null;
          const here = hands.board.items.some((i) => i.name === job.name);
          await hands.board.show(
            {
              name: job.name,
              text: `${label}: ${job.count}`,
              ...(spot
                ? {
                    x: (spot.x - b.x) / b.width,
                    y: (spot.y - b.y) / b.height,
                  }
                : !here && { x: 0.92, y: 0.08 }),
              ...(Number.isFinite(step.size) && {
                size: step.size / this.view.image.h,
              }),
            },
            alive,
          );
          this.shown = this.generation;
        }
        this.watcher.start(job);
        return label
          ? `Watching now. ${label} will go up by itself`
          : "Watching now. The user will be told when it happens";
      }
      case "next_unanswered":
        return this.unanswered(alive);
      case "remember": {
        const key = plain(String(step.name || ""));
        if (!key)
          throw Error("remember needs the words they will say as name.");
        if (!text.trim()) {
          this.rules.delete(key);
          return `Forgot what "${key}" means`;
        }
        this.rules.delete(key);
        this.rules.set(key, text.trim().slice(0, 600));
        if (this.rules.size > 12)
          this.rules.delete(this.rules.keys().next().value);
        return `From now on "${key}" does that`;
      }
      case "hide": {
        const all = /^(?:all|everything)?$/i.test(text.trim());
        const want = text.trim().toLowerCase();
        const items = await hands.board.list();
        const item =
          items.find((i) => i.name.toLowerCase() === want) ||
          items.find((i) => i.name.toLowerCase().includes(want));
        if (!items.length) return "Nothing of yours was on screen";
        if (!all && !item)
          throw Error(`Nothing called "${text}" is on screen.`);
        const gone = await hands.board.hide(all ? undefined : item.name);
        if (gone.includes(this.watcher.job?.name)) this.watcher.stop();
        return "Removed " + gone.join(", ");
      }
      case "point":
        hands.point(await this.locate(step, alive), text || "Here");
        return true;
      case "wait":
        await hands.wait(700);
        return true;
      default:
        throw Error("Unknown step.");
    }
  }
  async receive(msg) {
    if (this.watcher.receive(msg)) return;
    const { id, method, params: p } = msg;
    const turn = this.turn;
    const mine =
      turn?.id &&
      p?.threadId === this.threadId &&
      (p.turnId || p.turn?.id) === turn.id;
    if (method === "turn/completed" && p?.turn?.id === this.open) {
      this.open = null;
      this.release?.();
    }
    const say = (text) => ({ type: "inputText", text });
    const reply = (success, ...contentItems) => {
      if (id != null)
        this.server.send({ id, result: { success, contentItems } });
    };
    if (!mine) return reply(false, say("This request was cancelled."));
    if (method === "item/tool/call") {
      if (turn.acting)
        return reply(false, say("Wait for the previous call to finish."));
      const { finished } = p.arguments || {};
      const steps = Array.isArray(p.arguments?.steps)
        ? address(p.arguments.steps.map(repair), turn.text)
        : null;
      if (p.tool !== tool.name || !steps || !steps.length || steps.length > 6)
        return reply(false, say("Send 1 to 6 steps to the desktop tool."));
      const name = (s) => this.view?.items.find((i) => i.id === s?.id)?.name;
      trace("steps", {
        steps: steps.map((s) => ({
          ...s,
          ...(s.id != null && { control: name(s) }),
          ...(s.svg && { svg: String(s.svg).slice(0, 200) }),
        })),
        finished,
        ms: turn.ms(),
      });
      if (++turn.rounds > 30)
        throw Error("That took too many steps. Try a smaller request.");
      turn.acting = true;
      try {
        const before = this.playing && this.heard.at(-1);
        const was = this.view;
        turn.left = String(p.arguments.left || "").trim();
        const { ok, notes } = await this.perform(steps, turn);
        trace("acted", { ok, notes, ms: turn.ms() });
        turn.missed = notes.some((n) => / failed: /.test(n));
        if (
          ok &&
          steps.some((s) =>
            sends({ ...s, name: was?.items.find((i) => i.id === s.id)?.name }),
          )
        )
          turn.sent = true;
        // "Started your playlist" has to be true.
        let heard = ok;
        const unsure = ok && finished && this.unsure(steps);
        if (unsure) {
          heard = false;
          notes.push(unsure);
        }
        const open =
          heard && finished && (await this.stillOpen(String(finished)));
        if (open) {
          heard = false;
          notes.push(`That isn't true yet: ${open}.`);
        }
        if (
          ok &&
          finished &&
          !turn.sent &&
          saysSent(String(finished), turn.text)
        ) {
          heard = false;
          notes.push(
            "Nothing was sent: no Enter and no Send button yet. Do that first.",
          );
        }
        if (ok && finished && !nothing.test(turn.left)) {
          heard = false;
          notes.push(`You said this is still left: ${turn.left}. Do it now.`);
        }
        if (
          heard &&
          finished &&
          !steps.some((s) => s.do === "play") &&
          steps.some((s) => /click$|press|media/.test(s.do))
        ) {
          const says = String(finished).toLowerCase();
          const start =
            /\b(?:play(?:ing|ed|back)?|resumed|started|unpaused)\b/.test(
              says,
            ) &&
            /\b(?:music|song|playlist|spotify|playback|track|album)\b/.test(
              says,
            );
          const pause = /\bpaused\b/.test(says);
          if (start || pause) {
            await this.hands.wait(350);
            notes.push(await this.music());
            heard = pause
              ? !this.playing
              : this.playing && this.heard.at(-1) !== before;
            if (!pause && this.playing && !heard)
              notes.push("The same song as before is still playing.");
            if (!heard)
              notes.push("So what you said isn't true yet. Put it right.");
          }
        }
        // Waiting isn't doing. Never let it count as finishing the request.
        const did = steps.some((s) => s.do !== "wait");
        if (!did && finished)
          notes.push("You only waited, so nothing was done yet. Do it now.");
        if (heard && did && typeof finished === "string" && finished.trim()) {
          reply(true, say("Done. The user has been told. Reply with: ok"));
          return this.end(turn, finished.trim());
        }
        this.status("Checking…");
        const view = await this.look(turn.alive);
        const asking = this.asking(was, view);
        if (asking) notes.push(asking);
        const news = this.changes(was, view);
        if (news) notes.push(news);
        if (!nothing.test(turn.left))
          notes.push("Still left, as you said: " + turn.left);
        reply(true, say([...notes, "The screen now:", view.text].join("\n")), {
          type: "inputImage",
          imageUrl: view.url,
        });
      } finally {
        turn.acting = false;
      }
    }
    if (method === "item/completed" && p.item?.type === "agentMessage")
      turn.reply = p.item.text;
    if (method === "turn/completed") {
      if (p.turn?.status !== "completed")
        throw Error(
          p.turn?.error?.message ||
            "ChatGPT stopped before finishing. Try again.",
        );
      const text = (turn.reply || "Done").trim();
      // Its last step failed, yet it says all is well.
      const untrue =
        turn.missed && !/\?|\b(?:not|no|fail\w*|unable)\b|n['’]t\b/i.test(text);
      const open = turn.rounds ? await this.stillOpen(text) : "";
      if (this.turn !== turn) return;
      const lie =
        open ||
        (saysSent(text, turn.text) && !turn.sent && turn.rounds
          ? "nothing was typed and sent"
          : "");
      const left =
        turn.rounds && !text.includes("?") && !nothing.test(turn.left || "");
      const early =
        (unseen(text) && !question.test(turn.text)) ||
        (turn.rounds ? incomplete(text) : gaveUp(text));
      // Sent back without doing anything since means there is nothing more.
      const stuck = turn.pushes && turn.pushedAt === turn.rounds;
      if (
        turn.rounds < 26 &&
        (turn.pushes || 0) < 5 &&
        !stuck &&
        (untrue || lie || left || early)
      ) {
        turn.pushes = (turn.pushes || 0) + 1;
        turn.pushedAt = turn.rounds;
        trace("pushed", {
          reply: text,
          left: turn.left,
          why: lie ? lie : left ? "left" : "early",
          ms: turn.ms(),
        });
        if (lie) return this.push(turn, `${text} (That is false: ${lie}.)`);
        return this.push(turn, text);
      }
      this.end(turn, /^ignored\.?$/i.test(text) ? "Listening…" : text);
    }
  }
  // It stopped halfway or told the user to click something. Send it back to
  // finish, and let it think harder than the first time.
  async push(turn, text) {
    turn.id = turn.reply = null;
    const view = await this.look(turn.alive);
    turn.alive();
    this.turns++;
    const { turn: started } = await this.server.request("turn/start", {
      threadId: this.threadId,
      effort: { low: "medium", medium: "high" }[this.effort] || this.effort,
      input: [
        { type: "image", url: view.url },
        {
          type: "text",
          text: `${view.text}\nYou stopped with: ${JSON.stringify(text)}. The user asked: ${JSON.stringify(turn.text)}. You have the mouse, so never leave a click to them. ${turn.left ? `You said this was still left: ${turn.left}. ` : ""}That ended the request too early. Work out why it isn't done, then go on with the desktop tool in a different way than before: the app's search box or ctrl+k, a right-click menu, scrolling, going back, dragging, or redoing it in the right order. Don't repeat what is done. If everything they asked for really is done already, reply with what was done and nothing else. Only if no way is left, say why in one short sentence.`,
          text_elements: [],
        },
      ],
    });
    if (this.turn !== turn) return this.abort((this.open = started.id));
    turn.id = this.open = started.id;
  }
  async perform(steps, turn) {
    const notes = [];
    let ok = true;
    for (const [n, step] of steps.entries()) {
      turn.alive();
      this.status(progress[step?.do] || "Working…");
      const label = `Step ${n + 1} (${step?.do})`;
      this.followup = /click$/.test(steps[n - 1]?.do || "");
      try {
        const result = await this.step(step, turn.alive);
        if (typeof result === "string")
          notes.push(`${label} worked: ${result}.`);
        else if (result !== false && step.do !== "wait")
          notes.push(`${label} was done.`);
        if (result === false) {
          notes.push(label + ": nothing visibly changed.");
          ok = false;
        }
        // "Are you sure?" has to be answered before anything else.
        if (/click$/.test(step.do) && n + 1 < steps.length) {
          const had = new Set((this.view?.items || []).map((i) => i.name));
          const popped = (await this.desk.list())?.items.filter(
            (i) => i[0] !== "menuitem" && asks.test(i[1]) && !had.has(i[1]),
          );
          turn.alive();
          if (popped?.length > 1) {
            notes.push(
              `It is asking something, with ${popped.map((i) => JSON.stringify(i[1])).join(" and ")}. Answer that. Later steps were not run.`,
            );
            return { ok: false, notes };
          }
        }
      } catch (e) {
        if (e instanceof Stopped || e.takeover) throw e;
        notes.push(`${label} failed: ${e.message}`);
        if (n + 1 < steps.length) notes.push("Later steps were not run.");
        return { ok: false, notes };
      }
    }
    turn.alive();
    return { ok, notes };
  }
  end(turn, message) {
    if (this.turn !== turn) return;
    this.turn = null;
    trace("done", { reply: message, ms: turn.ms(), rounds: turn.rounds });
    this.recent.push([turn.text, message]);
    this.recent.splice(0, this.recent.length - 16);
    this.done(message);
    const next = this.queued;
    this.queued = null;
    if (next) this.command(next).catch((e) => this.failTurn(e));
  }
  // One bad turn must not close the connection or forget the conversation.
  failTurn(e, turn = this.turn) {
    if (e instanceof Stopped || this.closed) return;
    trace("turn-failed", { message: e.message });
    if (turn && this.turn === turn) {
      if (turn.id) this.abort(turn.id);
      this.end(turn, e.message);
    } else if (!this.turn) this.done(e.message);
  }
  abort(turnId) {
    this.server
      .request("turn/interrupt", { threadId: this.threadId, turnId })
      .catch(() => {});
  }
  interrupt() {
    this.generation++;
    this.queued = null;
    this.speech.reset();
    if (this.turn?.id) this.abort(this.turn.id);
    this.turn = null;
    this.cancel();
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.letGo();
    this.watcher.stop();
    this.generation++;
    this.speech.reset();
    this.turn = null;
    this.server.close();
    this.desk.close();
  }
  fail(message) {
    if (this.closed) return;
    trace("fail", { message });
    this.close();
    this.error(message);
  }
}
module.exports = {
  Pilot,
  gaveUp,
  incomplete,
  describe,
  target,
  flags,
  repair,
  address,
};
