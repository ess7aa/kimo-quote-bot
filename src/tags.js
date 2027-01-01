// Hashtags about what the picture says, never about the music genre.
const GENRE = /^#(deep|afro|melodic|organic|progressive|tech)?house(music)?$|^#(chill|lounge|edm|electronic|dance)(music|vibes)?$|^#(house|edm|dj|producer|newmusic|nowplaying)\w*$/i;
const THEMES = [
  [/\b(heal|hurt|broken|scar|wound)(s|ed|ing|ly)?\b/i, "#Healing"],
  [/\b(peace|calm|quiet|silence|silent|still|breathe|breathing|breath)(s|ed|ing|ly)?\b/i, "#InnerPeace"],
  [/\b(slow|slowly|patient|patience|wait|late|behind|season|bloom|grow|root|seed)(s|ed|ing|ly)?\b/i, "#TrustTheTiming"],
  [/\b(rest|tired|sleep|pause|stop|enough)(s|ed|ing|ly)?\b/i, "#RestIsOkay"],
  [/\b(strong|strength|storm|survive|stand|rise|rising|carry|brave|fight)(s|ed|ing|ly)?\b/i, "#InnerStrength"],
  [/\b(let go|letting go|goodbye|leave|left|release)(s|ed|ing|ly)?\b/i, "#LettingGo"],
  [/\b(begin|start|again|new|tomorrow|restart|first)(s|ed|ing|ly)?\b/i, "#NewBeginnings"],
  [/\b(you are|yourself|self|worth|mirror|proud)(s|ed|ing|ly)?\b/i, "#SelfWorth"],
  [/\b(road|drive|map|journey|miles|walk|way|lost)(s|ed|ing|ly)?\b/i, "#TheJourney"],
  [/\b(sea|ocean|wave|tide|river|rain|sky|sun|star|moon|mountain|desert)(s|ed|ing|ly)?\b/i, "#NatureHeals"],
  [/\b(morning|coffee|tea|wake)(s|ed|ing|ly)?\b/i, "#MorningThoughts"],
  [/\b(night|tonight|midnight|dream)(s|ed|ing|ly)?\b/i, "#LateNightThoughts"],
  [/\b(song|music|playlist|melody|listen)(s|ed|ing|ly)?\b/i, "#MusicHeals"],
  [/\b(love|heart|kind|friend|home|mother|father|family)(s|ed|ing|ly)?\b/i, "#FromTheHeart"],
];
const FILL = ["#LifeQuotes", "#WordsToLiveBy", "#DailyReminder", "#QuotesToRemember"];

/** The caption with 4 hashtags: the name, and three that fit the words of the picture. */
export function retag(caption, text) {
  const all = caption.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const body = caption.replace(/(\s*#[\p{L}\p{N}_]+)+\s*$/u, "").trimEnd();
  const own = THEMES.map(([re, tag]) => [text.search(re), tag]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]).map(([, tag]) => tag).slice(0, 2);
  const kept = all.filter((t) => !GENRE.test(t) && !/^#kimosounds$/i.test(t));
  const fill = FILL[[...text].reduce((n, ch) => n + ch.charCodeAt(0), 0) % FILL.length];
  const seen = new Set(), tags = ["#KimoSounds", ...own, ...kept, fill].filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 4);
  return `${body}\n\n${tags.join(" ")}`;
}
