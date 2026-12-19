const $ = (id) => document.getElementById(id);
const input = $("prompt");
const defaultPrompt = input.placeholder;
let wording;
let spoken = "";
let hint = defaultPrompt;
function preview(text) {
  spoken = text;
  input.placeholder = spoken || hint;
}
function applyLanguage(settings) {
  const entry = settings.languages.find((l) => l.id === settings.language);
  wording = entry?.status;
  input.lang = $("answer").lang = entry?.id || "";
  hint =
    entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  preview(spoken);
  refresh();
}
let voice = false,
  busy = false,
  stream,
  context,
  recorder,
  display,
  opening,
  displayVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;
const panel = document.querySelector("main");
function resizeBar() {
  const style = getComputedStyle(panel);
  const settings = $("settings");
  let height =
    panel.offsetHeight +
    parseFloat(style.marginTop) +
    parseFloat(style.marginBottom);
  if (!settings.hidden) {
    // Ask for the full page even when it is squeezed into the compact window.
    const limit = parseFloat(getComputedStyle(settings).maxHeight);
    height += Math.min(settings.scrollHeight, limit) - settings.offsetHeight;
  }
  sky.send("resize", height, !settings.hidden);
}
const barObserver = new ResizeObserver(resizeBar);
barObserver.observe(panel);
// Switching tabs can change the content height without resizing the panel.
for (const child of $("settings").children) barObserver.observe(child);

// The live state already has a dedicated line. Avoid opening an answer
// panel for a second copy of "Listening" on every quiet turn.
let listeningMessage = false;
function syncResponse() {
  $("response").hidden =
    !$("approval").hidden ||
    !$("answer").textContent ||
    (listeningMessage && voice && !$("identity").hidden);
  sizeBar();
}
// Skydive folds into the bubble at the top of the screen when it rests, by
// the rule in rest.js. Main swaps the two windows when the answer changes.
let voiceStarting = false,
  focused = false,
  ended = false,
  resting;
function sizeBar() {
  if (typeof shouldRest !== "function") return;
  const rest = shouldRest({
    voice,
    busy,
    starting: voiceStarting,
    reading: !$("response").hidden || !$("approval").hidden,
    settings: !$("settings").hidden,
    typed: !!input.value.trim(),
    focused,
    ended,
  });
  if (rest !== resting) sky.send("rest", (resting = rest));
}
if (typeof addEventListener === "function") {
  addEventListener("focus", () => {
    focused = true;
    sizeBar();
  });
  addEventListener("blur", () => {
    focused = false;
    sizeBar();
  });
}
function refresh() {
  const text = !!input.value.trim();
  $("go").hidden = !!prefs?.wayland && !text;
  $("go").classList.toggle("text", text);
  $("go").classList.toggle("voice", voice);
  $("go").title = text
    ? tr("Run command")
    : voice
      ? tr("End voice")
      : tr("Start voice");
  $("go").setAttribute("aria-label", $("go").title);
  $("stop").hidden = !busy && !voice;
  $("state").textContent = voice
    ? prefs?.liveModels?.[prefs.provider] || prefs?.provider === "minicpm"
      ? tr("Sharing mic + screen")
      : wording?.listening || tr("Listening")
    : busy
      ? wording?.working || tr("Working")
      : "";
  $("identity").classList.toggle("listening", voice);
  syncResponse();
}
let whisperAttempt = 0;
function status(text, whisperHelp = false) {
  whisperAttempt++;
  $("whisperHelp").hidden = !whisperHelp;
  $("whisperCheck").disabled = false;
  const answer = $("answer");
  const { scrollTop, scrollHeight, clientHeight, textContent } = answer;
  const atBottom = scrollHeight - clientHeight - scrollTop <= 1;
  listeningMessage = text === "Listening…" || text === tr("Listening…");
  answer.textContent =
    wording && text === "Listening…"
      ? wording.listening + "…"
      : wording && text === "Done"
        ? wording.done
        : text;
  syncResponse();
  // Keep the reader's place only while the same reply is growing or finishing.
  answer.scrollTop =
    !atBottom && answer.textContent.startsWith(textContent)
      ? scrollTop
      : answer.scrollHeight;
}
function fail(e) {
  status(
    tr(e.message.replace(/^Error invoking remote method '[^']+': Error: /, "")),
  );
}
input.oninput = () => {
  refresh();
  if (!prefs?.wayland && input.value.length === 1 && $("settings").hidden)
    sky.send("warm");
};
$("dismiss").onclick = () => status("");
$("whisperGuide").onclick = async () => {
  const attempt = whisperAttempt;
  try {
    await sky.invoke("localGuide", "whisper");
  } catch (error) {
    if (attempt === whisperAttempt) fail(error);
  }
};
$("whisperCheck").onclick = async () => {
  status(tr("Checking local Whisper…"), true);
  $("whisperCheck").disabled = true;
  const attempt = whisperAttempt;
  try {
    const problem = await sky.invoke("checkWhisper");
    if (attempt !== whisperAttempt) return;
    if (problem) status(problem, true);
    else status(tr("Whisper ready. Press the microphone to start."));
  } catch (error) {
    if (attempt === whisperAttempt) fail(error);
  }
};
function release() {
  version++;
  releaseDisplay();
}
function releaseDisplay() {
  displayVersion++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  opening = null;
}
function reset() {
  release();
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (voice) ended = true;
  voice = busy = false;
  $("approval").hidden = true;
  preview("");
  refresh();
}
// Use the chosen microphone by name. Fall back to the system default only
// when that one isn't plugged in.
async function openMic(name) {
  const audio = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
  };
  const chosen =
    name &&
    (await navigator.mediaDevices.enumerateDevices()).find(
      (d) =>
        d.kind === "audioinput" &&
        !["default", "communications"].includes(d.deviceId) &&
        d.label.toLowerCase().includes(name.toLowerCase()),
    );
  if (chosen)
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { ...audio, deviceId: { exact: chosen.deviceId } },
      });
    } catch {}
  return navigator.mediaDevices.getUserMedia({ audio });
}
// A wireless headset that is off or muted still opens, but sends no real sound.
// Say so instead of looking like nothing was heard.
async function watchMic(mic, v) {
  const track = mic.getAudioTracks()[0];
  const { deviceId } = track.getSettings();
  sky.send("mic", track.label, false);
  const raw = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: deviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const audio = new AudioContext();
  const meter = audio.createAnalyser();
  audio.createMediaStreamSource(raw).connect(meter);
  const samples = new Float32Array(meter.fftSize);
  let zeros = 0,
    silent = false,
    heard = false;
  while (voice && v === version) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    meter.getFloatTimeDomainData(samples);
    // A dead input still flickers by one step of the 16-bit scale.
    const dead = samples.every((x) => Math.abs(x) <= 3 / 32768);
    zeros = dead ? zeros + 1 : 0;
    heard ||= !dead;
    // Once it has worked, a quiet spell may just be a noise gate.
    if (silent !== (zeros >= 6 && !heard)) {
      silent = !silent;
      sky.send("mic", track.label, silent);
    }
  }
  raw.getTracks().forEach((t) => t.stop());
  audio.close();
}
async function startVoice(automatic) {
  const v = version;
  const session = await sky.invoke("voice", automatic);
  if (v !== version || !session) return;
  voice = true;
  ended = false;
  refresh();
  const mic = await openMic(session.mic);
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  if (session.mic) watchMic(mic, v);
  stream.getAudioTracks()[0].onended = () => {
    if (stream === mic) sky.send("stop", "mic ended");
  };
  context = new AudioContext({ sampleRate: session.rate || 24000 });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.port.onmessage = (e) => {
    if (voice && v === version) sky.send("audio", e.data);
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) await capture();
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("settings").hidden) return;
  if (input.value.trim()) {
    preview("");
    sky.send("command", input.value);
    input.value = "";
    refresh();
  } else if (prefs?.wayland) return;
  else if (voice) sky.send("stop", "mic button");
  else await beginVoice();
};
// A second press while voice is still connecting would open another
// microphone that Stop never releases.
let starting;
async function beginVoice(automatic = false) {
  if (starting === version) return;
  const requested = (starting = version);
  voiceStarting = true;
  sizeBar();
  try {
    if (!prefs?.onboarded) {
      await openSettings();
      return;
    }
    await startVoice(automatic);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    sky.send(
      "stop",
      "start failed: " + (e?.name || "") + ": " + (e?.message || e),
    );
    setTimeout(() => fail(e), 60);
  } finally {
    if (starting === requested) starting = undefined;
    voiceStarting = starting !== undefined;
    sizeBar();
  }
}
$("stop").onclick = () => sky.send("stop", "stop button");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    if (!$("settings").hidden) $("back").click();
    else sky.send("hide");
  }
};
function capture() {
  if (opening) return opening;
  const v = displayVersion;
  opening = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop", "screen capture ended");
    };
    video.srcObject = s;
    await video.play();
  })();
  return opening;
}
// A small grey copy of the screen is enough to see when an action has landed.
const thumbCanvas = document.createElement("canvas");
thumbCanvas.width = 344;
thumbCanvas.height = 144;
let thumbContext;
let baseline;
function thumb() {
  const { width: w, height: h } = thumbCanvas;
  thumbContext ??= thumbCanvas.getContext("2d", { willReadFrequently: true });
  thumbContext.drawImage(video, 0, 0, w, h);
  const { data } = thumbContext.getImageData(0, 0, w, h);
  const grey = new Uint8Array(w * h);
  for (let i = 0; i < grey.length; i++)
    grey[i] = (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) >> 2;
  return grey;
}
function changedPixels(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 12) n++;
  return n;
}
// Wait for the first change, then for the screen to hold still.
async function settle({ min, max, idle = 450 }) {
  const start = performance.now();
  const from = baseline ?? thumb();
  let last = thumb(),
    still = 0,
    changed = false;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const now = thumb(),
      ms = performance.now() - start;
    changed ||= changedPixels(from, now) > 6;
    still = changedPixels(last, now) > 25 ? 0 : still + 1;
    last = now;
    if (ms >= max || (ms >= min && still >= 2 && (changed || ms >= min + idle)))
      return changed;
  }
}
const frameCanvas = document.createElement("canvas");
async function media(kind, arg, fresh = false) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  await capture();
  if (kind === "baseline") return void (baseline = thumb());
  if (kind === "settle") return settle(arg);
  if (kind === "sheet") return sheet(video, arg);
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      // One the user asked for runs on while they say other things.
      current.lasting = typeof arg === "object";
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(
        () => {
          if (current.state === "recording") current.stop();
        },
        (arg.seconds ?? arg) * 1000,
      );
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  const c = kind === "crop" ? document.createElement("canvas") : frameCanvas;
  const r = kind === "crop" ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const scale = kind === "crop" ? 1 : Math.min(1, 2048 / Math.max(w, h));
  const width = Math.max(1, Math.round(((w * r.w) / 1000) * scale));
  const height = Math.max(1, Math.round(((h * r.h) / 1000) * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  return kind === "crop" ? c.toDataURL() : c.toDataURL("image/jpeg", 0.78);
}
sky.on("ui", async (name, data) => {
  if (name === "updateProgress") {
    $("checkUpdates").disabled = !!data;
    $("updateStatus").textContent = data || tr("Updates from GitHub");
    return;
  }
  switch (name) {
    case "setup":
      input.value = data;
      refresh();
      if ($("settings").hidden) $("gear").click();
      break;
    case "reconnect":
      if ($("settings").hidden) openSettings(null, true);
      break;
    case "model":
      displayModel(prefs.provider, data);
      break;
    case "focus":
      input.focus();
      break;
    case "fold":
      document.body?.classList.remove("opening");
      document.body?.classList.add("folding");
      break;
    case "unfold":
      document.body?.classList.remove("folding");
      break;
    case "open": {
      // Coming out of the bubble.
      ended = false;
      const page = document.body;
      page?.classList.remove("opening", "folding");
      void page?.offsetWidth;
      page?.classList.add("opening");
      // The next change of state says again whether to fold.
      resting = undefined;
      break;
    }
    case "listen":
      if (!voice) beginVoice();
      // Opened from the bubble without focus: if voice did not start, fold
      // back.
      if (typeof setTimeout === "function") setTimeout(sizeBar, 500);
      break;
    case "review":
      $("approval").hidden = !data;
      syncResponse();
      break;
    case "status":
      status(data);
      break;
    case "mood": {
      // Idle, listening, thinking or working, as the tray shows it.
      const img = document.querySelector("#command > img");
      if (!img) break;
      const file = data === "thinking" ? "listening" : data;
      img.src = "../assets/states/" + file + ".png";
      img.dataset.mood = data;
      panel.dataset.mood = data;
      break;
    }
    case "whisperUnavailable":
      status(data, true);
      break;
    case "partial":
      preview(data);
      break;
    case "busy":
      if (data && !$("whisperHelp").hidden) status("");
      busy = data;
      refresh();
      break;
    case "reset":
      reset();
      break;
    case "release":
      release();
      break;
    case "cancel":
      if (recorder?.state === "recording" && !recorder.lasting) recorder.stop();
      break;
    case "stopRecording":
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        sky.send(
          "result",
          data.id,
          await media(data.kind, data.arg, data.fresh),
        );
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
input.focus();

input.addEventListener?.("input", sizeBar);
if (typeof MutationObserver === "function") {
  const watch = new MutationObserver(sizeBar);
  for (const id of ["settings", "response", "approval"])
    watch.observe($(id), { attributes: true, attributeFilter: ["hidden"] });
}
sizeBar();
