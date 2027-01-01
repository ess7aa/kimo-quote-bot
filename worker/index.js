// Instant answers for the Telegram bot (Cloudflare Workers, free plan).
// Telegram sends every message here. Simple things are answered at once; everything is kept in a small
// inbox and the real bot (GitHub Actions) is started to do the work. A timer also starts it for the daily cards.
import { DurableObject } from "cloudflare:workers";
import { HELP, MIN, buttons, designsMessage, timeButtons } from "../src/shared.js";

const REPO = "ess7aa/kimo-quote-bot";
const STARTING = 4 * MIN; // a run was asked for: do not ask again before
const AWAKE = 20 * MIN;   // the bot is reading the inbox itself

export class Inbox extends DurableObject {
  /** Keeps a message. fresh: not seen before; live: the bot is awake; wake: start the bot. */
  async add(update) {
    const seen = (await this.ctx.storage.get("seen")) ?? [];
    if (seen.includes(update.update_id)) return { fresh: false };
    const seq = Math.max(Date.now(), ((await this.ctx.storage.get("seq")) ?? 0) + 1);
    await this.ctx.storage.put({ seq, seen: [...seen, update.update_id].slice(-60), [`u:${seq}`]: { seq, update } });
    const live = ((await this.ctx.storage.get("live")) ?? 0) > Date.now();
    return { fresh: true, live, wake: await this.wake() };
  }
  /** true when a run must be started now. */
  async wake() {
    const now = Date.now(), busy = Math.max((await this.ctx.storage.get("live")) ?? 0, (await this.ctx.storage.get("starting")) ?? 0);
    if (busy > now) return false;
    await this.ctx.storage.put("starting", now + STARTING);
    return true;
  }
  async notStarted() { await this.ctx.storage.put("starting", 0); }
  async items(ack) {
    const all = [...(await this.ctx.storage.list({ prefix: "u:" })).values()];
    const old = all.filter((x) => x.seq <= ack).map((x) => `u:${x.seq}`);
    for (let i = 0; i < old.length; i += 100) await this.ctx.storage.delete(old.slice(i, i + 100));
    return all.filter((x) => x.seq > ack);
  }
  async take(ack) {
    await this.ctx.storage.put("live", Date.now() + AWAKE);
    return this.items(ack);
  }
  /** The bot goes to sleep. true when something is still waiting. */
  async done(ack, status) {
    await this.ctx.storage.put({ live: 0, starting: 0, ...(status ? { status } : {}) });
    return (await this.items(ack)).length > 0 && this.wake();
  }
  async status() { return (await this.ctx.storage.get("status")) ?? ""; }
}

const box = (env) => env.INBOX.get(env.INBOX.idFromName("main"));

async function tg(env, method, body) {
  const r = await fetch(`${env.TG_API || "https://api.telegram.org"}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return !!r?.ok;
}
const say = (env, text, extra = {}) => tg(env, "sendMessage", { chat_id: env.TELEGRAM_CHAT_ID, text, ...extra });

async function startBot(env, tell) {
  const r = await fetch(`${env.GH_API || "https://api.github.com"}/repos/${REPO}/actions/workflows/bot.yml/dispatches`, {
    method: "POST", body: JSON.stringify({ ref: "main" }),
    headers: { Authorization: `Bearer ${env.RUN_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "quote-bot", "X-GitHub-Api-Version": "2022-11-28" },
  }).catch(() => null);
  if (r?.ok) return;
  console.error("GitHub did not start the bot:", r?.status);
  await box(env).notStarted();
  if (tell) await say(env, [401, 403, 404].includes(r?.status)
    ? "⚠️ مفتاح GitHub انتهى أو تغيّر، فلا أستطيع تشغيل البوت. جدّد المفتاح RUN_TOKEN. رسالتك محفوظة."
    : "⚠️ GitHub لا يستجيب الآن. رسالتك محفوظة، وسأحاول مرة أخرى خلال 10 دقائق.");
}

const PRESSED = { ok: "وصلني ✅ أجدول البطاقة…", at: "وصلني ✅ أجدول البطاقة…", no: "حسناً، مقولة جديدة في الطريق", art: "شكل جديد في الطريق 🎨", pick: "البطاقة في الطريق ✍️", refill: "وصلني ✅",
  time: "اختر وقتاً، أو اكتبه كرد على البطاقة مثل 21:45 أو غدا 10:30", back: "" };

async function onUpdate(env, u) {
  const q = u.callback_query, m = u.message;
  if (String((q?.message ?? m)?.chat?.id ?? "") !== env.TELEGRAM_CHAT_ID) return; // only the artist
  const cmd = (m?.text ?? "").trim().match(/^\/(\w+)/)?.[1];
  // answered here completely
  if (cmd === "help" || cmd === "start") return say(env, HELP);
  if (cmd === "designs") return say(env, ...designsMessage());
  if (cmd === "status") { const s = await box(env).status(); if (s) return say(env, s); }

  const { fresh, live, wake } = await box(env).add(u);
  if (!fresh) return;
  const jobs = [];
  if (wake) jobs.push(startBot(env, true));
  if (q) {
    const [act, id] = String(q.data ?? "").split(":");
    jobs.push(tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: PRESSED[act] ?? "" }));
    if (act === "time" || act === "back") jobs.push(tg(env, "editMessageReplyMarkup", { chat_id: env.TELEGRAM_CHAT_ID, message_id: q.message.message_id, reply_markup: act === "time" ? timeButtons(id, Date.now()) : buttons(id) }));
  } else jobs.push(live ? tg(env, "sendChatAction", { chat_id: env.TELEGRAM_CHAT_ID, action: "typing" }) : say(env, "👌 وصلني طلبك، أبدأ الآن (دقيقة تقريباً)."));
  await Promise.all(jobs);
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (req.method !== "POST") return new Response("ok");
    if ((req.headers.get("x-telegram-bot-api-secret-token") ?? req.headers.get("x-key")) !== env.INBOX_KEY) return new Response("no", { status: 403 });
    const body = await req.json();
    if (path === "/tg") { await onUpdate(env, body); return new Response("ok"); }
    if (path === "/take") return Response.json(await box(env).take(body.ack));
    if (path === "/done") { if (await box(env).done(body.ack, body.status)) ctx.waitUntil(startBot(env, true)); return Response.json({}); }
    return new Response("no", { status: 404 });
  },
  async scheduled(_event, env) { if (await box(env).wake()) await startBot(env, false); },
};
