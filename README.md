<p align="center"><img src="assets/skydive.png" width="120" alt="Skydive logo"></p>

# Skydive (unofficial)

Control your computer by talking to it. Say "open YouTube in a new tab", "play Imagine on Spotify", "clean up my desktop" or "count my deaths in this game", and it does it.

**This is a fan project. It is not made by, connected to or supported by OpenAI.** It is a modified version of [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and contributors (MIT licence).

## Install

You need your own ChatGPT account. A paid plan gives you more use before you hit its limits.

### Windows 10 or 11

1. Download **Skydive-Setup-1.0.0.exe** from [Releases](../../releases/latest) and open it.
2. Windows will probably say "Windows protected your PC", because the app isn't signed by a registered company. Click **More info**, then **Run anyway**.
3. The first time, your browser opens ChatGPT's own sign-in page. Sign in there. Skydive never sees your password.
4. Skydive waits as a small half bubble at the top middle of the screen. Click it and say something.

### Mac with Apple silicon

**The Mac version is new.** It passed automatic checks on a Mac with macOS 15: it opens, understands speech, clicks, types, moves, resizes and closes windows, runs commands, arranges desktop icons and opens websites. Nobody has used it signed in to ChatGPT on a Mac yet, and Spotify, counting and pictures that follow your hand are untested there. It does not run on older Intel Macs.

1. Download the **.dmg** from [Releases](../../releases/latest), open it and drag Skydive to Applications.
2. Open Skydive. macOS will block it the first time, because it isn't signed by a registered developer. Go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. If it says Skydive is damaged instead, open Terminal, run `xattr -cr /Applications/Skydive.app` and open it again.
3. Allow **Accessibility** (to click and type), **Screen Recording** (to see the screen) and **Microphone** when asked. It also asks to control **Finder** (for desktop icons) and **Spotify**. Then quit and reopen Skydive.
4. Sign in to ChatGPT on the page that opens in your browser, then click the half bubble at the top middle of the screen.

## What it can do

| Say | What happens |
| --- | --- |
| "Put Chrome in front", "minimize everything but Chrome" | Switches and arranges windows |
| "Put Chrome on the left and Spotify on the right" | Moves and resizes them |
| "Drag this file into that folder", "draw a house" | Drags things and draws |
| "Open YouTube and search for rain sounds" | Opens YouTube while you are still talking, then does the rest |
| "No, the blue one", "also add socks" (while it works) | Changes course or adds it, without starting over |
| "What do I have to do this week?" | Reads the whole page, also the part you have to scroll to, and answers |
| "Play this until I have 300 points" | Plays games that wait for your move, many keys at a time |
| "Make me a countdown timer" | Writes a small page, list or table in Documents, Skydive, and opens it |
| "Record the next 20 seconds" | Saves a video of the screen in Videos |
| "Clean up my desktop", "put it back" | Groups your icons neatly, and can undo it |
| "Play Imagine by John Lennon", "play my road trip playlist", "pause" | Controls Spotify |
| "Play Riptide next, then go back to this playlist" | Adds to Spotify's queue |
| "Close Chrome", "close Discord completely" | Closes an app, or also ends it in the background |
| "What's using the most memory?" | Runs a command and tells you the answer |
| "Letter B", "next unanswered question" | Answers and moves through practice quizzes with lettered choices and a "Question 12 of 50" button |
| "Whenever I say next, do ..." | Follows your rule until you close Skydive |
| "Put an apple in my hand" (with the camera open) | Puts a picture on screen that follows your hand |
| "Count my deaths", "tell me when the download is done" | Keeps watching. Counts are estimates and can miss some |
| "What does this error mean?" | Answers from what is on screen |
| "Stop", or Escape twice | Stops right away and keeps listening |

Click the bubble and Skydive opens and listens. Stop it with the microphone button or Escape, and it folds back into the bubble. The bubble slides out of view after a while and comes back when you point at the top middle of the screen. Click the Skydive icon in the bar for Settings, and press Ctrl+Space to type instead of talking.

On Windows, Skydive has a pointer of its own. In Chrome and many other programs you can keep using your mouse and keyboard while it works in another window. Dragging things from place to place, and programs that only react to a real mouse or keyboard, like Settings, borrow yours for a moment.

## Before you use it

- **It acts without asking.** It clicks and types as you, straight away. It won't press buttons like Send, Delete, Buy or Submit unless you asked for that or said yes, but it can still get things wrong, for example when a button has an unusual name or Enter sends a message. You can turn on approvals in Settings.
- **It can run commands.** It uses PowerShell, or the shell on a Mac, to look things up, end programs and open settings pages. It only deletes, overwrites, downloads, installs or shuts down if your request asks for that. Commands about passwords, admin rights and security settings are blocked. These checks look at the words in a command, so they can miss something.
- **What leaves your computer.** When you ask for something, a screenshot and a list of what is on screen go to ChatGPT through your account, along with the song that is playing and your Spotify playlist names when you talk about music. While it counts or watches something, it sends pictures every few seconds. Close anything private first. Picture requests search [Openverse](https://openverse.org).
- **What stays.** Your voice is turned into text on your own computer and is not saved or sent. Screen recordings are only made when you ask, and stay in your Videos folder.
- It uses your ChatGPT plan's limits. It runs on GPT-6.1 Terra, or GPT-6 Luna if your account doesn't have Terra. You can choose another model in Settings.

## If something is wrong

- **It doesn't hear you:** choose the right microphone in Settings.
- **It says speech isn't ready:** wait a few seconds after opening it and press the microphone again.
- **The sign-in page didn't finish:** press the microphone again.
- **You want another ChatGPT account:** Settings → Connection → **Change account**. Only Skydive changes. The ChatGPT app and Codex keep theirs.
- **You run out of ChatGPT use:** Settings → Connection → **Add backup account**. When one account reaches its limit, Skydive goes on with the next, and goes back to the first once it is free again. Sign in to each in a private window, so you pick the right account. OpenAI's terms forbid getting around usage limits, so using backup accounts may put those accounts at risk.
- **It can't click in Task Manager:** Windows blocks that. Say "close … completely" instead.
- **Remove it:** Windows Settings → Apps → Skydive (unofficial). On a Mac, drag it to the Trash.

## Build it yourself

Needs Node.js 24.

```
npm ci
npm test
npm run dist:win
```

On a Mac, with Xcode's command line tools and CMake, use `npm run dist:mac`. On Windows keep the folder's path short. The build downloads Codex CLI, whisper.cpp and the Whisper speech model, and checks each download's fingerprint.

## Licence

MIT, see [LICENSE](LICENSE). What is inside the installer is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
