// Used by the bot (GitHub) and by the instant answers (Cloudflare): no Node-only code here.
export const TZ = "Africa/Casablanca";
export const MIN = 60_000, HOUR = 60 * MIN;
export const ALL_DESIGNS = ["vinyl", "arch", "dunes", "eq", "drive", "editorial", "waves", "moon", "search", "lockscreen", "receipt", "battery", "newspaper"];

// ───────── time (Morocco) ─────────
const fmt = (opts) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", ...opts });
function parts(ms) {
  const p = Object.fromEntries(fmt({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
export const dayKey = (ms) => { const p = parts(ms); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
/** Epoch ms of a Morocco wall-clock time. */
export function localTime(key, hhmm) {
  const [y, m, d] = key.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  let t = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 2; i++) { const p = parts(t); t += Date.UTC(y, m - 1, d, h, mi) - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min); }
  return t;
}
export const hhmm = (ms) => { const p = parts(ms); return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`; };
const dayName = (ms) => new Intl.DateTimeFormat("ar-u-nu-latn", { timeZone: TZ, weekday: "long" }).format(new Date(ms));
export const when = (ms) => `${dayName(ms)} ${hhmm(ms)}`;

// ───────── buttons and texts ─────────
export const buttons = (id) => ({ inline_keyboard: [
  [{ text: "✅ موافق", callback_data: `ok:${id}` }, { text: "❌ رفض", callback_data: `no:${id}` }],
  [{ text: "⏰ أختار أنا وقت النشر", callback_data: `time:${id}` }],
  [{ text: "🎨 نفس الكلام بشكل آخر", callback_data: `art:${id}` }],
] });
/** Times to choose from: now, the next hours of today, and 3 times tomorrow. */
export function timeButtons(id, now) {
  const rows = [[{ text: "🚀 الآن", callback_data: `at:${id}:0` }]];
  const today = dayKey(now), tomorrow = dayKey(now + 24 * HOUR);
  const opts = [];
  for (let h = parts(now).h + 1; h <= 23 && opts.length < 8; h++) opts.push({ text: `اليوم ${String(h).padStart(2, "0")}:00`, at: localTime(today, `${h}:00`) });
  for (const t of ["09:00", "13:00", "20:00"]) opts.push({ text: `غداً ${t}`, at: localTime(tomorrow, t) });
  for (let i = 0; i < opts.length; i += 3) rows.push(opts.slice(i, i + 3).map((o) => ({ text: o.text, callback_data: `at:${id}:${Math.round(o.at / MIN)}` })));
  rows.push([{ text: "↩️ رجوع", callback_data: `back:${id}` }]);
  return { inline_keyboard: rows };
}
const NAMES = { vinyl: "💿 أسطوانة", arch: "🕌 قوس مغربي", dunes: "🏜 صحراء", eq: "🎚 ترددات", drive: "🌆 نيون", editorial: "📖 مجلة", waves: "🌊 أمواج", moon: "🌙 قمر",
  search: "🔍 محرك بحث", lockscreen: "📱 شاشة قفل", receipt: "🧾 فاتورة", battery: "🪫 بطارية", newspaper: "📰 جريدة" };
export const COMMANDS = [
  ["create", "🎨 تصميم جديد كلياً (يمكنك كتابة فكرة بعده)"],
  ["designs", "🗂 اختر تصميماً من القائمة"],
  ["idea", "💡 مقولة عن موضوع تكتبه بعده"],
  ["new", "✨ بطاقة جديدة الآن"],
  ["songs", "🎵 منشور من أغانيك الآن"],
  ["refill", "🎨 اصنع دفعة تصاميم جديدة"],
  ["pending", "🕓 البطاقات التي تنتظر موافقتك"],
  ["approve", "✅ وافق على كل البطاقات المنتظرة"],
  ["status", "📅 مواعيد اليوم"],
  ["auto", "🤖 تشغيل أو إيقاف النشر الصباحي التلقائي"],
  ["pause", "⏸ أوقف البطاقات اليومية"],
  ["resume", "▶️ أعد البطاقات اليومية"],
  ["help", "❓ شرح الأوامر"],
];
export const HELP = `أهلاً 👋 أنا بوت Kimo Sounds.\nكل يوم 5 صور:\n🤖 صورتان بين 6 و 10 صباحاً تُنشران تلقائياً (تراهما في المساء قبلها)\n💬 صورة «سألوني… قلت» بين 2 و 5 مساءً تنتظر موافقتك\n✅ صورتان في المساء تنتظران موافقتك\n🎵 مساء الثلاثاء والجمعة والأحد: منشور من أغانيك\n\n${COMMANDS.map(([c, d]) => `/${c}\n${d}`).join("\n\n")}`;
export function designsMessage() {
  const b = ALL_DESIGNS.map((d) => ({ text: NAMES[d] ?? d, callback_data: `pick:${d}` }));
  const rows = [[{ text: "🎨 اخترع لي تصميماً جديداً", callback_data: "pick:svg" }]];
  for (let i = 0; i < b.length; i += 2) rows.push(b.slice(i, i + 2));
  return ["اختر التصميم، وأكتب له نصاً جديداً:", { reply_markup: { inline_keyboard: rows } }];
}
