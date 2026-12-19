// Common requests with one obvious meaning. These skip the model entirely.
const sites = {
  gmail: "https://mail.google.com/",
  "my email": "https://mail.google.com/",
  "my gmail": "https://mail.google.com/",
  youtube: "https://www.youtube.com/",
  google: "https://www.google.com/",
  "google docs": "https://docs.google.com/document/",
  "google drive": "https://drive.google.com/",
  "google slides": "https://docs.google.com/presentation/",
  "google sheets": "https://docs.google.com/spreadsheets/",
  "google calendar": "https://calendar.google.com/",
  "google classroom": "https://classroom.google.com/",
  "google maps": "https://www.google.com/maps",
  reddit: "https://www.reddit.com/",
  github: "https://github.com/",
  netflix: "https://www.netflix.com/",
  amazon: "https://www.amazon.com/",
  wikipedia: "https://www.wikipedia.org/",
  chatgpt: "https://chatgpt.com/",
  twitter: "https://x.com/",
  instagram: "https://www.instagram.com/",
  twitch: "https://www.twitch.tv/",
};
const search = {
  google: "https://www.google.com/search?q=",
  youtube: "https://www.youtube.com/results?search_query=",
  amazon: "https://www.amazon.com/s?k=",
  spotify: "spotify:search:",
};
const player =
  "(?: (?:the |my |this )?(?:music|song|track|video|audio|spotify|playback|it|that))?(?: (?:on|in) spotify)?";
const media = [
  [
    new RegExp(
      "^(?:pause|stop playing)" +
        player +
        "$|^stop (?:the |my )?(?:music|song)$",
    ),
    "pause",
  ],
  [
    new RegExp(
      "^(?:unpause|resume|continue|keep playing)" +
        player +
        "$|^(?:play|start) (?:the |my )?(?:music|song)$",
    ),
    "play",
  ],
  [
    /^(?:skip|next)(?: (?:this |the )?(?:song|track|one))?$|^(?:play|go to|skip to) the next (?:song|track)$/,
    "next",
  ],
  [
    /^(?:previous|last) (?:song|track)$|^(?:play|go (?:back )?to) the (?:previous|last) (?:song|track)$/,
    "previous",
  ],
];
const before =
  /^(?:uh+|um+|hey|okay|ok|so|yo|alright|now|please|just|hurry(?: up)?(?: and)?|quick(?:ly)?|open ?sky|sky ?dive|can you|could you|will you|would you|i want you to|i need you to|go ahead and|let's|lets) /;
const after =
  / (?:please|for me|thanks|thank you|now|right now|real quick|quickly|hurry(?: up)?|fast|faster|asap|right away|immediately|already|come on)$/;
function plain(input) {
  let text = input
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[.!?,;:]+(?=\s|$)/g, "")
    .replace(/\s+/g, " ");
  while (before.test(text)) text = text.replace(before, "");
  while (after.test(text)) text = text.replace(after, "");
  // "Play, play" or "pause pause pause": said again, not a song name.
  text = text.replace(/^([a-z]+)(?: \1)+$/, "$1");
  return text;
}
const verb =
  "(?:open(?: up)?|go to|pull up|bring up|show(?: me)?|launch|take me to|navigate to|switch to)";
// Whisper often hears "liked songs" as "like songs" or "light songs".
const liked = new RegExp(
  `^(?:${verb} )?(?:my |the )?(?:spotify )?(?:liked|like|light|likes) songs?(?: (?:playlist|page))?(?: (?:in|on|from) spotify)?$`,
);
const site = new RegExp(
  `^${verb} (.+?)(?: (?:in|on|with|using) (?:google )?(chrome))?$`,
);
const named = (text) =>
  text
    .replace(/^(?:my|the|a) /, "")
    .replace(/ and(?: then)?(?: make it| go)?$/, "")
    .replace(
      / (?:(?:in )?an? new tab|window|tab|app|browser|page|screen)s?$/,
      "",
    )
    .trim();
const ahead =
  " ?(?:(?:to|in|into|on|up|at)(?: the)? )?(?:the )?(?:front|forward|top|foreground|focus)(?: of (?:everything|it all))?";
// "Put Chrome back", "bring Chrome to the front", "switch to Chrome".
const fronts = [
  new RegExp(
    `^(?:put|bring|move|get|pull|send)(?: back)? (.+?)(?: back)?(?: up)?${ahead}$`,
  ),
  /^(?:put|bring|get|pull) back(?: up)? (.+)$/,
  /^(?:put|bring|get|pull) (.+?) back(?: up| again)?$/,
  /^(?:go back|back|switch|switch back|return|change) to (.+)$/,
  /^focus(?: on)? (.+)$/,
  new RegExp(`^(.+?)${ahead}$`),
];
const size = {
  maximize: "maximize",
  maximise: "maximize",
  minimize: "minimize",
  minimise: "minimize",
  restore: "restore",
};
const big = "full ?screen";
// What to do with a window, from words like "maximize Chrome".
const places =
  "(?:top|upper|bottom|lower) ?-?(?:left|right)(?: ?hand)?|(?:left|right|top|bottom)(?: ?hand)?(?= (?:side|half|edge|part)|$| of)|(?:left|right|middle|center|centre) third|middle|center|centre";
const placeAt = new RegExp(
  `^(?:(?:can|could) you )?(?:move|put|snap|drag|send|place|stick|dock|throw|slide|shove) (.+?) (?:(?:over |up |down |back )?(?:to|on|in|into|at|onto) )?(?:the )?(?:very |far )?(${places})(?: (?:side|corner|half|quarter|edge|part|hand side))*(?: of (?:the |my )?(?:screen|monitor|desktop|display))?$`,
);
const spotName = (text) =>
  text
    .replace(/upper/, "top")
    .replace(/lower/, "bottom")
    .replace(/ ?hand$/, "")
    .replace(/(top|bottom) ?-?(left|right)/, "$1 $2")
    .replace(/cent(?:er|re)(?= third)/, "middle")
    .replace(/^(?:middle|centre)$/, "center");
const front =
  /^(?:it|this|that|this window|that window|the window|the app|this app)$/;
function placement(text) {
  const both =
    /^(?:put|place|snap|show|open) (.+?) and (.+?) side by side$/.exec(text);
  if (both)
    return {
      what: "place",
      name: named(both[1]),
      spot: "left",
      also: { name: named(both[2]), spot: "right" },
    };
  const two = /^(.+?) and (?:then )?(?:(?:put|move|snap) )?(.+)$/.exec(text);
  if (two) {
    const a = placement(two[1]),
      b = placement("put " + two[2]);
    if (a?.spot && b?.spot && b.name && !a.also)
      return { ...a, also: { name: b.name, spot: b.spot } };
  }
  if (/ on (?:the )?top$/.test(text)) return;
  const m = placeAt.exec(text);
  if (m && !/\b(?:top|front)$/.test(m[1]) && !/ and /.test(m[1]))
    return {
      what: "place",
      name: front.test(m[1]) ? undefined : named(m[1]),
      spot: spotName(m[2]),
    };
  const grow =
    /^make (?:the )?(.+?) (?:window )?(bigger|larger|smaller|wider|narrower|taller|shorter)$/.exec(
      text,
    );
  if (grow && !/^(?:it|this|that|them)$/.test(grow[1]))
    return {
      what: "place",
      name: named(grow[1]),
      spot: grow[2].replace("larger", "bigger"),
    };
}
function windowPlan(input) {
  const text = plain(input);
  const moved = placement(text);
  if (moved) return moved;
  let m =
    /^(?:minimi[sz]e|hide|close) (?:everything|all|all (?:the |my )?(?:other )?windows|everything else)(?: (?:but|except|besides|other than)(?: for)? (.+?))?(?: and (?:then )?(maximi[sz]e|full ?screen|open|show|focus)(?: on)?(?: (?:it|.+))?)?$/.exec(
      text,
    );
  if (m && /^(?:minimi|hide)/.test(text)) {
    if (!m[1]) return /else/.test(text) ? { what: "only" } : { what: "all" };
    const then = /^maxi/.test(m[2] || "")
      ? "maximize"
      : /^full/.test(m[2] || "")
        ? "fullscreen"
        : undefined;
    return { what: "only", name: named(m[1]), then };
  }
  if (/^(?:show (?:me )?(?:my |the )?desktop)$/.test(text))
    return { what: "all" };
  if (new RegExp(`^(?:exit|leave|stop|close|get out of) ${big}$`).test(text))
    return { what: "windowed" };
  m =
    new RegExp(
      `^(?:(?:go|enter|make it|put it in|put it on|turn on) )?${big}(?: mode)?(?: (.+))?$`,
    ).exec(text) ||
    new RegExp(
      `^(?:make|put|open|get) (.+?)(?: in| into| on)? ${big}(?: mode)?$`,
    ).exec(text);
  if (m)
    return {
      what: "fullscreen",
      name: m[1] && !/^(?:it|this|that)$/.test(m[1]) ? named(m[1]) : undefined,
    };
  m = /^(maximi[sz]e|minimi[sz]e|restore) (.+)$/.exec(text);
  if (m)
    return {
      what: size[m[1]],
      name: /^(?:it|this|that|this window|the window)$/.test(m[2])
        ? undefined
        : named(m[2]),
    };
}
// "The playlist", "the one you were playing before": which one takes thought.
const unnamed =
  /^(?:(?:the|my|that|this|a|some) )*(?:(?:correct|right|other|same|last|previous|first|next|whole|study|chill) )*(?:playlists?|albums?|songs?|tracks?|music|one|things?|instrumentals?|radio)$|\b(?:that|which|what) (?:you|i|we|was|were|is)\b|\b(?:before|again|earlier|instead|else)$/;
const vague =
  /^(?:(?:it|this|that|these|those|them|again|more|back|next|now|as|with|against|black|white|chess|games?|videos?|music|sound|something|anything|a|an|some|any|my move|your move)(?= |$)|the (?:first|second|third|next|last|top|video|game|same|other)\b)/;
function quick(input) {
  const text = plain(input);
  if (liked.test(text))
    return {
      do: "go",
      text: "spotify:collection:tracks",
      say: "Opened Liked Songs",
    };
  if (
    /^(?:play|start|shuffle) (?:my |the )?(?:liked|like|light|likes) songs?(?: (?:on|in|from) spotify)?$/.test(
      text,
    )
  )
    return { do: "play", text: "Liked Songs", liked: true };
  if (
    /^(?:(?:go|move|skip|take me) to |open |click |do )?(?:the )?next (?:question |one )?(?:that is |that's )?unanswered(?: question| one)?$/.test(
      text,
    )
  )
    return { do: "next_unanswered" };
  if (text === "play")
    return { do: "media", text: "play", player: "", bare: true };
  for (const [pattern, action] of media)
    if (pattern.test(text))
      return {
        do: "media",
        text: action,
        player: /spotify/.test(text) ? "spotify" : "",
        // "Next" on a quiz or a form is about the page, not the music.
        ...(action !== "pause" &&
          !/\b(?:song|track|music|video|audio|spotify|playback|playing)\b/.test(
            text,
          ) && { bare: true }),
      };
  // "Play this, then go back to that" is more than a song's name.
  const more =
    /\b(?:and|then|after)\b.*\b(?:then|add|go|going|back|queue|pause|stop|skip|open|play|put)\b|\bqueue\b|\b(?:next|after (?:this|that|it)|no lyrics|without (?:the )?(?:lyrics|words))$/;
  const song =
    !more.test(text) &&
    /^play (?:me )?(?:the song )?(.+?)( (?:on|in|from) spotify)?$/.exec(text);
  const list = /^(?:(?:my|the) )?(.+?) playlist$/.exec((song && song[1]) || "");
  if (list && !unnamed.test(song[1]))
    return { do: "play", text: list[1], playlist: true };
  if (
    song &&
    !unnamed.test(song[1]) &&
    (!vague.test(song[1]) || / by /.test(song[1])) &&
    !/ (?:on|in) (?:youtube|chrome|netflix|twitch)\b/.test(song[1])
  )
    return {
      do: "play",
      text: song[1],
      ifFront: !song[2] && !/ by /.test(song[1]),
    };
  if (
    /^(?:stop|quit|you can stop|no more) (?:watching|counting|tracking|keeping (?:count|track))\b/.test(
      text,
    )
  )
    return { do: "watch", stop: true };
  const plan = windowPlan(text);
  if (plan) return { do: "window", ...plan };
  const gone = / (?:completely|fully|for good|all the way)$/;
  const shut =
    /^(?:(completely|fully|force) )?(close|quit|exit|kill)d? (?:out of )?((?:\S+ ){0,2}\S+)$/.exec(
      text.replace(gone, ""),
    );
  if (
    shut &&
    !/^(?:it|this|that|these|those|them|the|a|an|my|all|every\w*|out|up|down|windows?|tabs?|page|menu|full ?screen)\b|\b(?:and|then|tabs?|windows?)\b/.test(
      shut[3],
    )
  )
    return {
      do: "close",
      text: shut[3],
      fully: !!shut[1] || shut[2] === "kill" || gone.test(text),
    };
  if (/^(?:un)?mute(?: (?:the |my )?(?:sound|volume|computer|pc))?$/.test(text))
    return { do: "press", text: "volumemute", say: "Done" };
  const volume =
    /^(?:turn (?:the |my )?(?:volume |music |sound |it )?(up|down)(?: the (?:volume|music|sound))?|volume (up|down)|(?:make it )?(louder|lower|quieter|softer)|(raise|lower) (?:the |my )?(?:volume|music|sound))( a (?:little|bit|little bit))?$/.exec(
      text,
    );
  if (volume) {
    const way = volume.slice(1, 5).find(Boolean);
    const up = ["up", "louder", "raise"].includes(way);
    return {
      do: "press",
      text: up ? "volumeup" : "volumedown",
      times: volume[5] ? 3 : 6,
      say: up ? "Louder" : "Quieter",
    };
  }
  const tab =
    /^(?:open|make|start|create|get)(?: up)? (?:a |another )?new tab(?: (?:in|on) (?:google )?chrome)?(?: and| then|,)+ (.+)$/.exec(
      text,
    );
  if (tab) {
    const next = quick(tab[1]) || quick("open " + tab[1]);
    return next?.do === "go" ? next : undefined;
  }
  const page = site.exec(
    text.replace(/ (?:in|on) (?:a |another )?new tab$/, ""),
  );
  if (page && Object.hasOwn(sites, page[1]))
    return { do: "go", text: sites[page[1]], say: "Opened " + page[1] };
  const on =
    /^(?:search(?: up)?(?: for)?|look up) (.+?) (?:on|in) (google|youtube|amazon|spotify)$/.exec(
      text,
    );
  const first = /^search (google|youtube|amazon|spotify) for (.+)$/.exec(text);
  const google =
    /^google (?!docs|drive|slides|sheets|calendar|classroom|maps|chrome)(.+)$/.exec(
      text,
    );
  const [where, what] = on
    ? [on[2], on[1]]
    : first
      ? [first[1], first[2]]
      : google
        ? ["google", google[1]]
        : [];
  if (what)
    return {
      do: "go",
      text: search[where] + encodeURIComponent(what),
      say: `Searched ${where} for ${what}`,
    };
  // Tidying icons needs judgement, not an app called "clean up my desk".
  if (/\b(?:desktop|icons?)\b/.test(text)) return;
  for (const pattern of fronts) {
    const m = pattern.exec(text);
    if (m && named(m[1]).length > 1)
      return { do: "open", text: named(m[1]), exact: true };
  }
  const open =
    /^(?:open(?: up)?|launch|start|show(?: me)?) (?:the |my )?(.{2,40}?)(?: app)?$/.exec(
      text,
    );
  // Only an exact app name counts. Anything else goes to the model.
  if (open)
    return {
      do: "open",
      text: named(open[1]),
      exact: true,
      say: "Opened " + open[1],
    };
}
const stopWords =
  /^(?:(?:ok|okay|no|hey|please|skydive|wait|just|oh) )*(?:stop|cancel|never ?mind|quit it|hold on|hold up|wait|abort|enough|that's enough|thats enough|forget (?:it|about it|that))(?: (?:it|that|this|now|please|stop|wait|there|right there|everything|doing (?:that|this|it)|skydive))*$/;
// How such a request begins. Enough to hold still until the rest is heard.
const halting =
  /^(?:(?:ok|okay|hey|please|skydive|oh) )*(?:stop|wait|cancel|no|hold|never ?mind|don't|dont|not that|actually|abort)\b/;
// Someone who stops here is still talking.
const unfinished =
  /(?:^|\s)(?:the|an?|to|and|or|of|my|your|with|for|then|into|from|because|but|if|when|whenever|on the|in the|asking|saying|telling|ask|say|tell (?:him|her|them|it))$/;
// "Be", "letter C", "D and next": picking one of the lettered choices on screen.
const letters = {
  a: "a ay eh",
  b: "b be bee",
  c: "c see sea",
  d: "d dee",
  e: "e ee",
};
function letter(text) {
  const m =
    /^(?:(?:um|uh|ok|okay|so|its|it's|it is|i think|pick|select|choose|click|go with|the|letter|choice|answer|option|number|is) )*(\S+?)(?: (?:(?:and then|and|then|in|on) )?(?:(?:the|go|to) )*(next.*))?$/.exec(
      text,
    );
  const hit =
    m && Object.keys(letters).find((k) => letters[k].split(" ").includes(m[1]));
  return hit && { letter: hit.toUpperCase(), rest: m[2] || "" };
}
// The choices on the page, by letter. Only when there is more than one.
function choices(state) {
  const found = {};
  for (const i of state?.items || []) {
    if (!state.windows?.[i[6]]?.front) continue;
    const m =
      /^\(?([a-e])(?:[.):]|$)|^(?:choice|option|answer) ([a-e])(?:\W|$)/i.exec(
        i[1].trim(),
      );
    const key = (m?.[1] || m?.[2])?.toUpperCase();
    if (key && (!found[key] || i[1].length < found[key][1].length))
      found[key] = i;
  }
  return found.A && found.B ? found : {};
}
const correction =
  /^(?:(?:oh|ok|okay|hey|skydive) )*(?:no|nope|actually|wait|instead|not that|not there|i meant|i said|wrong|stop|don't|dont|undo|go back|cancel)\b/;
// What to take off the screen: "all", "it", or a name like "apple".
function removal(input) {
  const text = plain(input);
  const m =
    /^(?:remove|hide|delete|erase|clear|take|get rid of|lose|drop) (?:off |away |down )?(?:(?:the|my|that|this|your|all|of) )*(.+?)(?: (?:off|away|down|from|out of)(?: .+)?)?$/.exec(
      text,
    );
  if (!m) return;
  const what = m[1].replace(
    /^(?:picture|image|drawing)s? of (?:an? |the )?/,
    "",
  );
  if (
    /^(?:everything|them|those|these|drawings?|pictures?|images?|screen|overlays?|stickers?)$/.test(
      what,
    )
  )
    return /^(?:drawing|picture|image|overlay|sticker)$/.test(what)
      ? "it"
      : "all";
  return /^(?:it|that|this)$/.test(what) ? "it" : what;
}
module.exports = {
  removal,
  quick,
  windowPlan,
  plain,
  stopWords,
  halting,
  unfinished,
  letter,
  choices,
  correction,
  sites,
};
