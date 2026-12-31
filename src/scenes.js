// Everyday-life designs: search bar, lock screen, receipt, battery and newspaper.
// Each has its own text fields (written by Claude), colours that change from card to card,
// and "kimo sounds" written small in its own way (no logo image).
const F = (px, n) => `${px}px "${n}", "Noto Color Emoji"`;
const pick = (r, a) => a[Math.floor(r() * a.length)];

function txt(g, s, x, y, px, font, color, align = "center") { g.font = F(px, font); g.fillStyle = color; g.textAlign = align; g.textBaseline = "middle"; g.fillText(s, x, y); }
function wrap(g, s, maxW) {
  const out = [""];
  for (const w of String(s).split(/\s+/).filter(Boolean)) {
    const t = out[out.length - 1] ? `${out[out.length - 1]} ${w}` : w;
    if (g.measureText(t).width > maxW && out[out.length - 1]) out.push(w); else out[out.length - 1] = t;
  }
  return out;
}
/** One line that shrinks until it fits the width. */
function one(g, s, x, y, maxW, px, font, color, align = "center") {
  for (g.font = F(px, font); px > 14 && g.measureText(s).width > maxW; g.font = F(--px, font));
  txt(g, s, x, y, px, font, color, align);
}
/** A paragraph in at most `max` lines (the size shrinks to fit). Returns the y under it. */
function para(g, s, x, y, maxW, max, px, font, color, align = "center", lh = 1.3) {
  let lines;
  for (; ; px -= 2) { g.font = F(px, font); lines = wrap(g, s, maxW); if (px <= 20 || (lines.length <= max && lines.every((l) => g.measureText(l).width <= maxW))) break; }
  lines.forEach((l, i) => txt(g, l, x, y + i * px * lh, px, font, color, align));
  return y + lines.length * px * lh;
}
const rr = (g, x, y, w, h, r, fill) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); };
const line = (g, x1, y1, x2, y2, c, w = 2, dash = []) => { g.strokeStyle = c; g.lineWidth = w; g.setLineDash(dash); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]); };
const glow = (g, x, y, r, c) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, c); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };
const vertical = (g, H, stops) => { const gr = g.createLinearGradient(0, 0, 0, H); stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c)); return gr; };
const shadow = (g, f) => { g.save(); g.shadowColor = "rgba(0,0,0,.4)"; g.shadowBlur = 45; g.shadowOffsetY = 22; f(); g.restore(); };
const bars = (g, r, x, y, w, h, c) => { g.fillStyle = c; for (let i = x; i < x + w - 8; ) { const b = 2 + Math.floor(r() * 8); g.fillRect(i, y, b, h); i += b + 3 + Math.floor(r() * 5); } };

export const SCENES = {
  search(g, W, H, { data: d }, r) {
    const t = pick(r, [["#ffffff", "#222222", "#2563eb", "#ffffff"], ["#17181c", "#f1f1f1", "#8ab4f8", "#26282e"], ["#fbf6ee", "#2a2118", "#b4541f", "#ffffff"], ["#eef6f3", "#10271f", "#0f7b5f", "#ffffff"]]);
    const [bg, ink, accent, field] = t;
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    txt(g, "🔍", W / 2, 200, 110, "Montserrat", ink);
    shadow(g, () => rr(g, 80, 320, 920, 126, 63, field));
    one(g, d.query, 140, 385, 780, 54, "Montserrat", ink, "left");
    const end = Math.min(140 + g.measureText(d.query).width + 10, 940);
    line(g, end, 355, end, 415, accent, 4);
    d.suggestions.slice(0, 4).forEach((s, i) => { txt(g, "🕘", 130, 530 + i * 100, 42, "Montserrat", ink); one(g, `${d.query} ${s}`, 185, 530 + i * 100, 830, 44, "Montserrat", ink, "left"); });
    line(g, 110, 930, 970, 930, "rgba(128,128,128,.3)", 3);
    txt(g, "Did you mean:", 110, 1000, 42, "Montserrat", accent, "left");
    para(g, `“${d.answer}”`, 110, 1085, 870, 2, 64, "Montserrat Bold", ink, "left");
    txt(g, "About 1 result · curated by kimo sounds", W / 2, 1285, 30, "Montserrat", "rgba(128,128,128,.95)");
  },
  lockscreen(g, W, H, { data: d }, r) {
    g.fillStyle = vertical(g, H, pick(r, [["#130b2e", "#3b1d5e", "#b4576b"], ["#04131f", "#0f4459", "#4f9d8f"], ["#1c0a10", "#6b2137", "#e08a55"], ["#070b1c", "#1f2f6b", "#7b6cc4"]])); g.fillRect(0, 0, W, H);
    for (let i = 0; i < 150; i++) { g.fillStyle = `rgba(255,255,255,${r() * 0.6})`; g.fillRect(r() * W, r() * 760, 3, 3); }
    one(g, d.day, W / 2, 135, 900, 44, "Montserrat", "#f1eaff");
    txt(g, d.time, W / 2, 290, 210, "Bebas Neue", "#fff");
    d.notes.slice(0, 3).forEach((n, i) => {
      const y = 465 + i * 255;
      rr(g, 70, y, 940, 232, 48, "rgba(255,255,255,.18)");
      one(g, n.from, 120, y + 48, 620, 38, "Montserrat Bold", "#fff", "left");
      txt(g, ["now", "2m ago", "5m ago"][i], 960, y + 48, 32, "Montserrat", "#e4e0ea", "right");
      para(g, n.message, 120, y + 118, 850, 2, 47, "Montserrat", "#fff", "left", 1.3);
    });
    txt(g, "🔦", 150, 1270, 50, "Montserrat", "#fff"); txt(g, "📷", 930, 1270, 50, "Montserrat", "#fff"); rr(g, 390, 1300, 300, 10, 5, "#fff");
  },
  receipt(g, W, H, { data: d }, r) {
    const [bg, accent] = pick(r, [["#2f3437", "#b4233c"], ["#7a2e2e", "#8a2f1f"], ["#1f4e5a", "#14657a"], ["#c9a24b", "#8a5a10"], ["#3d2f63", "#5b3aa8"]]);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    shadow(g, () => { g.fillStyle = "#f8f6f0"; g.beginPath(); g.moveTo(190, 70); g.lineTo(890, 70); g.lineTo(890, 1280); for (let x = 890; x > 191; x -= 50) { g.lineTo(x - 25, 1248); g.lineTo(x - 50, 1280); } g.fill(); });
    one(g, `🧾 ${d.title.toUpperCase()}`, W / 2, 165, 660, 46, "Space Mono", "#111");
    txt(g, `order #${String(Math.floor(r() * 9000) + 1000)} · no refunds`, W / 2, 232, 30, "Space Mono", "#666");
    line(g, 235, 285, 845, 285, "#999", 2, [10, 8]);
    d.items.slice(0, 5).forEach((it, i) => { one(g, it.name, 230, 365 + i * 92, 500, 45, "Space Mono", "#222", "left"); txt(g, it.qty, 850, 365 + i * 92, 42, "Space Mono", "#222", "right"); });
    line(g, 235, 820, 845, 820, "#999", 2, [10, 8]);
    txt(g, "TOTAL", 240, 900, 62, "Bebas Neue", "#111", "left");
    one(g, d.total, 840, 900, 420, 68, "Great Vibes", accent, "right");
    bars(g, r, 290, 1000, 500, 90, "#111");
    txt(g, "K I M O · S O U N D S", W / 2, 1145, 30, "Space Mono", "#111");
  },
  battery(g, W, H, { data: d }, r) {
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    const pct = Math.max(1, Math.min(15, d.percent | 0));
    const [low, btn] = pick(r, [["#ff3b30", "#34c759"], ["#ff9f0a", "#64d2ff"], ["#ff375f", "#ffd60a"], ["#bf5af2", "#30d158"]]);
    glow(g, 540, 470, 520, `${low}44`);
    g.strokeStyle = "#fff"; g.lineWidth = 14; g.beginPath(); g.roundRect(270, 320, 500, 250, 55); g.stroke();
    rr(g, 790, 400, 34, 90, 14, "#fff"); rr(g, 300, 350, 30 + pct * 6, 190, 24, low);
    txt(g, `${pct}%`, W / 2 + 60, 450, 115, "Bebas Neue", low);
    const y = para(g, d.title, W / 2, 680, 940, 2, 72, "Montserrat Bold", "#fff");
    para(g, d.body, W / 2, y + 30, 900, 3, 52, "Montserrat", "#d6d6dd", "center", 1.4);
    rr(g, 140, 1040, 800, 116, 58, btn);
    one(g, d.button, W / 2, 1099, 740, 50, "Montserrat Bold", "#000");
    txt(g, "low power mode · kimo sounds", W / 2, 1270, 30, "Space Mono", "#80808c");
  },
  newspaper(g, W, H, { data: d }, r) {
    g.fillStyle = pick(r, ["#e9e6dc", "#eee3cf", "#e3e6e4", "#f1e7e1"]); g.fillRect(0, 0, W, H);
    const red = pick(r, ["#b3261e", "#1f4f8b", "#1d6b4a", "#7a2a6e"]);
    one(g, "The Kimo Sounds Times", W / 2, 130, 960, 84, "Playfair Display", "#141414");
    line(g, 60, 205, 1020, 205, "#141414", 6);
    txt(g, "GOOD NEWS EDITION  ·  PRICE: one deep breath", W / 2, 245, 30, "Space Mono", "#141414");
    line(g, 60, 285, 1020, 285, "#141414", 2);
    txt(g, "BREAKING:", W / 2, 375, 70, "Bebas Neue", red);
    // the headline: as large as fits in the box, in at most 4 lines
    let px = 200, lines;
    for (; px > 60; px -= 4) { g.font = F(px, "Bebas Neue"); lines = wrap(g, d.headline.toUpperCase(), 940); if (lines.length <= 4 && lines.length * px * 0.95 <= 470 && lines.every((l) => g.measureText(l).width <= 940)) break; }
    lines.forEach((l, i) => txt(g, l, W / 2, 680 - ((lines.length - 1) * px * 0.95) / 2 + i * px * 0.95, px, "Bebas Neue", "#141414"));
    line(g, 60, 950, 1020, 950, "#141414", 2); line(g, 570, 980, 570, 1275, "#141414", 2);
    para(g, d.story, 65, 1010, 485, 5, 50, "Cormorant Garamond Italic", "#141414", "left", 1.25);
    txt(g, d.emoji, 795, 1070, 120, "Montserrat", "#000");
    one(g, d.weather, 800, 1190, 420, 40, "Montserrat", "#333");
    one(g, d.sport, 800, 1248, 420, 40, "Montserrat", "#333");
  },
};

const str = { type: "string" };
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (items) => ({ type: "array", items });

/** What Claude must write for each design, and the lines that must never repeat. */
export const FIELDS = {
  search: {
    about: "A phone search bar. query = the start of a late-night search, 3 to 5 words (like \"why do I feel so\" or \"is it normal to\", a different one each time). suggestions = exactly 4 endings of that sentence, each at most 24 characters. answer = the beautiful, surprising \"Did you mean\" reply, at most 45 characters.",
    schema: obj({ query: str, suggestions: list(str), answer: str }),
    key: (d) => `${d.query} ${d.answer}`,
    ok: (d) => d.suggestions?.length >= 4 && d.query.length <= 34 && d.answer.length <= 70,
  },
  lockscreen: {
    about: "A phone lock screen at night. day = like \"Friday, somewhere quiet\". time = like \"02:17\". notes = exactly 3 notifications from surprising senders (for example \"🎧 kimo sounds\" first, then your future self, the sea, your old fear, your bed, the moon...). from = one emoji and the sender. message = 5 to 11 words (at most 65 characters), warm and a little playful.",
    schema: obj({ day: str, time: str, notes: list(obj({ from: str, message: str })) }),
    key: (d) => d.notes.map((n) => n.message).join(" "),
    ok: (d) => d.notes?.length >= 3 && d.time.length <= 5 && d.notes.every((n) => n.message.length <= 75),
  },
  receipt: {
    about: "A shop receipt for something life costs. title = like \"the cost of growing\" (at most 26 characters). items = exactly 5, name at most 17 characters, qty like \"x3\". total = 2 or 3 hopeful words with one emoji, at most 18 characters.",
    schema: obj({ title: str, items: list(obj({ name: str, qty: str })), total: str }),
    key: (d) => `${d.title} ${d.items.map((i) => i.name).join(" ")}`,
    ok: (d) => d.items?.length >= 5 && d.title.length <= 34 && d.total.length <= 26,
  },
  battery: {
    about: "A low battery warning about something inside us. percent = 1 to 12. title = \"Your ... battery 🪫\" (social, hope, patience, courage...). body = 1 or 2 short kind sentences, at most 75 characters. button = one emoji and 2 to 4 words.",
    schema: obj({ percent: { type: "integer" }, title: str, body: str, button: str }),
    key: (d) => `${d.title} ${d.body}`,
    ok: (d) => d.title.length <= 40 && d.body.length <= 100 && d.button.length <= 34,
  },
  newspaper: {
    about: "The front page of a good-news newspaper about the reader. headline = 4 to 8 words, the great news (like \"you survived the day you dreaded\"). story = a witty little article, at most 16 words (at most 90 characters). emoji = two emojis. weather = \"Weather: ...\" and sport = \"Sport: ...\", each at most 26 characters, playful, with feelings instead of real weather or sport.",
    schema: obj({ headline: str, story: str, emoji: str, weather: str, sport: str }),
    key: (d) => `${d.headline} ${d.story}`,
    ok: (d) => d.headline.length <= 60 && d.story.length <= 115,
  },
};
