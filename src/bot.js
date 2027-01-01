// Kimo Sounds quote bot. Runs every few minutes on GitHub Actions:
//  1. reads the buttons pressed in Telegram (approve / reject / other design),
//  2. plans 4 Facebook posts a day at changing times (Morocco time),
//  3. before each time, writes a new quote with Claude, draws a card and sends it to Telegram,
//  4. an approved card is scheduled on the Facebook page through Zernio.
// Everything it remembers is in data/state.json (committed back by the workflow).
import "./net.js"; // first: retries for every request below
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { retag } from "./tags.js";
import { DESIGN_NAMES } from "./designs.js";
import { SITE, carouselOf, renderSongs, siteSongs, songPage } from "./songs.js";
import { renderCard } from "./render.js";
import { SCENES, FIELDS } from "./scenes.js";
import { invent } from "./invent.js";
import { open, publicKey, seal } from "./vault.js";
import { ALL_DESIGNS, COMMANDS, HELP, HOUR, MIN, TZ, buttons, dayKey, designsMessage, hhmm, localTime, timeButtons, when } from "./shared.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = path.join(ROOT, "data", "state.bin"), OLD_STATE = path.join(ROOT, "data", "state.json"), PUB_FILE = path.join(ROOT, "data", "library.pub");
const LIBRARY = path.join(ROOT, "library"); // ready designs, sealed; each one is deleted after it is posted or refused
const EXAMPLES = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "examples.json"), "utf8"));

const env = (k, d = "") => (process.env[k] ?? d).trim();
const TG = `${env("TG_API", "https://api.telegram.org")}/bot${env("TELEGRAM_BOT_TOKEN")}`;
const CHAT = env("TELEGRAM_CHAT_ID");
const ZERNIO = env("ZERNIO_API", "https://zernio.com/api/v1");
const ZERNIO_V2 = env("ZERNIO_API_V2", "https://api.zernio.com/v2");
const ZKEY = env("ZERNIO_API_KEY");
const SONG_FILE = "data/songs.bin"; // ready song posts, sealed
const MODEL = env("CLAUDE_MODEL") || "claude-sonnet-5-6";
let NOW = Number(env("BOT_NOW")) || Date.now();

const LEAD = 3 * HOUR;        // the card is sent about 3 hours before its time
const LEAD_AUTO = 12 * HOUR;  // morning cards post themselves: shown the evening before
const LATE_OK = 6 * HOUR;     // approved up to 6 hours late: posted right away
// Morocco time: 2 between 6 and 10 in the morning (posted without asking), 2 in the evening and 1 between 2 and 5 (need a yes).
const GAP = 2 * HOUR;         // at least this long between the two morning posts
const WINDOWS = [["06:00", "07:45"], ["08:00", "10:00"], ["18:00", "20:00"], ["20:30", "22:30"]];
const NOON = ["14:00", "17:00"]; // the 5th slot (last in the list): only "they asked me… I said…" pictures
const THEMES = ["patience", "rising slowly", "night drives", "the sea", "the moon", "healing", "self-trust", "silence",
  "music as medicine", "the long road", "starting again", "quiet strength", "letting go", "home", "the desert", "time"];

// ───────── state ─────────
const TOKEN = env("TELEGRAM_BOT_TOKEN");
const state = fs.existsSync(STATE_FILE) ? open(TOKEN, fs.readFileSync(STATE_FILE)) : fs.existsSync(OLD_STATE) ? JSON.parse(fs.readFileSync(OLD_STATE, "utf8")) : {};
state.tgOffset ??= 0;
state.days ??= {};      // "2027-01-05": [epoch ms of the 4 slots]
state.cards ??= [];     // every card sent, newest last
state.history ??= [];   // every quote ever sent (never repeated)
state.concepts ??= [];  // designs invented by Claude
state.deck ??= [];      // designs not used yet in this round
let changed = false;
const save = () => { changed = true; };

function planDay(key) {
  if (state.days[key]) {
    // days planned before the afternoon post existed
    if (state.days[key].length === 4 && localTime(key, NOON[0]) > NOW) { state.days[key].push(noonTime(key)); save(); }
    return;
  }
  state.days[key] = WINDOWS.map(([a, b]) => pick(localTime(key, a), localTime(key, b)));
  state.days[key][1] = secondMorning(key, state.days[key][0]);
  state.days[key].push(noonTime(key));
  save();
}
const pick = (from, to) => Math.round((from + Math.random() * (to - from)) / MIN) * MIN;
const secondMorning = (key, first) => pick(Math.max(first + GAP, localTime(key, WINDOWS[1][0])), localTime(key, WINDOWS[1][1]));
/** Between 2 and 5, and at least two hours before the first evening post. */
const noonTime = (key) => pick(localTime(key, NOON[0]), Math.min(localTime(key, NOON[1]), state.days[key][2] - GAP));
const isNoon = (at) => state.days[dayKey(at)]?.[4] === at;
/** Days already planned get the new morning times; cards that were sent move with them. */
async function replanMornings() {
  for (const key of Object.keys(state.days)) {
    if (key <= dayKey(NOW)) continue;
    const old = state.days[key], card = (at) => state.cards.find((c) => c.at === at && (c.status === "pending" || c.status === "scheduled"));
    if (card(old[1])?.status === "scheduled") continue;
    const first = card(old[0])?.status === "scheduled" ? old[0] : pick(localTime(key, WINDOWS[0][0]), localTime(key, WINDOWS[0][1]));
    const fresh = [first, secondMorning(key, first)], moved = [card(old[0]), card(old[1])];
    state.days[key] = [...fresh, ...old.slice(2)];
    for (const [i, c] of moved.entries()) {
      if (!c || c.at === fresh[i]) continue;
      c.at = fresh[i];
      if (c.msgId) await tg("editMessageCaption", { chat_id: CHAT, message_id: c.msgId, caption: cardCaption(c), reply_markup: buttons(c.id) }).catch((e) => console.error(e.message));
    }
  }
}

// ───────── Telegram ─────────
async function tg(method, body, form) {
  const res = await fetch(`${TG}/${method}`, form ? { method: "POST", body: form } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  return data.result;
}
const say = (text, extra = {}) => tg("sendMessage", { chat_id: CHAT, text, ...extra });

const isMorning = (at) => hhmm(at) <= "10:00";
const isAuto = (at) => isMorning(at) && !state.autoOff;

// ───────── ready designs ─────────
const libFile = (id) => path.join(LIBRARY, `${id}.bin`);
const libRead = (id) => { try { return open(TOKEN, fs.readFileSync(libFile(id))); } catch { return null; } };
function libFree() {
  const busy = new Set(state.cards.filter((c) => c.lib && (c.status === "pending" || c.status === "scheduled")).map((c) => c.lib));
  return fs.existsSync(LIBRARY) ? fs.readdirSync(LIBRARY).filter((f) => f.endsWith(".bin")).map((f) => f.slice(0, -4)).filter((id) => !busy.has(id)) : [];
}
// the file name starts with the group: library/<group>-<id>.bin (the first ones have no group)
const GROUPS = { talk: "💬 سألوني… قلت", morning: "🌅 صباح", music: "🎵 موسيقى", nature: "🌿 طبيعة وسفر", evening: "🏠 بيت ومساء", mix: "✨ منوّعة", new: "🆕 جديدة" };
const groupOf = (id) => (id.includes("-") ? id.split("-")[0] : "mix");
function libText() {
  const n = {}, ids = libFree();
  for (const id of ids) n[groupOf(id)] = (n[groupOf(id)] ?? 0) + 1;
  return [`🗃 تصاميم جاهزة: ${ids.length}`, ...Object.keys(GROUPS).filter((g) => n[g]).map((g) => `${GROUPS[g]}: ${n[g]}`)].join("\n");
}
/** A ready design that suits the hour: no "tonight" in the morning, no "good morning" in the evening. */
function fromLibrary(at) {
  const talks = libFree().filter((x) => groupOf(x) === "talk").sort(() => Math.random() - 0.5);
  if (isNoon(at)) for (const id of talks) { const d = libRead(id); if (d) return { lib: id, text: d.text, ar: d.ar, caption: d.caption }; }
  const wrong = isMorning(at) ? /tonight|night|moon|3 a\.m|stars|dream|sleep/i : /morning/i;
  const not = isMorning(at) ? "evening" : "morning";
  // a different group than the card before, when there is one
  const same = (id) => (groupOf(id) === state.lastGroup ? 1 : 0);
  for (const id of libFree().filter((x) => groupOf(x) !== not && groupOf(x) !== "talk").map((x) => [x, same(x) + Math.random()]).sort((a, b) => a[1] - b[1]).map((x) => x[0])) {
    const d = libRead(id);
    if (d && !wrong.test(d.text)) { state.lastGroup = groupOf(id); return { lib: id, text: d.text, ar: d.ar, caption: d.caption }; }
  }
  return null;
}
/** Used or refused: the design is deleted. */
function libDrop(c) { if (c.lib) { fs.rmSync(libFile(c.lib), { force: true }); delete c.lib; save(); } }
const picture = (c) => renderCard(c.lib ? { ...c, svg: libRead(c.lib)?.svg } : c);

const plain = (t) => t.replace(/\*/g, "");
/** "21:45", "غدا 10:30", "٢١:٤٥" -> epoch ms (a time already passed today = tomorrow). */
function parseTime(text) {
  const t = text.replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).trim();
  const m = t.match(/^(غدا|غداً|بكرة|tomorrow)?\s*(\d{1,2})(?:[:.h،,](\d{2}))?$/i);
  if (!m || +m[2] > 23 || +(m[3] ?? 0) > 59) return null;
  const hm = `${m[2]}:${m[3] ?? "00"}`;
  let at = localTime(dayKey(m[1] ? NOW + 24 * HOUR : NOW), hm);
  if (at <= NOW) at = localTime(dayKey(NOW + 24 * HOUR), hm);
  return at;
}
function cardCaption(c, note = "") {
  const n = [...(state.days[dayKey(c.at)] ?? [])].sort((a, b) => a - b).indexOf(c.at) + 1;
  return [
    note || `🗓 ${when(c.at)}${n ? ` · المنشور ${n} من ${state.days[dayKey(c.at)].length}` : ""}${c.auto ? "\n🤖 تُنشر تلقائياً. إن لم تعجبك اضغط ❌" : ""}`,
    "", ...(c.data || c.design === "svg" ? [] : [plain(c.text), ""]), `🔤 المعنى: ${c.ar}`, "", "📝 النص الذي سيُنشر:", c.caption,
  ].join("\n").slice(0, 1024);
}
async function sendCard(c) {
  if (c.song) return sendSongs(c);
  const img = await picture(c);
  const form = new FormData();
  form.append("chat_id", CHAT);
  form.append("caption", cardCaption(c));
  form.append("reply_markup", JSON.stringify(buttons(c.id)));
  form.append("photo", new Blob([img], { type: "image/jpeg" }), "card.jpg");
  const msg = await tg("sendPhoto", null, form);
  c.msgId = msg.message_id;
  save();
}
/** Changes the text under a card and takes its buttons away. */
async function closeCard(c, note) {
  if (!c.msgId) return;
  if (c.song) await tg("editMessageText", { chat_id: CHAT, message_id: c.msgId, text: songText(c, note), reply_markup: { inline_keyboard: [] }, link_preview_options: { is_disabled: true } }).catch(() => {});
  else await tg("editMessageCaption", { chat_id: CHAT, message_id: c.msgId, caption: cardCaption(c, note), reply_markup: { inline_keyboard: [] } }).catch(() => {});
}

// ───────── posts about his songs (Tuesday, Friday and Sunday evening) ─────────
const SONG_DAYS = { 2: ["album"], 5: ["vote"], 0: ["song", "list"] };
const SONG_NAMES = { album: "🎵 ألبوم مشاعر (5 صور)", vote: "🗳 أي جملة تشبهك؟", list: "🎧 قائمة استماع", song: "💿 أغنية واحدة في 5 صور" };
/** The kinds of song post for this time, or null when it is a normal slot. */
function songDay(at) {
  const key = dayKey(at);
  if (state.days[key]?.[2] !== at) return null;
  return SONG_DAYS[new Date(`${key}T12:00:00Z`).getUTCDay()] ?? null;
}
const songFile = () => (fs.existsSync(SONG_FILE) ? open(TOKEN, fs.readFileSync(SONG_FILE)) : { posts: [], known: [] });
function songTags(p) { return { album: "#KimoSounds #SongsForTheSoul #FeelEveryWord", vote: "#KimoSounds #WhichOneAreYou #WordsThatHeal", list: "#KimoSounds #SaveThisPlaylist #MusicHeals", song: "#KimoSounds #SongLyrics #FeelEveryWord" }[p.type]; }

/** Five lines of one song, chosen by Claude but always word for word from the site. */
async function songFromSite(k, isNew) {
  const { title, lyrics } = await songPage(k);
  const lines = [...new Set(lyrics)].filter((l) => l.length >= 12 && l.length <= 60);
  if (lines.length < 5) return null;
  const schema = { type: "object", additionalProperties: false, required: ["picks", "caption"], properties: { caption: { type: "string" }, picks: { type: "array", items: { type: "object", additionalProperties: false, required: ["n", "ar"], properties: { n: { type: "integer" }, ar: { type: "string" } } } } } };
  const out = await ask(`You choose lines for a Facebook post of Kimo Sounds, an independent Moroccan producer. From the numbered lines of his song pick the 5 strongest that each make sense alone, in the order of the song: "n" is the number, "ar" a natural Arabic translation for the artist. "caption": one short warm English sentence with 1 emoji that names the song${isNew ? " and says it is new" : ""}; no hashtags, no links.`,
    `Song: ${title}\n\n${lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}`, schema);
  const picks = (out?.picks ?? []).filter((p, i, a) => lines[p.n - 1] && a.findIndex((x) => x.n === p.n) === i).slice(0, 5);
  if (picks.length < 5) return null;
  return { id: `site-${k}`, type: "song", title, ar: isNew ? "أغنية جديدة من موقعك" : "أغنية واحدة وخمس جمل", caption: out.caption.trim(), cta: "", items: picks.map((p) => ({ k, name: title, line: lines[p.n - 1], ar: p.ar.trim() })) };
}
/** The ready posts are finished: Claude chooses a theme, songs and lines; the words still come from the site. */
async function inventSongPost(type, file) {
  const want = type === "list" ? 5 : 4, old = new Set([...file.posts.flatMap((p) => p.items.map((i) => i.line)), ...(state.songLines ?? [])].map((l) => l.replace(/\n/g, " ").toLowerCase()));
  const songs = [];
  for (const k of (await siteSongs()).sort(() => Math.random() - 0.5).slice(0, 26)) {
    const s = await songPage(k).catch(() => null);
    const lines = [...new Set(s?.lyrics ?? [])].filter((l) => l.length >= 14 && l.length <= 52 && ![...old].some((o) => o.includes(l.toLowerCase()))).slice(0, 24);
    if (lines.length > 3) songs.push({ k, title: s.title, lines });
  }
  const str = { type: "string" }, int = { type: "integer" };
  const schema = { type: "object", additionalProperties: false, required: ["title", "ar", "caption", "cta", "picks"], properties: { title: str, ar: str, caption: str, cta: str, picks: { type: "array", items: { type: "object", additionalProperties: false, required: ["song", "line", "ar"], properties: { song: int, line: int, ar: str } } } } };
  const about = { album: 'an album for one feeling or moment. "title": "songs for ..." in lower case, at most 6 words; "cta": a question of 3 to 5 words', vote: 'a picture where people choose between 4 lines. "title": a question of 3 to 6 words in lower case that every line answers; "cta": empty', list: 'a playlist for one moment of the day or of life. "title": "songs for ..." in lower case, at most 6 words; "cta": "save it for ..." with 1 emoji' }[type];
  const titles = [...file.posts.map((p) => p.title), ...(state.songTitles ?? [])].join(" | ");
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await ask(`You plan Facebook posts about the songs of Kimo Sounds, an independent Moroccan producer of deep house and afro house; most followers are over 40. Make ${about}. Choose ${want} different songs and for each the one line that is strong alone and fits the theme ("song" and "line" are the numbers, "ar" a natural Arabic translation for the artist). "ar" of the post: the title in Arabic. "caption": one short warm English sentence with 1 emoji, no hashtags or links.`,
      `Titles already used (choose a clearly different theme): ${titles}\n\n${songs.map((s, i) => `SONG ${i + 1}: ${s.title}\n${s.lines.map((l, n) => `  ${n + 1}. ${l}`).join("\n")}`).join("\n")}`, schema);
    const items = (out?.picks ?? []).filter((p, i, a) => songs[p.song - 1]?.lines[p.line - 1] && a.findIndex((x) => x.song === p.song) === i).slice(0, want)
      .map((p) => ({ k: songs[p.song - 1].k, name: songs[p.song - 1].title, line: songs[p.song - 1].lines[p.line - 1], ar: p.ar.trim() }));
    if (items.length < want || !out.title || out.title.length > 60) continue;
    state.songLines = [...(state.songLines ?? []), ...items.map((i) => i.line)]; state.songTitles = [...(state.songTitles ?? []), out.title];
    return { id: `auto-${crypto.randomBytes(4).toString("hex")}`, type, title: out.title.trim(), ar: out.ar.trim(), caption: out.caption.trim(), cta: out.cta.trim(), items };
  }
  return null;
}
async function nextSongPost(types, allowNew = true) {
  const file = songFile();
  state.songsUsed ??= [];
  const free = file.posts.filter((p) => !state.songsUsed.includes(p.id));
  if (types.includes("song") && allowNew) {
    try {
      const site = await siteSongs(), fresh = site.filter((k) => !file.known.includes(k) && !state.songsUsed.includes(`site-${k}`));
      // new songs first; when the ready posts are finished, the others get their turn
      const old = free.some((p) => types.includes(p.type)) ? [] : site.filter((k) => !fresh.includes(k) && !state.songsUsed.includes(`site-${k}`) && !file.posts.some((p) => p.type === "song" && p.items[0].k === k)).sort(() => Math.random() - 0.5);
      for (const k of [...fresh, ...old].slice(0, 4)) {
        const p = await songFromSite(k, fresh.includes(k));
        if (p) return p;
      }
    } catch (e) { console.error(e.message); }
  }
  const mine = free.filter((p) => types.includes(p.type));
  if (!mine.length) return inventSongPost(types.find((t) => t !== "song") ?? "album", file);
  // Sunday: one song and a playlist take turns
  return mine.find((p) => types.length < 2 || p.type !== state.lastSunday) ?? mine[0] ?? null;
}
async function makeSongs(at, types) {
  const p = await nextSongPost(types);
  if (!p) return null;
  const c = { id: Math.random().toString(36).slice(2, 10), at, song: p, design: "songs", text: p.title, ar: p.ar, caption: `${p.caption}\n\n${songTags(p)}`, seed: Math.floor(Math.random() * 1e9), status: "pending", created: NOW };
  await sendSongs(c); // when a cover cannot be read nothing is remembered
  state.cards.push(c); state.songsUsed.push(p.id);
  if (types.length > 1) state.lastSunday = p.type;
  save();
  return c;
}
function songText(c, note = "") {
  const p = c.song;
  return [note || `🗓 ${when(c.at)} · ${SONG_NAMES[p.type]}`, `📌 ${p.ar}`, "", "🔤 المعنى (لك فقط):", ...p.items.map((i, n) => `${n + 1}. ${i.ar}`), "", "📝 النص الذي سيُنشر:", c.caption].join("\n").slice(0, 4000);
}
/** Telegram: the pictures first, then one message with the translation and the buttons. */
async function sendSongs(c) {
  const pics = await renderSongs(c.song, c.seed), form = new FormData();
  form.append("chat_id", CHAT);
  if (pics.length > 1) {
    form.append("media", JSON.stringify(pics.map((_, i) => ({ type: "photo", media: `attach://p${i}` }))));
    pics.forEach((b, i) => form.append(`p${i}`, new Blob([b], { type: "image/jpeg" }), `${i + 1}.jpg`));
    c.picIds = (await tg("sendMediaGroup", null, form)).map((m) => m.message_id);
  } else {
    form.append("photo", new Blob([pics[0]], { type: "image/jpeg" }), "songs.jpg");
    c.picIds = [(await tg("sendPhoto", null, form)).message_id];
  }
  c.msgId = (await tg("sendMessage", { chat_id: CHAT, text: songText(c), reply_markup: buttons(c.id), link_preview_options: { is_disabled: true } })).message_id;
  save();
}
/** Takes a card out of the chat (with its pictures). */
async function removeCard(c) {
  for (const id of c.picIds ?? []) await tg("deleteMessage", { chat_id: CHAT, message_id: id }).catch(() => {});
  return tg("deleteMessage", { chat_id: CHAT, message_id: c.msgId });
}

// ───────── a new quote (Claude) ─────────
const norm = (t) => plain(t).toLowerCase().replace(/[^a-z' ]+/g, " ").split(/\s+/).filter((w) => w.length > 2);
function tooClose(text) {
  const a = new Set(norm(text));
  const start = norm(text).slice(0, 4).join(" ");
  return [...state.history, ...EXAMPLES.map((e) => e.text)].some((old) => {
    const b = new Set(norm(old));
    const same = [...a].filter((w) => b.has(w)).length;
    return same / Math.max(1, Math.min(a.size, b.size)) >= 0.6 || (start && norm(old).slice(0, 4).join(" ") === start);
  });
}

const SYSTEM = `You write short original quotes for the Facebook page of Kimo Sounds, an independent Moroccan producer of deep house, melodic house and afro house (chill night-drive music with a North African touch). His songs talk about patience, resilience, rising slowly and trusting yourself.

A great Kimo Sounds quote:
- is ORIGINAL: never a famous quote, a known lyric or a rewording of one (no "the crack where the light gets in", no "the wound is where the light enters", no "everything happens for a reason"),
- is in simple, beautiful English that a non-native speaker understands at once,
- has one clear image (the sea, the road at night, the moon, the desert, a song, a heartbeat, dawn...) and one true feeling,
- is 8 to 24 words, at most 3 short lines (use \\n between lines),
- has a turn at the end that makes people stop and save it,
- marks 1 to 3 key words with *stars* (they are drawn in gold script), never a whole line.

For each quote also give:
- "ar": its meaning in natural Arabic (for the artist only),
- "caption": the Facebook text: one short warm line in English (not the quote again), an optional question to invite comments, then 4 hashtags on the last line: #KimoSounds and three about the feeling or subject of the picture, never about a music genre.

Return 3 different candidates and the index (0-2) of the most beautiful one in "best".`;

/** One request to Claude that answers with JSON; null when it was refused or cut off. */
async function ask(system, content, schema, { effort = "low", max = 4000 } = {}) {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), maxRetries: 2 });
  // Sonnet / Opus: on a rare safety refusal the server retries on a fallback model
  const extra = MODEL.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
  const api = MODEL.includes("haiku") ? client.messages : client.beta.messages;
  const res = await api.create({
    ...extra, model: MODEL, max_tokens: max, system,
    output_config: { effort, format: { type: "json_schema", schema } },
    messages: [{ role: "user", content }],
  });
  console.log(`Claude ${res.model}: ${res.usage?.input_tokens} in, ${res.usage?.output_tokens} out`);
  if (res.stop_reason !== "end_turn") return null;
  try { return JSON.parse(res.content.find((b) => b.type === "text")?.text ?? ""); } catch { return null; }
}
const usedList = () => state.history.slice(-150).map((t) => `- ${plain(t).replace(/\n+/g, " / ")}`).join("\n") || "(none yet)";
const randomTheme = () => THEMES[Math.floor(Math.random() * THEMES.length)];

/** The text of a quote design. */
async function newQuote(idea) {
  const str = { type: "string" };
  const schema = {
    type: "object", additionalProperties: false, required: ["candidates", "best"],
    properties: {
      best: { type: "integer" },
      candidates: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "ar", "caption"], properties: { text: str, ar: str, caption: str } } },
    },
  };
  const examples = [...EXAMPLES].sort(() => Math.random() - 0.5).slice(0, 10).map((e) => `- ${e.text.replace(/\n+/g, " / ")}`).join("\n");
  for (let attempt = 0; attempt < 3; attempt++) {
    const out = await ask(SYSTEM, `Theme for today: ${idea || randomTheme()}.\n\nThe artist's own lines, for the voice and level (do not copy them):\n${examples}\n\nAlready posted or refused (never repeat or rephrase these):\n${usedList()}`, schema);
    const list = out?.candidates ?? [];
    const pick = [list[out?.best], ...list].filter(Boolean).find((q) => q.text?.includes("*") && q.text.length <= 220 && !tooClose(q.text));
    if (pick) return { text: pick.text.trim(), ar: pick.ar.trim(), caption: pick.caption.trim() };
  }
  throw new Error("Claude did not give a new quote");
}

const SCENE_SYSTEM = `You write the words of a picture post for the Facebook page of Kimo Sounds, an independent Moroccan producer of deep house, melodic house and afro house. His world: patience, resilience, rising slowly, trusting yourself, late nights, the sea, the road.

The post must make people stop, feel seen, and want to share it. Simple English that non-native speakers get at once, fresh and specific images, a little wit or a surprising turn. Never a famous quote or lyric, never a cliché, never ask people to vote with emojis or to tag friends. Respect the length limits strictly: long text does not fit the picture. Never write a website address or link on the picture.

Also give:
- "ar": a natural Arabic translation of everything written on the picture (for the artist only),
- "caption": the Facebook text, in a different style from a usual caption: one or two short warm lines with 1 or 2 emojis, then 4 hashtags on the last line: #KimoSounds and three about the feeling or subject of the picture, never about a music genre.`;

/** The fields of an everyday design (search, lock screen, receipt...). */
async function newScene(design, idea) {
  const { about, schema, key, ok } = FIELDS[design];
  const full = { type: "object", additionalProperties: false, required: ["data", "ar", "caption"], properties: { data: schema, ar: { type: "string" }, caption: { type: "string" } } };
  for (let attempt = 0; attempt < 3; attempt++) {
    const out = await ask(SCENE_SYSTEM, `The picture: ${about}\n\nTheme for today: ${idea || randomTheme()}.\n\nAlready posted or refused (write something clearly different):\n${usedList()}`, full);
    if (out?.data && ok(out.data) && !state.history.includes(key(out.data))) return { data: out.data, text: key(out.data), ar: out.ar.trim(), caption: out.caption.trim() };
  }
  throw new Error("Claude did not give a new text");
}

/** Every design is used once before any comes back. */
function nextDesign() {
  state.deck = state.deck.filter((d) => ALL_DESIGNS.includes(d));
  if (!state.deck.length) state.deck = [...ALL_DESIGNS].sort(() => Math.random() - 0.5);
  return state.deck.pop();
}

/** opts: design (a name, or "svg" for a brand-new one), idea (a subject), words (keep this message). */
async function makeCard(at, opts = {}) {
  const types = opts.design || opts.idea ? null : songDay(at);
  if (types) {
    try { const c = await makeSongs(at, types); if (c) return c; }
    catch (e) { console.error(e); await say("⚠️ لم أستطع قراءة أغلفة الأغاني من موقعك الآن، فاخترت بطاقة عادية لهذا الموعد.").catch(() => {}); }
  }
  const ready = opts.design || opts.idea ? null : fromLibrary(at);
  const design = ready ? "svg" : opts.design ?? nextDesign();
  const q = ready ? ready : design === "svg" ? await invent(ask, { idea: opts.idea, words: opts.words, used: usedList(), designs: [...ALL_DESIGNS, ...state.concepts.slice(-80)] })
    : SCENES[design] ? await newScene(design, opts.idea) : await newQuote(opts.idea);
  q.caption = retag(q.caption, q.text);
  if (q.concept) state.concepts.push(q.concept);
  const c = { id: Math.random().toString(36).slice(2, 10), at, ...q, design, seed: Math.floor(Math.random() * 1e9), status: "pending", created: NOW, ...(isAuto(at) ? { auto: true } : {}) };
  state.cards.push(c);
  state.history.push(c.text);
  save();
  await sendCard(c);
  if (ready) {
    const left = libFree().length;
  }
  return c;
}

// ───────── Zernio (Facebook) ─────────
async function zfetch(method, url, json, idem) {
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${ZKEY}`, "content-type": "application/json", ...(idem ? { "Idempotency-Key": idem, "x-request-id": idem } : {}) }, body: json ? JSON.stringify(json) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
const v2Missing = (s) => [400, 404, 405, 410, 415, 422, 501].includes(s);
const zErr = (r) => new Error(`Zernio: ${r.data?.error?.message || r.data?.error || r.data?.message || `HTTP ${r.status}`}`);

async function facebookAccount() {
  if (env("ZERNIO_FB_ACCOUNT")) return env("ZERNIO_FB_ACCOUNT");
  if (state.fbAccount) return state.fbAccount;
  const r = await zfetch("GET", `${ZERNIO}/accounts`);
  if (r.status >= 400) throw zErr(r);
  const fb = (r.data.accounts ?? []).find((a) => a.platform === "facebook" && a.isActive !== false);
  if (!fb) throw new Error("Zernio: no Facebook page is connected.");
  state.fbAccount = fb._id; save();
  return fb._id;
}

async function uploadImage(jpeg) {
  const meta = { filename: "kimo-quote.jpg", contentType: "image/jpeg", size: jpeg.length };
  let r = await zfetch("POST", `${ZERNIO_V2}/media/uploads`, meta, `up-${Date.now()}`);
  let put, url, done;
  if (r.status < 300 && r.data.uploadUrl) {
    put = r.data.uploadUrl; url = r.data.url;
    done = () => zfetch("POST", `${ZERNIO_V2}/media/uploads/${encodeURIComponent(r.data.id)}/complete`, {}, `done-${r.data.id}`);
  } else {
    r = await zfetch("POST", `${ZERNIO}/media/presign`, meta);
    if (r.status >= 300 || !r.data.uploadUrl) throw zErr(r);
    put = r.data.uploadUrl; url = r.data.publicUrl; done = async () => {};
  }
  const up = await fetch(put, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: jpeg });
  if (!up.ok) throw new Error(`Upload failed (HTTP ${up.status})`);
  await done().catch(() => {});
  return url;
}

async function schedule(c, chosen) {
  const accountId = await facebookAccount();
  const mediaItems = [];
  for (const jpeg of c.song ? await renderSongs(c.song, c.seed) : [await picture(c)]) mediaItems.push({ type: "image", url: await uploadImage(jpeg) });
  const at = Math.max(chosen ?? c.at, NOW + 3 * MIN);
  const timing = at > NOW + 5 * MIN ? { scheduledFor: new Date(at).toISOString() } : { publishNow: true };
  // five song pictures: a real carousel (swipe, every card opens its song)
  const cards = c.song && !c.noCarousel ? carouselOf(c.song) : null;
  const body = (field) => ({ content: c.caption, mediaItems, timezone: TZ, ...timing, platforms: [{ platform: "facebook", accountId, ...(cards ? { [field]: cards } : {}) }] });
  const idem = `kimo-quote-${c.id}${c.tries ? `-${c.tries}` : ""}`;
  let r = await zfetch("POST", `${ZERNIO_V2}/posts`, body("platformOptions"), idem);
  if (r.status >= 300 && v2Missing(r.status)) r = await zfetch("POST", `${ZERNIO}/posts`, body("platformSpecificData"), idem);
  if (r.status >= 300) throw zErr(r);
  const p = r.data.post ?? r.data.data ?? r.data;
  c.zernioId = p?.id ?? p?._id;
  c.postAt = timing.publishNow ? NOW : at;
}

/** A carousel the public cannot see: a Facebook draft. Should the draft setting ever be ignored, the country limit still hides it. */
async function previewCarousel(trial = false) { // trial: really published, but only for one very small country
  const p = songFile().posts.find((x) => x.type === "song"), accountId = await facebookAccount(), mediaItems = [];
  for (const jpeg of await renderSongs(p, 5)) mediaItems.push({ type: "image", url: await uploadImage(jpeg) });
  const options = { ...carouselOf(p), ...(trial ? {} : { draft: true }), geoRestriction: { countries: ["VA"] } };
  const body = (field) => ({ content: `TEST · ${p.caption}`, mediaItems, timezone: TZ, publishNow: true, platforms: [{ platform: "facebook", accountId, [field]: options }] });
  const idem = `kimo-preview-${NOW}`;
  let r = await zfetch("POST", `${ZERNIO_V2}/posts`, body("platformOptions"), idem), via = "v2";
  console.log(`Preview v2: ${r.status} ${r.status >= 300 ? zErr(r).message : ""}`);
  if (r.status >= 300 && v2Missing(r.status)) { via = "v1"; r = await zfetch("POST", `${ZERNIO}/posts`, body("platformSpecificData"), idem); console.log(`Preview v1: ${r.status} ${r.status >= 300 ? zErr(r).message : ""}`); }
  if (r.status >= 300) throw zErr(r);
  let post = r.data.post ?? r.data.data ?? r.data;
  const id = post.id ?? post._id, state1 = () => (post.platforms ?? [])[0] ?? {};
  for (let i = 0; i < 12 && !["published", "failed"].includes(post.status); i++) {
    await new Promise((ok) => setTimeout(ok, Number(env("BOT_POLL")) || 8000));
    const g = await zfetch("GET", `${via === "v2" ? ZERNIO_V2 : ZERNIO}/posts/${encodeURIComponent(id)}`);
    if (g.status < 300) post = g.data.post ?? g.data.data ?? g.data;
  }
  const on = state1(), why = [on.errorMessage, on.error?.message, on.error].find((x) => typeof x === "string") ?? "";
  console.log(`Preview result: ${post.status} ${why}`, "warnings:", JSON.stringify(r.data.warnings ?? post.warnings ?? []).slice(0, 400), "fields:", Object.keys(on).join(","));
  if (post.status === "failed") return say(`⚠️ لم يقبل فيسبوك المنشور التجريبي: ${why}`);
  const link = on.platformPostUrl ?? on.url ?? "";
  if (trial) return say(`👁 الكاروسيل التجريبي منشور الآن، لكن للفاتيكان فقط.\n\n1. افتح الرابط وأنت داخل بحساب يدير الصفحة\n2. اسحب البطاقات إلى اليسار\n3. خذ صورة للشاشة، ثم احذف المنشور\n\n${link || "لم يصلني رابط. ابحث عنه في صفحتك، يبدأ بكلمة TEST"}`, { link_preview_options: { is_disabled: true } });
  await say(`👁 أرسلت كاروسيل تجريبياً إلى صفحتك كمسودة (الحالة: ${post.status}).\n\nلتراه:\n1. افتح تطبيق Meta Business Suite\n2. اضغط «المحتوى»\n3. اختر «المسودات»\n\nلا تضغط «نشر»، واحذفه بعد أن تراه.${link ? `\n\n${link}` : ""}`, { link_preview_options: { is_disabled: true } });
}
/** A few minutes after the time of a post: is it really on Facebook? */
async function checkPosts() {
  for (const c of state.cards) {
    if (c.status !== "scheduled" || c.checked || !c.zernioId || NOW < c.postAt + 8 * MIN) continue;
    let r = await zfetch("GET", `${ZERNIO_V2}/posts/${encodeURIComponent(c.zernioId)}`);
    if (r.status >= 300) r = await zfetch("GET", `${ZERNIO}/posts/${encodeURIComponent(c.zernioId)}`);
    const p = r.data.post ?? r.data.data ?? r.data, on = (p.platforms ?? [])[0] ?? {}, st = r.status < 300 ? p.status : "";
    if (st === "published" || NOW > c.postAt + 3 * HOUR) { c.checked = true; save(); continue; }
    if (st !== "failed") continue;
    const why = [on.errorMessage, on.error?.message, on.error, p.error?.message, p.error].find((x) => typeof x === "string") ?? "";
    c.tries = (c.tries ?? 0) + 1; save();
    if (c.song && !c.noCarousel && carouselOf(c.song)) {
      c.noCarousel = true;
      try { await schedule(c, NOW); save(); await say(`⚠️ رفض فيسبوك الكاروسيل، فنشرت نفس الصور كألبوم عادي.\n${why}`.trim()); continue; } catch (e) { console.error(e.message); }
    }
    c.status = "pending"; delete c.auto; delete c.zernioId; save();
    await say(`⚠️ لم يُنشر هذا المنشور على فيسبوك. ${why}\nاضغط ✅ للمحاولة مرة أخرى 👇`);
    await sendCard(c);
  }
}

// ───────── new designs when the ready ones are nearly finished ─────────
const LOW = 30, BATCH = 30; // about a week of pictures
const PRICE = 0.1;          // dollars for one design (writing, drawing and one look at the result)
const refillButtons = { reply_markup: { inline_keyboard: [[{ text: `✅ أنشئ ${BATCH} تصميماً (≈ ${Math.round(BATCH * PRICE)} دولار)`, callback_data: `refill:${BATCH}` }], [{ text: "10 فقط (≈ 1 دولار)", callback_data: "refill:10" }, { text: "⏳ ذكّرني لاحقاً", callback_data: "refill:0" }]] } };
const usual = () => libFree().filter((x) => groupOf(x) !== "talk"); // the afternoon pictures have their own slot
const refillText = () => `🔔 تذكير: بقي ${usual().length} تصميماً جاهزاً فقط، أي حوالي ${Math.max(1, Math.round(usual().length / 3.6))} أيام.\n\nاضغط الزر وأصنع لك تصاميم جديدة تلقائياً، ثم أرسل لك صورها.\nأو اطلب من Claude دفعة جديدة كما فعلنا من قبل.\n\nإن لم تضغط فلن يتوقف النشر: أستعمل الأشكال البسيطة.`;
async function remind() {
  const left = usual().length, hour = hhmm(NOW);
  const talks = libFree().length - left;
  if (talks > 5) delete state.talkTold;
  else if (!state.talkTold && hour >= "10:00" && hour <= "21:00") { state.talkTold = true; save(); await say(`💬 بقي ${talks} من صور «سألوني… قلت». اطلب من Claude أن يصنع لك غيرها. وعندما تنتهي أضع مكانها صورة عادية.`); }
  if (left > LOW || state.refill?.left || hour < "10:00" || hour > "21:00" || NOW < (state.remindAt ?? 0)) return;
  state.remindAt = NOW + 3 * 24 * HOUR; save();
  await say(refillText(), refillButtons);
}
/** Two designs in every run until the batch is ready: the messages are still answered in between. */
async function refill() {
  const job = state.refill;
  if (!job?.left || !fs.existsSync(PUB_FILE)) return;
  const themes = [...THEMES].sort(() => Math.random() - 0.5), pub = fs.readFileSync(PUB_FILE, "utf8").trim();
  const done = await Promise.allSettled(themes.slice(0, Math.min(2, job.left)).map((idea) => invent(ask, { idea, used: usedList(), designs: [...ALL_DESIGNS, ...state.concepts.slice(-80)] })));
  for (const d of done) {
    if (d.status === "rejected") { console.error(d.reason?.message); job.fails = (job.fails ?? 0) + 1; continue; }
    const q = d.value, id = `new-${crypto.randomBytes(5).toString("hex")}`;
    fs.mkdirSync(LIBRARY, { recursive: true });
    fs.writeFileSync(libFile(id), seal(pub, { svg: q.svg, text: q.text, ar: q.ar, caption: q.caption }));
    state.concepts.push(q.concept); job.ids.push(id); job.left--;
  }
  save();
  if (job.fails >= 6 && job.left) { await say(`⚠️ توقفت عن صنع التصاميم بعد ${job.ids.length}: ${done.find((d) => d.reason)?.reason.message ?? "خطأ"}\nتأكد من رصيد Claude API ثم أرسل /refill`); job.left = 0; }
  // every 10 designs (and at the end): their pictures in one album
  while (job.ids.length - (job.shown ?? 0) >= 10 || (!job.left && job.ids.length > (job.shown ?? 0))) {
    const ids = job.ids.slice(job.shown ?? 0, (job.shown ?? 0) + 10), form = new FormData(), pics = [];
    for (const id of ids) { const d = libRead(id); if (d) pics.push(await renderCard({ svg: d.svg }, 720, 900)); }
    job.shown = (job.shown ?? 0) + ids.length; save();
    if (!pics.length) continue;
    form.append("chat_id", CHAT);
    if (pics.length > 1) { form.append("media", JSON.stringify(pics.map((_, i) => ({ type: "photo", media: `attach://p${i}`, ...(i ? {} : { caption: `🎨 تصاميم جديدة جاهزة: ${job.shown} من ${job.ids.length + job.left}` }) })))); pics.forEach((b, i) => form.append(`p${i}`, new Blob([b], { type: "image/jpeg" }), `${i}.jpg`)); }
    else form.append("photo", new Blob([pics[0]], { type: "image/jpeg" }), "0.jpg");
    await tg(pics.length > 1 ? "sendMediaGroup" : "sendPhoto", null, form).catch((e) => console.error(e.message));
  }
  if (!job.left) { const n = job.ids.length; delete state.refill; save(); if (n) await say(`✅ انتهيت: ${n} تصميماً جديداً في المكتبة.\n${libText()}`); }
}
async function startRefill(n) {
  if (!n) { state.remindAt = NOW + 2 * 24 * HOUR; save(); return say("⏳ حسناً، أذكّرك بعد يومين."); }
  if (state.refill?.left) return say(`🎨 أعمل على الدفعة الآن: بقي ${state.refill.left}.`);
  state.refill = { left: n, ids: [] }; save();
  return say(`🎨 بدأت صنع ${n} تصميماً. أصنع اثنين كل 10 دقائق تقريباً، وأرسل لك صورها كل 10 تصاميم.`);
}

// ───────── buttons pressed ─────────
/** The Cloudflare service (worker/) receives the messages when it is set up; its address is the Telegram webhook. */
let hook = "";
const hookKey = () => crypto.createHash("sha256").update(`kimo-inbox:${env("TELEGRAM_BOT_TOKEN")}`).digest("hex");
async function inbox(action, body) {
  const res = await fetch(hook.replace(/\/tg$/, `/${action}`), { method: "POST", headers: { "x-key": hookKey(), "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Inbox ${action}: HTTP ${res.status}`);
  return res.json();
}
async function newUpdates(wait = 0) {
  if (hook) {
    const items = await inbox("take", { ack: state.inboxSeq ?? 0 });
    if (items.length) { state.inboxSeq = items.at(-1).seq; save(); }
    else if (wait) await new Promise((r) => setTimeout(r, 1500));
    return items.map((x) => x.update);
  }
  const list = await tg("getUpdates", { offset: state.tgOffset, timeout: wait, allowed_updates: ["message", "callback_query"] });
  if (list.length) { state.tgOffset = list.at(-1).update_id + 1; save(); }
  return list;
}

async function onButton(q) {
  const [act, id] = String(q.data ?? "").split(":");
  if (act === "pick") {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "البطاقة في الطريق ✍️" }).catch(() => {});
    return makeCard(nextSlot(), { design: id });
  }
  if (act === "refill") {
    await tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
    if (q.message?.message_id) await tg("editMessageReplyMarkup", { chat_id: CHAT, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return startRefill([10, BATCH].includes(Number(id)) ? Number(id) : 0);
  }
  const c = state.cards.find((x) => x.id === id);
  const answer = (text) => tg("answerCallbackQuery", { callback_query_id: q.id, text }).catch(() => {});
  if (!c || c.status !== "pending") return hook ? say("هذه البطاقة لم تعد تنتظر.") : answer("هذه البطاقة لم تعد تنتظر.");
  if (act === "ok" || act === "at") {
    const mins = Number(String(q.data).split(":")[2]);
    const chosen = act === "at" ? (mins ? mins * MIN : NOW) : undefined;
    try {
      await schedule(c, chosen);
      c.status = "scheduled"; save();
      await closeCard(c, `✅ مُوافَق عليها · تُنشر على فيسبوك ${c.postAt <= NOW ? "الآن" : when(c.postAt)}`);
      await answer("تمت الجدولة ✅");
    } catch (e) {
      await say(`⚠️ لم أستطع جدولة البطاقة: ${e.message}\nاضغط ✅ مرة أخرى بعد قليل.`);
      await answer("حدث خطأ");
    }
  } else if (act === "no") {
    c.status = "rejected"; libDrop(c); save();
    await closeCard(c, c.song ? "❌ مرفوض · هذا منشور آخر 👇" : "❌ مرفوضة · هذه مقولة جديدة 👇");
    await answer(c.song ? "حسناً، منشور آخر في الطريق" : "حسناً، مقولة جديدة في الطريق");
    if (c.at + LATE_OK > NOW) await makeCard(c.at);
  } else if (act === "time") {
    c.askTime = true; save();
    await tg("editMessageReplyMarkup", { chat_id: CHAT, message_id: c.msgId, reply_markup: timeButtons(c.id, NOW) }).catch(() => {});
    await answer("اختر وقتاً، أو اكتبه كرد على البطاقة مثل 21:45 أو غدا 10:30");
  } else if (act === "back") {
    await tg("editMessageReplyMarkup", { chat_id: CHAT, message_id: c.msgId, reply_markup: buttons(c.id) }).catch(() => {});
    await answer("");
  } else if (act === "art" && c.design === "svg") {
    await answer("أصمّم شكلاً جديداً… دقيقة أو دقيقتان 🎨");
    await makeCard(c.at, { design: "svg", words: c.text });
    c.status = "rejected"; libDrop(c); save();
    await closeCard(c, "🎨 تم تغيير التصميم 👇");
  } else if (act === "art") {
    await answer("شكل جديد في الطريق 🎨");
    await removeCard(c).catch(() => closeCard(c, "🎨 تم تغيير التصميم 👇"));
    // a quote can move to another quote design; an everyday design keeps its words and changes colours
    if (!c.data && !c.song) { const others = DESIGN_NAMES.filter((d) => d !== c.design); c.design = others[Math.floor(Math.random() * others.length)]; }
    c.seed = Math.floor(Math.random() * 1e9); save();
    await sendCard(c);
  }
}

/** The menu and the description in Telegram, once (again when the commands change). */
async function setMenu() {
  const v = COMMANDS.map((c) => c.join(":")).join("|");
  if (state.menu === v) return;
  await tg("setMyCommands", { commands: COMMANDS.map(([command, description]) => ({ command, description })) });
  await tg("setMyDescription", { description: "بوت Kimo Sounds: يكتب ويصمّم 5 منشورات يومياً، وينشرها على فيسبوك بعد موافقتك." }).catch(() => {});
  state.menu = v; save();
}
/** The next posting time that has no card yet (looks up to 10 days ahead). */
function nextSlot() {
  for (let i = 0; i < 10; i++) {
    const key = dayKey(NOW + i * 24 * HOUR);
    planDay(key);
    const at = state.days[key].filter((x) => x > NOW && !isMorning(x) && !isNoon(x) && !songDay(x) && !state.cards.some((c) => c.at === x && c.status !== "rejected")).sort((a, b) => a - b)[0];
    if (at) return at;
  }
  throw new Error("كل مواعيد الأيام العشرة القادمة لها بطاقات.");
}

function statusText() {
  const key = dayKey(NOW);
  const lines = [...(state.days[key] ?? [])].sort((a, b) => a - b).map((at, i) => {
    const c = [...state.cards].reverse().find((x) => x.at === at && x.status !== "rejected");
    const t = c?.postAt && c.postAt !== at ? ` → ${when(c.postAt)}` : "";
    const st = !c ? (isAuto(at) ? "🤖 تلقائي" : "⏳ لم تُرسل بعد") : c.status === "pending" ? (c.auto ? "🤖 تُنشر تلقائياً" : "🕓 تنتظر موافقتك") : c.status === "scheduled" ? "✅ مجدولة" : c.status === "expired" ? "⌛ انتهى وقتها" : c.status;
    return `${i + 1}. ${hhmm(at)} · ${st}${t}`;
  });
  return `📅 منشورات اليوم:\n${lines.join("\n") || "لا شيء"}\n\n${libText()}`;
}

async function onMessage(m) {
  const t = (m.text ?? "").trim();
  const [, cmd, rest = ""] = t.match(/^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/) ?? [];
  const waiting = state.cards.filter((c) => c.status === "pending");
  if (cmd === "create") {
    await say("🎨 أصمّم فكرة جديدة… قد يأخذ ذلك دقيقتين أو ثلاثاً.");
    return void await makeCard(nextSlot(), { design: "svg", idea: rest.slice(0, 300) });
  }
  if (cmd === "idea") {
    if (!rest) return say("اكتب الموضوع بعد الأمر، مثلاً:\n/idea الاشتياق للبيت");
    return void await makeCard(nextSlot(), { idea: rest.slice(0, 300) });
  }
  if (cmd === "preview") return previewCarousel();
  if (cmd === "refill") return state.refill?.left ? startRefill(1) : say(`🗃 عندك ${libFree().length} تصميماً جاهزاً. كم أصنع؟`, refillButtons);
  if (cmd === "songs") {
    const kinds = ["album", "vote", "list", "song"].sort(() => Math.random() - 0.5);
    for (const k of kinds) if (await makeSongs(nextSlot(), [k])) return;
    return say("انتهت منشورات الأغاني الجاهزة.");
  }
  if (cmd === "designs") {
    const [text, extra] = designsMessage();
    return say(text, extra);
  }
  if (cmd === "pending") {
    if (!waiting.length) return say("لا توجد بطاقات تنتظر 👌");
    for (const c of waiting) { await removeCard(c).catch(() => {}); await sendCard(c); }
    return;
  }
  if (cmd === "approve") {
    if (!waiting.length) return say("لا توجد بطاقات تنتظر 👌");
    const late = waiting.filter((c) => c.at <= NOW), ok = [];
    for (const c of waiting.filter((x) => x.at > NOW)) {
      try { await schedule(c); c.status = "scheduled"; save(); ok.push(when(c.postAt)); await closeCard(c, `✅ مُوافَق عليها · تُنشر على فيسبوك ${when(c.postAt)}`); }
      catch (e) { await say(`⚠️ ${when(c.at)}: ${e.message}`); }
    }
    return say(`✅ تمت جدولة ${ok.length}:\n${ok.join("\n") || "—"}${late.length ? `\n\n${late.length} مضى وقتها، فلم أنشرها. وافق عليها من بطاقتها إن أردت.` : ""}`);
  }
  if (cmd === "auto") {
    state.autoOff = !state.autoOff; save();
    for (const c of waiting) if (isMorning(c.at)) { if (state.autoOff) delete c.auto; else c.auto = true; }
    return say(state.autoOff ? "✋ توقف النشر الصباحي التلقائي. صور الصباح تنتظر موافقتك الآن.\nلإعادته: /auto" : "🤖 عاد النشر الصباحي التلقائي: صورتان بين 6 و 10 صباحاً بدون موافقتك.");
  }
  if (cmd === "pause" || cmd === "resume") {
    state.paused = cmd === "pause"; save();
    return say(state.paused ? "⏸ توقفت البطاقات اليومية. الأوامر ما زالت تعمل.\nللعودة: /resume" : "▶️ عادت البطاقات اليومية.");
  }
  const at = parseTime(t);
  if (at) {
    const replyTo = m.reply_to_message?.message_id;
    const c = state.cards.find((x) => x.status === "pending" && replyTo && x.msgId === replyTo)
      ?? [...state.cards].reverse().find((x) => x.status === "pending" && x.askTime);
    if (!c) return say("اكتب الوقت كرد على البطاقة (اضغط عليها مطولاً ← Reply)، مثل 21:45");
    try {
      await schedule(c, at);
      c.status = "scheduled"; save();
      await closeCard(c, `✅ مُوافَق عليها · تُنشر على فيسبوك ${c.postAt <= NOW ? "الآن" : when(c.postAt)}`);
      await say(`✅ تمت الجدولة: ${when(c.postAt)}`);
    } catch (e) { await say(`⚠️ لم أستطع جدولة البطاقة: ${e.message}`); }
    return;
  }
  if (t.startsWith("/status")) {
    await say(statusText());
  } else if (t.startsWith("/new")) {
    const next = nextSlot();
    await makeCard(next);
  } else {
    await say(HELP);
  }
}

// ───────── one run ─────────
async function handle(updates) {
  for (const u of updates) {
    const from = String(u.callback_query?.message?.chat?.id ?? u.message?.chat?.id ?? "");
    if (from !== CHAT) continue; // only the artist can use the bot
    try {
      if (u.callback_query) await onButton(u.callback_query);
      else if (u.message) await onMessage(u.message);
    } catch (e) { console.error(e); await say(`⚠️ ${e.message}`).catch(() => {}); }
  }
}
async function main() {
  if (!env("TELEGRAM_BOT_TOKEN")) { console.log("Waiting: add the TELEGRAM_BOT_TOKEN secret."); return; }
  hook = (await tg("getWebhookInfo")).url ?? "";
  const updates = await newUpdates();
  const me = await tg("getMe");
  console.log(`Bot @${me.username}: ${updates.length} new update(s), chat id ${CHAT ? "set" : "not set yet"}`);

  // first set-up: tell the person their chat id
  if (!CHAT) {
    for (const u of updates) if (u.message) await tg("sendMessage", { chat_id: u.message.chat.id, text: `رقم المحادثة (Chat ID) الخاص بك هو:\n${u.message.chat.id}\n\nضعه في GitHub ← Settings ← Secrets باسم TELEGRAM_CHAT_ID` });
    return;
  }
  if (!state.siteOk) { const r = await fetch(`${SITE}/c/rise-slow-l.webp`).catch((e) => ({ status: e.message })); console.log(`Covers on the site: ${r.status}`); if (r.status === 200) { state.siteOk = true; save(); } }
  await setMenu().catch((e) => console.error(e.message));
  // cards made before the hashtag rule: same text, hashtags about the picture
  for (const c of state.cards) if (c.status === "pending" && /#\w*house\b/i.test(c.caption ?? "")) c.caption = c.song ? `${c.song.caption}\n\n${songTags(c.song)}` : retag(c.caption, plain(c.text));
  await handle(updates);
  if (env("BOT_TASK") === "plan") { // read only: times and states, no texts (this log is public)
    for (const [k, v] of Object.entries(state.days).slice(-5)) console.log(`Plan ${k}: ${v.map(hhmm).join(" ")}`);
    for (const c of state.cards.slice(-14)) console.log(`Card ${dayKey(c.at)} ${hhmm(c.at)} ${c.status} ${c.song?.type ?? (c.lib ? groupOf(c.lib) : c.design)} made ${dayKey(c.created)} ${hhmm(c.created)} post ${c.postAt ? `${dayKey(c.postAt)} ${hhmm(c.postAt)}` : "-"}${c.auto ? " auto" : ""}${c.checked ? " checked" : ""}`);
  }
  if (["preview", "trial"].includes(env("BOT_TASK"))) await previewCarousel(env("BOT_TASK") === "trial").catch((e) => { console.error(e.message); return say(`⚠️ ${e.message}`); });

  // the morning posts are now between 6 and 10, two hours apart or more
  if (state.plan !== 3) {
    await replanMornings();
    state.plan = 3; save();
  }
  // plan today and tomorrow, then send the cards whose time is near
  planDay(dayKey(NOW)); planDay(dayKey(NOW + 24 * HOUR));
  for (const at of Object.values(state.days).flat().sort((a, b) => a - b)) {
    const cards = state.cards.filter((c) => c.at === at && c.status !== "rejected");
    const live = cards.find((c) => c.status === "pending" || c.status === "scheduled");
    if (live?.status === "pending" && live.auto && !state.paused && NOW >= at - 90 * MIN && NOW < at + HOUR) {
      try {
        await schedule(live);
        live.status = "scheduled"; save();
        await closeCard(live, `🤖 نشر تلقائي · على فيسبوك ${live.postAt <= NOW ? "الآن" : when(live.postAt)}`);
      } catch (e) {
        console.error(e);
        if (!live.told) { live.told = true; save(); await say(`⚠️ لم أستطع نشر صورة الصباح ${hhmm(at)}: ${e.message}\nسأحاول مرة أخرى بعد 10 دقائق.`).catch(() => {}); }
      }
      continue;
    }
    // sent long ago and still waiting: bring it back to the bottom of the chat before its time
    if (live?.status === "pending" && !live.auto && !live.nudged && !state.paused && NOW >= at - 50 * MIN && NOW < at + 30 * MIN) {
      live.nudged = true; save();
      try {
        await say(`⏰ هذه البطاقة موعدها ${hhmm(at)} وما زالت تنتظر موافقتك 👇`);
        if (NOW - live.created > HOUR) { await removeCard(live).catch(() => {}); await sendCard(live); }
      } catch (e) { console.error(e.message); }
    }
    if (live?.status === "pending" && NOW > at + LATE_OK) {
      live.status = "expired"; save();
      await closeCard(live, "⌛ انتهى وقت هذه البطاقة ولم تُنشر.");
      continue;
    }
    if (!state.paused && fs.existsSync(PUB_FILE) && !cards.length && NOW >= at - (isAuto(at) ? LEAD_AUTO : LEAD) && NOW < at + HOUR) {
      try { await makeCard(at); } catch (e) { console.error(e); await say(`⚠️ لم أستطع صنع بطاقة ${hhmm(at)}: ${e.message}`).catch(() => {}); }
    }
  }

  // someone is talking to the bot: stay awake until 3 quiet minutes have passed (12 at most)
  if (updates.length && !env("BOT_NOW")) {
    const started = Date.now();
    for (let last = Date.now(); Date.now() - last < (Number(env("BOT_QUIET")) || 3 * MIN) && Date.now() - started < 12 * MIN; ) {
      const more = await newUpdates(25);
      if (!more.length) continue;
      NOW = Date.now();
      await handle(more);
      last = Date.now();
    }
  }

  await checkPosts().catch((e) => console.error(e.message));
  // posted: the ready design is not needed any more
  for (const c of state.cards) if (c.lib && c.status === "scheduled" && c.checked) libDrop(c);
  if (!state.paused) await remind().catch((e) => console.error(e.message));
  await refill().catch((e) => console.error(e));

  // keep the file small: days and cards of the last 10 days (the quotes stay in history forever)
  const old = NOW - 10 * 24 * HOUR;
  for (const k of Object.keys(state.days)) if (localTime(k, "23:59") < old) { delete state.days[k]; save(); }
  const before = state.cards.length;
  state.cards = state.cards.filter((c) => c.at >= old);
  if (state.cards.length !== before) save();
}

try {
  await main();
} finally {
  if (TOKEN && (changed || fs.existsSync(OLD_STATE))) { fs.writeFileSync(STATE_FILE, seal(publicKey(TOKEN), state)); fs.rmSync(OLD_STATE, { force: true }); }
  if (TOKEN && !fs.existsSync(PUB_FILE)) fs.writeFileSync(PUB_FILE, publicKey(TOKEN));
  // going to sleep: whatever arrived in the last moments starts a new run
  if (hook) await inbox("done", { ack: state.inboxSeq ?? 0, status: CHAT ? statusText() : "" }).catch((e) => console.error(e.message));
}
