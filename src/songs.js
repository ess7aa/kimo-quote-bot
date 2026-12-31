// Posts about the artist's own songs: covers and lines from kimosounds.com, drawn as 1 or 5 pictures.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { rng, setup } from "./render.js";

export const SITE = process.env.SONGS_SITE || "https://kimosounds.com";
const W = 1080, H = 1350;

// ───────── small tools ─────────
const covers = new Map();
async function cover(k) {
  if (!covers.has(k)) {
    let res = await fetch(`${SITE}/c/${k}-l.webp`);
    if (!res.ok) res = await fetch(`${SITE}/c/${k}.webp`);
    if (!res.ok) throw new Error(`cover ${k}: HTTP ${res.status}`);
    const img = await loadImage(Buffer.from(await res.arrayBuffer()));
    covers.set(k, { img, hue: mainHue(img) });
  }
  return covers.get(k);
}
/** The strongest colour of a cover, as a hue; greys fall back to a warm tone. */
function mainHue(img) {
  const c = createCanvas(32, 32), g = c.getContext("2d");
  g.drawImage(img, 0, 0, 32, 32);
  const d = g.getImageData(0, 0, 32, 32).data, bins = Array(24).fill(0);
  for (let i = 0; i < d.length; i += 4) {
    const [r, gg, b] = [d[i], d[i + 1], d[i + 2]], max = Math.max(r, gg, b), min = Math.min(r, gg, b), s = max - min;
    if (s < 24) continue;
    const h = max === r ? ((gg - b) / s + 6) % 6 : max === gg ? (b - r) / s + 2 : (r - gg) / s + 4;
    bins[Math.floor(h * 4) % 24] += s;
  }
  const top = Math.max(...bins);
  return top ? bins.indexOf(top) * 15 + 7 : 28;
}
const hsl = (h, s, l, a = 1) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${a})`;
const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
function sheet() { const c = createCanvas(W, H); return [c, c.getContext("2d")]; }
function grad(g, ...stops) { const f = g.createLinearGradient(0, 0, W * 0.35, H); stops.forEach((s, i) => f.addColorStop(i / (stops.length - 1), s)); g.fillStyle = f; g.fillRect(0, 0, W, H); }
function blurred(g, img, dark) {
  g.save(); g.filter = "blur(46px)"; g.drawImage(img, -335, -120, 1750, 1590); g.restore();
  const f = g.createLinearGradient(0, 0, 0, H); f.addColorStop(0, `rgba(8,8,18,${dark - 0.12})`); f.addColorStop(1, `rgba(8,8,18,${dark + 0.16})`);
  g.fillStyle = f; g.fillRect(0, 0, W, H);
}
function art(g, img, x, y, s, { r = 26, turn = 0, frame = 0, shadow = 0.45 } = {}) {
  g.save(); g.translate(x + s / 2, y + s / 2); g.rotate(turn * Math.PI / 180);
  g.shadowColor = `rgba(0,0,0,${shadow})`; g.shadowBlur = 44; g.shadowOffsetY = 18;
  g.fillStyle = frame ? "#fffdf8" : "#222"; rr(g, -s / 2 - frame, -s / 2 - frame, s + 2 * frame, s + 2 * frame + frame * 2.2, frame ? 10 : r); g.fill();
  g.shadowColor = "transparent"; rr(g, -s / 2, -s / 2, s, s, frame ? 4 : r); g.clip(); g.drawImage(img, -s / 2, -s / 2, s, s);
  g.restore();
}
/** Text in a box: keeps the given lines, wraps when needed and gets smaller until it fits. Returns the bottom. */
function text(g, t, x, y, w, h, font, size, color, { align = "center", lh = 1.18, shadow = false, mid = true } = {}) {
  let lines, s = size;
  const parts = t.split("\n"), set = () => { g.font = `${s}px "${font}", "Noto Color Emoji"`; }, wide = (x) => g.measureText(x).width;
  // a little smaller is better than breaking the artist's lines
  for (; s > size * 0.76; s -= 2) { set(); if (parts.every((x) => wide(x) <= w) && parts.length * s * lh <= h) break; }
  if (s <= size * 0.76) s = size;
  for (; ; s -= 2) {
    set(); lines = [];
    for (const part of parts) {
      // the narrowest width that keeps the same number of lines: no lonely last word
      const wrap = (max) => { const out = []; let cur = ""; for (const word of part.split(" ")) { const next = cur ? `${cur} ${word}` : word; if (wide(next) > max && cur) { out.push(cur); cur = word; } else cur = next; } return [...out, cur]; };
      let best = wrap(w); const n = best.length;
      if (n > 1) for (let m = w - 20; m > w * 0.4; m -= 20) { const l = wrap(m); if (l.length > n || l.some((x) => wide(x) > m)) break; best = l; }
      lines.push(...best);
    }
    if ((lines.length * s * lh <= h && lines.every((l) => g.measureText(l).width <= w)) || s <= 30) break;
  }
  g.save(); g.fillStyle = color; g.textAlign = align; g.textBaseline = "alphabetic";
  if (shadow) { g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 18; g.shadowOffsetY = 3; }
  let yy = y + (mid ? (h - lines.length * s * lh) / 2 : 0) + s * 0.94;
  for (const l of lines) { g.fillText(l, x, yy); yy += s * lh; }
  g.restore();
  return yy - s * 0.94;
}
const FONT = ["Montserrat Bold", "DM Serif Display", "Abril Fatface", "Playfair Display", "Montserrat Bold", "DM Serif Display"];
const foot = (g, color, y = 1306) => { g.save(); g.font = '34px "Montserrat"'; g.fillStyle = color; g.textAlign = "center"; g.fillText("kimosounds.com", W / 2, y); g.restore(); };
function dots(g, i, n, on, off, y = 1238) { for (let j = 0; j < n; j++) { const w = j === i ? 44 : 14, x = W / 2 - (n * 32) / 2 + j * 32 + (j > i ? 30 : 0) - 15; g.fillStyle = j === i ? on : off; rr(g, x, y, w, 14, 7); g.fill(); } }

// ───────── one song per picture: five looks ─────────
const LOOKS = [
  // the cover glowing on its own blurred light
  (g, c, it, n, o) => { blurred(g, c.img, 0.5); art(g, c.img, 200, 80, 680); text(g, it.line, 540, 800, 960, 290, o.font, 84, "#fff", { shadow: true }); text(g, it.name, 540, 1115, 900, 90, "Montserrat Bold", 50, "#ffd98a", { shadow: true }); dots(g, n, o.n, "#fff", "rgba(255,255,255,.4)"); foot(g, "rgba(255,255,255,.85)"); },
  // paper and a printed photo
  (g, c, it, n, o) => { grad(g, hsl(c.hue, 55, 94), hsl(c.hue + 20, 60, 86)); text(g, it.line, 540, 70, 940, 330, o.font, 92, hsl(c.hue, 60, 16)); art(g, c.img, 235, 425, 610, { frame: 26, turn: n % 2 ? 3 : -3, shadow: 0.3 }); text(g, it.name, 540, 1150, 900, 76, "Montserrat Bold", 50, hsl(c.hue, 65, 30)); dots(g, n, o.n, hsl(c.hue, 65, 30), hsl(c.hue, 40, 74), 1240); foot(g, hsl(c.hue, 50, 28)); },
  // the cover fills the top and melts into its colour
  (g, c, it, n, o) => {
    const dark = hsl(c.hue, 48, 11); g.fillStyle = dark; g.fillRect(0, 0, W, H); g.drawImage(c.img, 0, 0, W, W);
    const f = g.createLinearGradient(0, 600, 0, 1000); f.addColorStop(0, hsl(c.hue, 48, 11, 0)); f.addColorStop(0.92, dark); g.fillStyle = f; g.fillRect(0, 600, W, 481);
    text(g, it.line, 540, 830, 970, 290, o.font, 88, "#fff", { shadow: true }); text(g, it.name, 540, 1130, 900, 80, "Montserrat Bold", 50, hsl(c.hue, 85, 76)); dots(g, n, o.n, "#fff", "rgba(255,255,255,.35)"); foot(g, "rgba(255,255,255,.85)");
  },
  // a record coming out of its sleeve
  (g, c, it, n, o) => {
    grad(g, hsl(c.hue + 12, 52, 30), hsl(c.hue, 58, 15));
    g.save(); g.translate(700, 385); g.fillStyle = "#0c0c10"; g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 40; g.beginPath(); g.arc(0, 0, 285, 0, 7); g.fill(); g.shadowColor = "transparent";
    g.strokeStyle = "rgba(255,255,255,.09)"; g.lineWidth = 2; for (let r = 120; r < 280; r += 14) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
    g.beginPath(); g.arc(0, 0, 98, 0, 7); g.clip(); g.drawImage(c.img, -98, -98, 196, 196); g.restore();
    art(g, c.img, 95, 90, 590, { r: 8 });
    text(g, it.line, 540, 750, 960, 320, o.font, 90, "#fff6e6"); text(g, it.name, 540, 1100, 900, 84, "Montserrat Bold", 50, hsl(c.hue + 30, 90, 74)); dots(g, n, o.n, "#fff6e6", "rgba(255,246,230,.35)"); foot(g, "rgba(255,246,230,.85)");
  },
  // a player on a phone
  (g, c, it, n, o) => {
    grad(g, hsl(c.hue, 45, 80), hsl(c.hue + 30, 55, 66)); g.save(); g.shadowColor = "rgba(0,0,0,.35)"; g.shadowBlur = 60; g.shadowOffsetY = 20; g.fillStyle = hsl(c.hue, 40, 11); rr(g, 110, 60, 860, 1170, 60); g.fill(); g.restore();
    art(g, c.img, 260, 110, 560, { r: 30 }); text(g, it.name, 540, 690, 760, 76, "Montserrat Bold", 48, hsl(c.hue, 85, 78));
    text(g, it.line, 540, 775, 780, 270, o.font, 76, "#fff");
    g.fillStyle = "rgba(255,255,255,.25)"; rr(g, 190, 1072, 700, 10, 5); g.fill(); g.fillStyle = "#fff"; rr(g, 190, 1072, 700 * (n + 0.6) / o.n, 10, 5); g.fill(); g.beginPath(); g.arc(190 + 700 * (n + 0.6) / o.n, 1077, 15, 0, 7); g.fill();
    g.beginPath(); g.arc(540, 1154, 46, 0, 7); g.fill(); g.fillStyle = hsl(c.hue, 40, 11); rr(g, 520, 1132, 13, 44, 4); g.fill(); rr(g, 547, 1132, 13, 44, 4); g.fill();
    g.fillStyle = "#fff"; for (const [x, d] of [[390, -1], [690, 1]]) { g.beginPath(); g.moveTo(x - 18 * d, 1130); g.lineTo(x + 18 * d, 1154); g.lineTo(x - 18 * d, 1178); g.fill(); rr(g, x + (d > 0 ? 18 : -24), 1130, 6, 48, 2); g.fill(); }
    foot(g, hsl(c.hue, 55, 16), 1300);
  },
];

/** First picture of a five-picture album. */
function opening(g, cs, p, o) {
  const h = cs[0].hue;
  if (o.open === 0) { // covers spread like cards
    grad(g, hsl(h, 50, 16), hsl(h - 22, 46, 32), hsl(h - 40, 58, 54));
    text(g, p.title, 540, 90, 940, 330, o.font, 112, "#fff", { shadow: true });
    cs.forEach((c, i) => art(g, c.img, 60 + i * 186, 500 + [40, 0, 0, 40][i], 400, { turn: [-10, -3, 4, 11][i] }));
  } else if (o.open === 1) { // four covers as a window
    grad(g, hsl(h, 50, 95), hsl(h + 25, 55, 86));
    cs.forEach((c, i) => art(g, c.img, 135 + (i % 2) * 415, 70 + Math.floor(i / 2) * 415, 395, { r: 20, shadow: 0.25 }));
    text(g, p.title, 540, 920, 960, 260, o.font, 100, hsl(h, 60, 15));
  } else { // one big blurred light, covers in a row
    blurred(g, cs[0].img, 0.5);
    cs.forEach((c, i) => art(g, c.img, 60 + i * 246, 120, 222, { r: 18 }));
    text(g, p.title, 540, 400, 940, 600, o.font, 140, "#fff", { shadow: true });
  }
  const light = o.open === 1;
  text(g, p.cta || "swipe", 540, 1160, 900, 80, "Montserrat Bold", 48, light ? hsl(h, 70, 32) : "#ffe2a0", { shadow: !light });
  foot(g, light ? hsl(h, 50, 25) : "rgba(255,255,255,.85)");
}

/** Four songs with numbers in one picture. */
function vote(g, cs, p, o) {
  const h = cs[0].hue, badge = (n, x, y) => { g.save(); g.fillStyle = "#fff"; g.shadowColor = "rgba(0,0,0,.4)"; g.shadowBlur = 14; g.beginPath(); g.arc(x, y, 46, 0, 7); g.fill(); g.restore(); text(g, String(n), x, y - 33, 90, 66, "Montserrat Bold", 54, "#1a1420"); };
  if (o.vote === 0) { // window of four covers
    grad(g, hsl(h, 60, 96), hsl(h + 25, 65, 87)); text(g, p.title, 540, 24, 1000, 118, o.font, 70, hsl(h, 60, 17));
    cs.forEach((c, i) => { const x = 105 + (i % 2) * 460, y = 160 + Math.floor(i / 2) * 560; art(g, c.img, x + 15, y, 380, { r: 24, shadow: 0.25 }); badge(i + 1, x + 372, y + 24); text(g, p.items[i].line, x + 205, y + 388, 450, 98, "Montserrat Bold", 38, hsl(h, 55, 15), { lh: 1.14 }); text(g, p.items[i].name, x + 205, y + 486, 440, 50, "Montserrat", 35, hsl(h, 65, 32)); });
    foot(g, hsl(h, 50, 25), 1322);
  } else if (o.vote === 1) { // four strips
    grad(g, hsl(h, 50, 12), hsl(h + 30, 50, 24)); text(g, p.title, 540, 24, 1000, 120, o.font, 74, "#fff");
    cs.forEach((c, i) => { const y = 165 + i * 275; g.fillStyle = hsl(c.hue, 45, 30); rr(g, 60, y, 960, 252, 34); g.fill(); art(g, c.img, 60, y, 252, { r: 34, shadow: 0 }); badge(i + 1, 90, y + 32); text(g, p.items[i].line, 345, y + 18, 650, 150, "Montserrat Bold", 50, "#fff", { align: "left" }); text(g, p.items[i].name, 345, y + 172, 650, 60, "Montserrat", 38, "#ffe2a0", { align: "left" }); });
    foot(g, "rgba(255,255,255,.85)", 1312);
  } else { // the covers fill the picture
    g.fillStyle = "#0c0c12"; g.fillRect(0, 0, W, H);
    cs.forEach((c, i) => { const x = (i % 2) * 540, y = 150 + Math.floor(i / 2) * 565; g.save(); g.beginPath(); g.rect(x + 5, y, 530, 555); g.clip(); g.drawImage(c.img, x - 8, y - 2, 556, 556); const f = g.createLinearGradient(0, y + 150, 0, y + 555); f.addColorStop(0, "rgba(6,6,12,0)"); f.addColorStop(0.6, "rgba(6,6,12,.82)"); f.addColorStop(1, "rgba(6,6,12,.95)"); g.fillStyle = f; g.fillRect(x, y, 545, 556); g.restore(); badge(i + 1, x + 474, y + 62); text(g, p.items[i].line, x + 270, y + 345, 490, 140, "Montserrat Bold", 46, "#fff", { shadow: true }); text(g, p.items[i].name, x + 270, y + 486, 480, 56, "Montserrat", 38, "#ffe2a0", { shadow: true }); });
    text(g, p.title, 540, 14, 1020, 122, o.font, 74, "#fff"); foot(g, "rgba(255,255,255,.9)", 1322);
  }
}

/** Five songs in one picture. */
function list(g, cs, p, o) {
  const h = cs[0].hue, light = o.list === 1;
  if (o.list === 0) blurred(g, cs[0].img, 0.62); else if (light) grad(g, hsl(h, 45, 95), hsl(h + 25, 55, 86)); else grad(g, hsl(h, 50, 14), hsl(h + 45, 45, 32));
  const ink = light ? hsl(h, 60, 15) : "#fff", soft = light ? hsl(h, 60, 33) : "#ffe2a0";
  text(g, p.title, 540, 28, 1000, 150, o.font, 80, ink);
  cs.forEach((c, i) => {
    const y = 195 + i * 203, right = o.list === 2 && i % 2, x = right ? 835 : 65;
    if (light) { g.fillStyle = "rgba(255,255,255,.72)"; rr(g, 45, y - 10, 990, 198, 30); g.fill(); }
    art(g, c.img, x, y, 178, { r: 20, shadow: light ? 0.15 : 0.4 });
    const tx = right ? 800 : 280, a = right ? "right" : "left";
    text(g, p.items[i].name, tx, y + 4, 720, 76, "Montserrat Bold", 54, ink, { align: a }); text(g, p.items[i].line, tx, y + 82, 720, 96, "Montserrat", 40, soft, { align: a, lh: 1.12 });
  });
  text(g, p.cta, 540, 1206, 960, 60, "Montserrat Bold", 40, ink); foot(g, light ? hsl(h, 50, 25) : "rgba(255,255,255,.85)", 1316);
}

/** All the pictures (JPEG) of a post: 5 for "album" and "song", 1 for "vote" and "list". */
export async function renderSongs(p, seed) {
  setup();
  const r = rng(seed), any = (n) => Math.floor(r() * n);
  const o = { look: p.look ?? any(LOOKS.length), open: any(3), vote: any(3), list: any(3), font: FONT[any(FONT.length)], ...(p.opt ?? {}) };
  const cs = []; for (const it of p.items) cs.push(await cover(it.k));
  const out = [], page = async (f) => { const [c, g] = sheet(); f(g); out.push(await c.encode("jpeg", 92)); };
  if (p.type === "vote") await page((g) => vote(g, cs, p, o));
  else if (p.type === "list") await page((g) => list(g, cs, p, o));
  else if (p.type === "album") {
    await page((g) => opening(g, cs, p, o));
    for (let i = 0; i < cs.length; i++) await page((g) => LOOKS[o.look](g, cs[i], p.items[i], i, { ...o, n: cs.length }));
  } else for (let i = 0; i < cs.length; i++) await page((g) => LOOKS[(o.look + i) % LOOKS.length](g, cs[i], p.items[i], i, { ...o, n: cs.length }));
  return out;
}

// ───────── reading the site: songs that are new ─────────
const plainLines = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "\n")
  .replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (_, x) => String.fromCodePoint(+x)).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&rsquo;/g, "’")
  .split("\n").map((l) => l.trim()).filter(Boolean);
export async function siteSongs() {
  const xml = await (await fetch(`${SITE}/sitemap.xml`)).text();
  return [...new Set([...xml.matchAll(/\/songs\/([a-z0-9-]+)\/</g)].map((m) => m[1]))];
}
/** { title, lyrics: [lines] } of a song page; lyrics is empty when the page has none. */
export async function songPage(k) {
  const res = await fetch(`${SITE}/songs/${k}/`);
  if (!res.ok) throw new Error(`song ${k}: HTTP ${res.status}`);
  const html = await res.text(), L = plainLines(html), title = plainLines(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "").join(" ") || k, from = L.indexOf("Show me one"), lyrics = [];
  if (from >= 0) for (const l of L.slice(from + 1)) { if (/^(Show all the lyrics|Did th(ese|is) )/.test(l) || l.startsWith(`What ${title}`)) break; lyrics.push(l); }
  return { title, lyrics };
}
