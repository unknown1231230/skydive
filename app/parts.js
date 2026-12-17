// Programs shipped inside the installed app: speech recognition, Codex and the
// Mac control helper. Running from source finds none and uses what is installed.
const fs = require("node:fs");
const path = require("node:path");

function part(...names) {
  for (const root of [
    process.env.SKYDIVE_PARTS,
    process.resourcesPath && path.join(process.resourcesPath, "parts"),
    path.join(__dirname, "..", "native", "build"),
  ]) {
    const file = root && path.join(root, ...names);
    if (file && fs.existsSync(file)) return file;
  }
}
const exe = process.platform === "win32" ? ".exe" : "";
module.exports = { part, exe };
