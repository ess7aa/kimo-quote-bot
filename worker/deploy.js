// Puts the instant answers on Cloudflare and connects Telegram to them. Run by .github/workflows/instant.yml.
// The logs of this repository are public: account names and addresses are masked and never printed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const need = ["CLOUDFLARE_API_TOKEN", "RUN_TOKEN", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"];
const E = Object.fromEntries(need.map((k) => [k, (process.env[k] ?? "").trim()]));
const stop = (msg) => { console.log(`::error::${msg}`); process.exit(1); };
const hide = (v) => v && console.log(`::add-mask::${v}`);
const missing = need.filter((k) => !E[k]);
if (missing.length) stop(`Missing secrets: ${missing.join(", ")}`);

const CF = process.env.CF_API || "https://api.cloudflare.com/client/v4";
async function cf(method, url, body) {
  const r = await fetch(CF + url, { method, headers: { Authorization: `Bearer ${E.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok && d.success, result: d.result, codes: (d.errors ?? []).map((e) => e.code).join(","), status: r.status };
}
async function tg(method, body) {
  const r = await fetch(`${process.env.TG_API || "https://api.telegram.org"}/bot${E.TELEGRAM_BOT_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const d = await r.json();
  if (!d.ok) stop(`Telegram ${method}: ${d.description}`);
  return d.result;
}

const acc = await cf("GET", "/accounts");
if (!acc.ok || !acc.result?.length) stop(`The Cloudflare token does not work or sees no account (HTTP ${acc.status}, ${acc.codes})`);
const account = acc.result[0].id;
hide(account); hide(acc.result[0].name);

let sub = (await cf("GET", `/accounts/${account}/workers/subdomain`)).result?.subdomain;
if (!sub) {
  const made = await cf("PUT", `/accounts/${account}/workers/subdomain`, { subdomain: `kimo-${crypto.randomBytes(4).toString("hex")}` });
  if (!made.ok) stop(`Cloudflare did not give a workers.dev address (HTTP ${made.status}, ${made.codes})`);
  sub = made.result.subdomain;
}
hide(sub);

const key = crypto.createHash("sha256").update(`kimo-inbox:${E.TELEGRAM_BOT_TOKEN}`).digest("hex");
hide(key);
const secrets = path.join(process.env.RUNNER_TEMP || "/tmp", "worker-secrets.json");
fs.writeFileSync(secrets, JSON.stringify({ TELEGRAM_BOT_TOKEN: E.TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID: E.TELEGRAM_CHAT_ID, RUN_TOKEN: E.RUN_TOKEN, INBOX_KEY: key }), { mode: 0o600 });
const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.env.SKIP_WRANGLER ? { status: 0 } : spawnSync("npx", ["--yes", "wrangler@4.177.0", "deploy", "--config", path.join(here, "wrangler.json"), "--secrets-file", secrets],
  { encoding: "utf8", env: { ...process.env, CLOUDFLARE_API_TOKEN: E.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: account, CI: "1", NO_COLOR: "1" } });
fs.rmSync(secrets);
if (out.status !== 0) { console.log(`${out.stdout}\n${out.stderr}`.replace(/[^\s@"']+@[^\s@"']+/g, "***").slice(-3000)); stop("Cloudflare did not accept the code"); }
console.log("Code is on Cloudflare.");

// a new address needs a moment before it answers
const url = process.env.WORKER_URL || `https://kimo-bot.${sub}.workers.dev`;
let up = false, why = "";
for (let i = 0; i < 18 && !up; i++) {
  up = await fetch(url, { signal: AbortSignal.timeout(5000) }).then(async (r) => { const t = await r.text(); why = `HTTP ${r.status} ${t.match(/error code: \d+/i)?.[0] ?? t.match(/<title>([^<]*)/)?.[1] ?? ""}`; return r.ok && t === "ok"; }).catch((e) => { why = e.cause?.code || e.name; return false; });
  if (!up) await new Promise((r) => setTimeout(r, 5000));
}
if (!up) stop(`The Cloudflare address does not answer yet (${why}): run this workflow again in a few minutes.`);

// can the GitHub key start the bot? (it waits for this workflow to finish)
const run = await fetch(`${process.env.GH_API || "https://api.github.com"}/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/bot.yml/dispatches`, {
  method: "POST", body: JSON.stringify({ ref: "main" }), headers: { Authorization: `Bearer ${E.RUN_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "quote-bot" } });
if (!run.ok) stop(`RUN_TOKEN cannot start the bot (HTTP ${run.status}): it needs this repository and Actions: Read and write.`);

// forget what the bot already read, then let Telegram send everything new to Cloudflare
if (!(await tg("getWebhookInfo")).url) {
  const last = await tg("getUpdates", { offset: -1, limit: 1, timeout: 0 }), offset = last.length ? last[0].update_id + 1 : 0;
  if (offset) await tg("getUpdates", { offset, limit: 1, timeout: 0 });
}
await tg("setWebhook", { url: `${url}/tg`, secret_token: key, allowed_updates: ["message", "callback_query"], max_connections: 1 });
await tg("sendMessage", { chat_id: E.TELEGRAM_CHAT_ID, text: "⚡ أصبحت أرد عليك فوراً.\nجرّب: /help" });
console.log("Telegram is connected. Instant answers are on.");
