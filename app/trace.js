// Local diagnostics only. Never records screenshots or audio.
const fs = require("node:fs");
let file;
function open(path) {
  file = path;
  try {
    if (fs.statSync(file).size > 2_000_000) fs.renameSync(file, file + ".old");
  } catch {}
}
function trace(event, data = {}) {
  if (!file) return;
  const row = {
    t: Math.round(performance.now()),
    at: new Date().toISOString(),
    event,
    ...data,
  };
  fs.appendFile(file, JSON.stringify(row) + "\n", () => {});
}
module.exports = { open, trace };
