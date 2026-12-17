// Collects what the installed app carries: speech recognition, its model,
// Codex and, on a Mac, the control helper. Downloads are checked against the
// fingerprints below before anything is unpacked.
//   node scripts/parts.js win32|darwin [--downloads DIR] [--codex VENDOR_DIR]
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const [target = process.platform, ...rest] = process.argv.slice(2);
const option = (name) => {
  const i = rest.indexOf("--" + name);
  return i < 0 ? null : path.resolve(rest[i + 1]);
};
const downloads = option("downloads") || path.join(root, "build", "downloads");
const out = path.join(root, "build", "parts-" + target);
const codexVersion = "0.170.0";
const files = {
  model: {
    name: "ggml-small-q5_1.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin",
    sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
  },
  whisper: {
    name: "whisper-bin-x64.zip",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
  },
  codex: {
    win32: {
      name: "codex-win32-x64.tgz",
      url: `https://registry.npmjs.org/@openai/codex/-/codex-${codexVersion}-win32-x64.tgz`,
      sha512:
        "eNlCGvSTKMegqo1R0PPfAf0jOQp8OGfWH8WX2UyTtRN6E/YOecJnz4n1X9lIb02O8Zda/Lv6/WST7+8mufTVSw==",
    },
    darwin: {
      name: "codex-darwin-arm64.tgz",
      url: `https://registry.npmjs.org/@openai/codex/-/codex-${codexVersion}-darwin-arm64.tgz`,
      sha512:
        "sQyOGJabAUTEWCKe1O6GNsE7NKnHCHSjzLrazfYUgw8OFsFDeAQGVEwzvpXTK1yW1hJiLLAMRzC/W2Vu7m9DwQ==",
    },
  },
};
function find(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) {
      const hit = find(file, name);
      if (hit) return hit;
    } else if (e.name === name) return file;
  }
}
async function get({ name, url, sha256, sha512 }) {
  const file = path.join(downloads, name);
  const right = () => {
    const bytes = fs.readFileSync(file);
    const sum = createHash(sha256 ? "sha256" : "sha512").update(bytes);
    return sum.digest(sha256 ? "hex" : "base64") === (sha256 || sha512);
  };
  const known = find(downloads, name);
  if (known && known !== file) fs.copyFileSync(known, file);
  if (!fs.existsSync(file) || !right()) {
    console.log("Downloading " + name);
    const reply = await fetch(url);
    if (!reply.ok) throw Error(`${name}: ${reply.status}`);
    fs.writeFileSync(file, Buffer.from(await reply.arrayBuffer()));
    if (!right()) {
      fs.rmSync(file);
      throw Error(name + " does not match its fingerprint.");
    }
  }
  return file;
}
function unpack(file, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // Windows' own tar reads both zip and tgz. Git's copy does not read zip.
  const tar =
    process.platform === "win32"
      ? path.join(process.env.SystemRoot, "System32", "tar.exe")
      : "tar";
  execFileSync(tar, ["-xf", file, "-C", dir]);
  return dir;
}
(async () => {
  fs.mkdirSync(downloads, { recursive: true });
  fs.rmSync(out, { recursive: true, force: true });
  const speech = path.join(out, "whisper");
  fs.mkdirSync(speech, { recursive: true });
  fs.mkdirSync(path.join(out, "codex", "bin"), { recursive: true });
  fs.copyFileSync(await get(files.model), path.join(speech, "model.bin"));

  const vendor =
    option("codex") ||
    unpack(await get(files.codex[target]), path.join(root, "build", "codex"));
  const exe = target === "win32" ? ".exe" : "";
  const codex = path.join(out, "codex", "bin", "codex" + exe);
  fs.copyFileSync(find(vendor, "codex" + exe), codex);
  // Codex looks for this next to itself when a model asks for it.
  const host = find(vendor, "codex-code-mode-host" + exe);
  if (host)
    fs.copyFileSync(
      host,
      path.join(out, "codex", "bin", "codex-code-mode-host" + exe),
    );

  if (target === "win32") {
    const dir = path.dirname(
      find(
        unpack(await get(files.whisper), path.join(root, "build", "whisper")),
        "whisper-server.exe",
      ),
    );
    for (const name of fs.readdirSync(dir))
      if (/^(?:whisper-server\.exe|whisper\.dll|ggml.*\.dll)$/.test(name))
        fs.copyFileSync(path.join(dir, name), path.join(speech, name));
    // Speech needs Microsoft's C++ runtime. New PCs don't always have it.
    for (const name of [
      "msvcp140.dll",
      "vcruntime140.dll",
      "vcruntime140_1.dll",
      "vcomp140.dll",
    ])
      fs.copyFileSync(
        path.join(process.env.SystemRoot, "System32", name),
        path.join(speech, name),
      );
  } else {
    // scripts/build-mac.sh makes these two on the Mac itself.
    for (const [from, to] of [
      ["whisper-server", path.join(speech, "whisper-server")],
      ["desk", path.join(out, "desk")],
    ]) {
      fs.copyFileSync(path.join(root, "native", "build", from), to);
      fs.chmodSync(to, 0o755);
    }
    for (const name of fs.readdirSync(path.join(out, "codex", "bin")))
      fs.chmodSync(path.join(out, "codex", "bin", name), 0o755);
  }
  const size = (dir) =>
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .reduce(
        (n, e) => n + fs.statSync(path.join(e.parentPath, e.name)).size,
        0,
      );
  console.log(`Ready: ${out} (${Math.round(size(out) / 1e6)} MB)`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
