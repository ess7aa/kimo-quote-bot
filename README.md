# Kimo Sounds · Quote bot

Every day it writes 4 new quotes, draws each one as a card (13 designs: 8 quote designs and 5 everyday ones such as a search bar, a lock screen or a receipt; every design is used once before any comes back) and sends it to Telegram before its time. ✅ schedules it on the Facebook page (through Zernio), ❌ sends a new quote, 🎨 draws the same quote with another design. The Arabic meaning is shown in Telegram only.

Times (Morocco): one between 08:00–10:00, 11:00–13:00, 18:00–20:00 and 20:30–22:30, a different minute every day.

Secrets (Settings → Secrets and variables → Actions): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ANTHROPIC_API_KEY`, `ZERNIO_API_KEY`.

Telegram commands: `/create [idea]` invents a brand-new design, `/designs` choose one, `/idea <subject>`, `/new`, `/pending`, `/approve`, `/status`, `/pause`, `/resume`, `/help`.

Look at the designs: `npm ci && npm run preview` (pictures in `preview/`).

## Instant answers (optional)

`worker/` is a small Cloudflare Worker (free plan) that receives the Telegram messages, answers at once and starts the bot. Add the secrets `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers") and `RUN_TOKEN` (GitHub fine-grained token, only this repository, Actions: read and write), then run the workflow "Instant answers (Cloudflare)". Without it the bot reads its messages from Telegram by itself.
