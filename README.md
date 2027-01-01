# Kimo Sounds · Quote bot

Every day it makes 5 posts (one of them a small "they asked me… I said…" talk between 2 and 5 pm), draws each one as a card (13 designs: 8 quote designs and 5 everyday ones such as a search bar, a lock screen or a receipt; every design is used once before any comes back) and sends it to Telegram before its time. ✅ schedules it on the Facebook page (through Zernio), ❌ sends a new quote, 🎨 draws the same quote with another design. The Arabic meaning is shown in Telegram only.

Times (Morocco): two between 06:00 and 10:00, at least two hours apart, posted without asking (`/auto` turns this off; the cards are shown the evening before), one between 18:00–20:00 and one between 20:30–22:30 after a yes. A different minute every day.

`library/` holds ready designs. They and the memory of the bot are sealed (`src/vault.js`), because this repository is public. Files are named `<group>-<id>.bin` (morning, music, nature, evening). A design is deleted after it is posted or refused. Fonts: Google Fonts (OFL / Apache 2.0).

Secrets (Settings → Secrets and variables → Actions): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ANTHROPIC_API_KEY`, `ZERNIO_API_KEY`.

Telegram commands: `/create [idea]` invents a brand-new design, `/designs` choose one, `/idea <subject>`, `/new`, `/pending`, `/approve`, `/status`, `/pause`, `/resume`, `/help`.

Look at the designs: `npm ci && npm run preview` (pictures in `preview/`).

## Instant answers (optional)

`worker/` is a small Cloudflare Worker (free plan) that receives the Telegram messages, answers at once and starts the bot. Add the secrets `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers") and `RUN_TOKEN` (GitHub fine-grained token, only this repository, Actions: read and write), then run the workflow "Instant answers (Cloudflare)". Without it the bot reads its messages from Telegram by itself.

## Song posts
Tuesday, Friday and Sunday, the first evening post is about his own songs: an album of 5 pictures for a feeling, a "which line is you?" picture, one song in 5 pictures, or a playlist. The covers come from kimosounds.com, the ready posts are sealed in `data/songs.bin`, and every line is word for word from the lyrics on the site. A song that is new on the site gets its own post on the next Sunday. `/songs` makes one right away. They always need a yes in Telegram.

The five-picture posts go to Facebook as a real carousel: square cards to swipe, each opening its song page. If Facebook refuses one, the same pictures are posted as an album. A few minutes after every post the bot checks that it is really published.

## Running out
When about a week of ready designs is left, Telegram sends a reminder with a button; one press (or `/refill`) makes 10 or 30 new designs, two in every run, and shows them. Song posts need nothing: when the ready ones are finished, Claude picks the theme, songs and lines from the site.
