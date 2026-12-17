#!/bin/bash
# Opens the packaged Mac app and checks that it starts, hears and stays open.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/check
app="$(ls -d dist/mac*/Skydive.app | head -1)"
parts="$app/Contents/Resources/parts"
codesign --verify --deep "$app" && echo "signature ok (ad hoc)"
"$parts/codex/bin/codex" --version
say -o build/check/said.wav --data-format=LEI16@16000 "Open Spotify and play some music"
open -n "$app"
for _ in $(seq 60); do
  curl -sf http://127.0.0.1:8178/health >/dev/null && break
  sleep 1
done
heard="$(curl -sf http://127.0.0.1:8178/inference -F file=@build/check/said.wav -F language=en -F audio_ctx=512 -F response_format=text)"
echo "heard: $heard"
echo "$heard" | grep -qi "spotify"
sleep 5
pgrep -f "Skydive.app/Contents/MacOS/Skydive" >/dev/null && echo "app is open"
screencapture -x build/check/app.png || true
osascript -e 'quit app "Skydive"' || pkill -f "Skydive.app/Contents/MacOS/Skydive" || true
sleep 3
if pgrep -f "parts/whisper/whisper-server" >/dev/null; then
  echo "speech kept running after quitting" && exit 1
fi
echo "quit cleanly"
