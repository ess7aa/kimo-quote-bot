// Kimo Sounds quote bot. Runs every few minutes on GitHub Actions:
//  1. reads the buttons pressed in Telegram (approve / reject / other design),
//  2. plans 4 Facebook posts a day at changing times (Morocco time),
//  3. before each time, writes a new quote with Claude, draws a card and sends it to Telegram,
//  4. an approved card is scheduled on the Facebook page through Zernio.
// Everything it remembers is in data/state.json (committed back by the workflow).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { DESIGN_NAMES } from "./designs.js";
import { renderCard } from "./render.js";
import { SCENES, FIELDS } from "./scenes.js";
import { invent } from "./invent.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = path.join(ROOT, "data", "state.json");
const EXAMPLES = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "examples.json"), "utf8"));

const env = (k, d = "") => (process.env[k] ?? d).trim();
const TG = `${env("TG_API", "https://api.telegram.org")}/bot${env("TELEGRAM_BOT_TOKEN")}`;
const CHAT = env("TELEGRAM_CHAT_ID");
const ZERNIO = env("ZERNIO_API", "https://zernio.com/api/v1");
const ZERNIO_V2 = env("ZERNIO_API_V2", "https://api.zernio.com/v2");
const ZKEY = env("ZERNIO_API_KEY");
const MODEL = env("CLAUDE_MODEL") || "claude-sonnet-5-6";
const TZ = "Africa/Casablanca";
let NOW = Number(env("BOT_NOW")) || Date.now();
const ALL_DESIGNS = [...DESIGN_NAMES, ...Object.keys(SCENES)];

const MIN = 60_000, HOUR = 60 * MIN;
const LEAD = 3 * HOUR;        // the card is sent about 3 hours before its time
const LATE_OK = 6 * HOUR;     // approved up to 6 hours late: posted right away
// Best windows for a world audience of chill / deep house (Morocco time): 2 in the morning, 2 in the evening.
const WINDOWS = [["08:00", "10:00"], ["11:00", "13:00"], ["18:00", "20:00"], ["20:30", "22:30"]];
const THEMES = ["patience", "rising slowly", "night drives", "the sea", "the moon", "healing", "self-trust", "silence",
  "music as medicine", "the long road", "starting again", "quiet strength", "letting go", "home", "the desert", "time"];

// ───────── state ─────────
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};
state.tgOffset ??= 0;
state.days ??= {};      // "2027-01-05": [epoch ms of the 4 slots]
state.cards ??= [];     // every card sent, newest last
state.history ??= [];   // every quote ever sent (never repeated)
state.concepts ??= [];  // designs invented by Claude
state.deck ??= [];      // designs not used yet in this round
let changed = false;
const save = () => { changed = true; };

// ───────── time (Morocco) ─────────
const fmt = (opts) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", ...opts });
function parts(ms) {
  const p = Object.fromEntries(fmt({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
const dayKey = (ms) => { const p = parts(ms); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
/** Epoch ms of a Morocco wall-clock time. */
function localTime(key, hhmm) {
  const [y, m, d] = key.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  let t = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 2; i++) { const p = parts(t); t += Date.UTC(y, m - 1, d, h, mi) - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min); }
  return t;
}
const hhmm = (ms) => { const p = parts(ms); return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`; };
const dayName = (ms) => new Intl.DateTimeFormat("ar-u-nu-latn", { timeZone: TZ, weekday: "long" }).format(new Date(ms));
const when = (ms) => `${dayName(ms)} ${hhmm(ms)}`;

function planDay(key) {
  if (state.days[key]) return;
  state.days[key] = WINDOWS.map(([a, b]) => {
    const from = localTime(key, a), to = localTime(key, b);
    return Math.round((from + Math.random() * (to - from)) / MIN) * MIN;
  });
  save();
}

// ───────── Telegram ─────────
async function tg(method, body, form) {
  const res = await fetch(`${TG}/${method}`, form ? { method: "POST", body: form } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  return data.result;
}
const say = (text, extra = {}) => tg("sendMessage", { chat_id: CHAT, text, ...extra });

const plain = (t) => t.replace(/\*/g, "");
const buttons = (id) => ({ inline_keyboard: [
  [{ text: "✅ موافق", callback_data: `ok:${id}` }, { text: "❌ رفض", callback_data: `no:${id}` }],
  [{ text: "⏰ أختار أنا وقت النشر", callback_data: `time:${id}` }],
  [{ text: "🎨 نفس الكلام بشكل آخر", callback_data: `art:${id}` }],
] });
/** Times to choose from: now, the next hours of today, and 3 times tomorrow. */
function timeButtons(id) {
  const rows = [[{ text: "🚀 الآن", callback_data: `at:${id}:0` }]];
  const today = dayKey(NOW), tomorrow = dayKey(NOW + 24 * HOUR);
  const opts = [];
  for (let h = parts(NOW).h + 1; h <= 23 && opts.length < 8; h++) opts.push({ text: `اليوم ${String(h).padStart(2, "0")}:00`, at: localTime(today, `${h}:00`) });
  for (const t of ["09:00", "13:00", "20:00"]) opts.push({ text: `غداً ${t}`, at: localTime(tomorrow, t) });
  for (let i = 0; i < opts.length; i += 3) rows.push(opts.slice(i, i + 3).map((o) => ({ text: o.text, callback_data: `at:${id}:${Math.round(o.at / MIN)}` })));
  rows.push([{ text: "↩️ رجوع", callback_data: `back:${id}` }]);
  return { inline_keyboard: rows };
}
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
  const n = (state.days[dayKey(c.at)] ?? []).indexOf(c.at) + 1;
  return [
    note || `🗓 ${when(c.at)}${n ? ` · المنشور ${n} من 4` : ""}`,
    "", ...(c.data || c.svg ? [] : [plain(c.text), ""]), `🔤 المعنى: ${c.ar}`, "", "📝 النص الذي سيُنشر:", c.caption,
  ].join("\n").slice(0, 1024);
}
async function sendCard(c) {
  const img = await renderCard(c);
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
  await tg("editMessageCaption", { chat_id: CHAT, message_id: c.msgId, caption: cardCaption(c, note), reply_markup: { inline_keyboard: [] } }).catch(() => {});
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
- "caption": the Facebook text: one short warm line in English (not the quote again), an optional question to invite comments, then 3 to 5 hashtags on the last line, always including #KimoSounds.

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

The post must make people stop, feel seen, and want to share it. Simple English that non-native speakers get at once, fresh and specific images, a little wit or a surprising turn. Never a famous quote or lyric, never a cliché, never ask people to vote with emojis or to tag friends. Respect the length limits strictly: long text does not fit the picture.

Also give:
- "ar": a natural Arabic translation of everything written on the picture (for the artist only),
- "caption": the Facebook text, in a different style from a usual caption: one or two short warm lines with 1 or 2 emojis, then 3 to 5 hashtags on the last line, always including #KimoSounds.`;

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
  const design = opts.design ?? nextDesign();
  const q = design === "svg" ? await invent(ask, { idea: opts.idea, words: opts.words, used: usedList(), designs: [...ALL_DESIGNS, ...state.concepts.slice(-80)] })
    : SCENES[design] ? await newScene(design, opts.idea) : await newQuote(opts.idea);
  if (q.concept) state.concepts.push(q.concept);
  const c = { id: Math.random().toString(36).slice(2, 10), at, ...q, design, seed: Math.floor(Math.random() * 1e9), status: "pending", created: NOW };
  state.cards.push(c);
  state.history.push(c.text);
  save();
  await sendCard(c);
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
  const url = await uploadImage(await renderCard(c));
  const at = Math.max(chosen ?? c.at, NOW + 3 * MIN);
  const timing = at > NOW + 5 * MIN ? { scheduledFor: new Date(at).toISOString() } : { publishNow: true };
  const body = { content: c.caption, mediaItems: [{ type: "image", url }], timezone: TZ, ...timing, platforms: [{ platform: "facebook", accountId }] };
  let r = await zfetch("POST", `${ZERNIO_V2}/posts`, body, `kimo-quote-${c.id}`);
  if (r.status >= 300 && v2Missing(r.status)) r = await zfetch("POST", `${ZERNIO}/posts`, body, `kimo-quote-${c.id}`);
  if (r.status >= 300) throw zErr(r);
  const p = r.data.post ?? r.data.data ?? r.data;
  c.zernioId = p?.id ?? p?._id;
  c.postAt = timing.publishNow ? NOW : at;
}

// ───────── buttons pressed ─────────
async function onButton(q) {
  const [act, id] = String(q.data ?? "").split(":");
  if (act === "pick") {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "البطاقة في الطريق ✍️" }).catch(() => {});
    return makeCard(nextSlot(), { design: id });
  }
  const c = state.cards.find((x) => x.id === id);
  const answer = (text) => tg("answerCallbackQuery", { callback_query_id: q.id, text }).catch(() => {});
  if (!c || c.status !== "pending") return answer("هذه البطاقة لم تعد تنتظر.");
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
    c.status = "rejected"; save();
    await closeCard(c, "❌ مرفوضة · هذه مقولة جديدة 👇");
    await answer("حسناً، مقولة جديدة في الطريق");
    if (c.at + LATE_OK > NOW) await makeCard(c.at);
  } else if (act === "time") {
    c.askTime = true; save();
    await tg("editMessageReplyMarkup", { chat_id: CHAT, message_id: c.msgId, reply_markup: timeButtons(c.id) });
    await answer("اختر وقتاً، أو اكتبه كرد على البطاقة مثل 21:45 أو غدا 10:30");
  } else if (act === "back") {
    await tg("editMessageReplyMarkup", { chat_id: CHAT, message_id: c.msgId, reply_markup: buttons(c.id) });
    await answer("");
  } else if (act === "art" && c.svg) {
    await answer("أصمّم شكلاً جديداً… دقيقة أو دقيقتان 🎨");
    await makeCard(c.at, { design: "svg", words: c.text });
    c.status = "rejected"; save();
    await closeCard(c, "🎨 تم تغيير التصميم 👇");
  } else if (act === "art") {
    await answer("شكل جديد في الطريق 🎨");
    await tg("deleteMessage", { chat_id: CHAT, message_id: c.msgId }).catch(() => closeCard(c, "🎨 تم تغيير التصميم 👇"));
    // a quote can move to another quote design; an everyday design keeps its words and changes colours
    if (!c.data) { const others = DESIGN_NAMES.filter((d) => d !== c.design); c.design = others[Math.floor(Math.random() * others.length)]; }
    c.seed = Math.floor(Math.random() * 1e9); save();
    await sendCard(c);
  }
}

const NAMES = { vinyl: "💿 أسطوانة", arch: "🕌 قوس مغربي", dunes: "🏜 صحراء", eq: "🎚 ترددات", drive: "🌆 نيون", editorial: "📖 مجلة", waves: "🌊 أمواج", moon: "🌙 قمر",
  search: "🔍 محرك بحث", lockscreen: "📱 شاشة قفل", receipt: "🧾 فاتورة", battery: "🪫 بطارية", newspaper: "📰 جريدة" };
const COMMANDS = [
  ["create", "🎨 تصميم جديد كلياً (يمكنك كتابة فكرة بعده)"],
  ["designs", "🗂 اختر تصميماً من القائمة"],
  ["idea", "💡 مقولة عن موضوع تكتبه بعده"],
  ["new", "✨ بطاقة جديدة الآن"],
  ["pending", "🕓 البطاقات التي تنتظر موافقتك"],
  ["approve", "✅ وافق على كل البطاقات المنتظرة"],
  ["status", "📅 مواعيد اليوم"],
  ["pause", "⏸ أوقف البطاقات اليومية"],
  ["resume", "▶️ أعد البطاقات اليومية"],
  ["help", "❓ شرح الأوامر"],
];
/** The menu and the description in Telegram, once (again when the commands change). */
async function setMenu() {
  const v = COMMANDS.map((c) => c.join(":")).join("|");
  if (state.menu === v) return;
  await tg("setMyCommands", { commands: COMMANDS.map(([command, description]) => ({ command, description })) });
  await tg("setMyDescription", { description: "بوت Kimo Sounds: يكتب ويصمّم 4 منشورات يومياً، وينشرها على فيسبوك بعد موافقتك." }).catch(() => {});
  state.menu = v; save();
}
/** The next posting time that has no card yet (looks up to 10 days ahead). */
function nextSlot() {
  for (let i = 0; i < 10; i++) {
    const key = dayKey(NOW + i * 24 * HOUR);
    planDay(key);
    const at = state.days[key].filter((x) => x > NOW && !state.cards.some((c) => c.at === x && c.status !== "rejected")).sort((a, b) => a - b)[0];
    if (at) return at;
  }
  throw new Error("كل مواعيد الأيام العشرة القادمة لها بطاقات.");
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
  if (cmd === "designs") {
    const b = ALL_DESIGNS.map((d) => ({ text: NAMES[d] ?? d, callback_data: `pick:${d}` }));
    const rows = [[{ text: "🎨 اخترع لي تصميماً جديداً", callback_data: "pick:svg" }]];
    for (let i = 0; i < b.length; i += 2) rows.push(b.slice(i, i + 2));
    return say("اختر التصميم، وأكتب له نصاً جديداً:", { reply_markup: { inline_keyboard: rows } });
  }
  if (cmd === "pending") {
    if (!waiting.length) return say("لا توجد بطاقات تنتظر 👌");
    for (const c of waiting) { await tg("deleteMessage", { chat_id: CHAT, message_id: c.msgId }).catch(() => {}); await sendCard(c); }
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
    const key = dayKey(NOW);
    const lines = (state.days[key] ?? []).map((at, i) => {
      const c = [...state.cards].reverse().find((x) => x.at === at && x.status !== "rejected");
      const t = c?.postAt && c.postAt !== at ? ` → ${when(c.postAt)}` : "";
      const st = !c ? "⏳ لم تُرسل بعد" : c.status === "pending" ? "🕓 تنتظر موافقتك" : c.status === "scheduled" ? "✅ مجدولة" : c.status === "expired" ? "⌛ انتهى وقتها" : c.status;
      return `${i + 1}. ${hhmm(at)} · ${st}${t}`;
    });
    await say(`📅 منشورات اليوم:\n${lines.join("\n") || "لا شيء"}`);
  } else if (t.startsWith("/new")) {
    const next = nextSlot();
    await makeCard(next);
  } else {
    await say(`أهلاً 👋 أنا بوت Kimo Sounds.\nأرسل لك 4 بطاقات يومياً، ولا أنشر شيئاً إلا بموافقتك.\n\n${COMMANDS.map(([c, d]) => `/${c}\n${d}`).join("\n\n")}`);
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
  const updates = await tg("getUpdates", { offset: state.tgOffset, timeout: 0, allowed_updates: ["message", "callback_query"] });
  if (updates.length) { state.tgOffset = updates[updates.length - 1].update_id + 1; save(); }
  const me = await tg("getMe");
  console.log(`Bot @${me.username}: ${updates.length} new update(s), chat id ${CHAT ? "set" : "not set yet"}`);

  // first set-up: tell the person their chat id
  if (!CHAT) {
    for (const u of updates) if (u.message) await tg("sendMessage", { chat_id: u.message.chat.id, text: `رقم المحادثة (Chat ID) الخاص بك هو:\n${u.message.chat.id}\n\nضعه في GitHub ← Settings ← Secrets باسم TELEGRAM_CHAT_ID` });
    return;
  }
  await setMenu().catch((e) => console.error(e.message));
  await handle(updates);

  // plan today and tomorrow, then send the cards whose time is near
  planDay(dayKey(NOW)); planDay(dayKey(NOW + 24 * HOUR));
  for (const at of Object.values(state.days).flat().sort((a, b) => a - b)) {
    const cards = state.cards.filter((c) => c.at === at && c.status !== "rejected");
    const live = cards.find((c) => c.status === "pending" || c.status === "scheduled");
    if (live?.status === "pending" && NOW > at + LATE_OK) {
      live.status = "expired"; save();
      await closeCard(live, "⌛ انتهى وقت هذه البطاقة ولم تُنشر.");
      continue;
    }
    if (!state.paused && !cards.length && NOW >= at - LEAD && NOW < at + HOUR) {
      try { await makeCard(at); } catch (e) { console.error(e); await say(`⚠️ لم أستطع صنع بطاقة ${hhmm(at)}: ${e.message}`).catch(() => {}); }
    }
  }

  // someone is talking to the bot: stay awake until 3 quiet minutes have passed (12 at most)
  if (updates.length && !env("BOT_NOW")) {
    const started = Date.now();
    for (let last = Date.now(); Date.now() - last < 3 * MIN && Date.now() - started < 12 * MIN; ) {
      const more = await tg("getUpdates", { offset: state.tgOffset, timeout: 25, allowed_updates: ["message", "callback_query"] });
      if (!more.length) continue;
      state.tgOffset = more[more.length - 1].update_id + 1; save();
      NOW = Date.now();
      await handle(more);
      last = Date.now();
    }
  }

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
  if (changed) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1) + "\n");
}
