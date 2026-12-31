// Kimo Sounds quote cards: 8 designs, each with random details so no two cards look the same.
  const FONTS = {
    serif: (px, it) => (it ? `italic 500 ${px}px "Playfair Display Italic", "Playfair Display", serif` : `500 ${px}px "Playfair Display", Georgia, serif`),
    garamond: (px, it) => (it ? `italic 500 ${px}px "Cormorant Garamond Italic", "Cormorant Garamond", serif` : `500 ${px}px "Cormorant Garamond", Georgia, serif`),
    sans: (px) => `500 ${px}px Montserrat, sans-serif`,
    sansBold: (px) => `700 ${px}px "Montserrat Bold", Montserrat, sans-serif`,
    bebas: (px) => `400 ${px}px "Bebas Neue", Impact, sans-serif`,
    script: (px) => `400 ${px}px "Great Vibes", cursive`,
    mono: (px) => `500 ${px}px "Space Mono", monospace`,
  };

  const pick = (r, a) => a[Math.floor(r() * a.length)];
  const lerp = (a, b, t) => a + (b - a) * t;

  function tokens(text) {
    const out = [];
    text.split(/\n/).forEach((para, pi) => {
      if (pi) out.push({ br: true });
      para.split(/(\*[^*]+\*)/).forEach((part) => {
        const gold = /^\*.*\*$/.test(part);
        part.replace(/\*/g, "").split(/\s+/).filter(Boolean).forEach((w) => {
          const prev = out[out.length - 1];
          if (/^[.,!?;:…»"”’)]+$/.test(w) && prev && !prev.br) prev.tail = (prev.tail || "") + w;
          else out.push({ w, gold });
        });
      });
    });
    return out;
  }

  // lines of words that fit maxW; font(size, gold) gives the font for a word
  function layout(g, text, maxW, size, font, upper = false) {
    const lines = [[]];
    let width = 0;
    const space = () => { g.font = font(size, false); return g.measureText(" ").width; };
    for (const t of tokens(text)) {
      if (t.br) { lines.push([]); width = 0; continue; }
      const w = upper && !t.gold ? t.w.toUpperCase() : t.w;
      g.font = font(size, t.gold);
      let ww = g.measureText(w).width;
      if (t.tail) { g.font = font(size, false); ww += g.measureText(t.tail).width; }
      const add = (lines[lines.length - 1].length ? space() : 0) + ww;
      if (width + add > maxW && lines[lines.length - 1].length) { lines.push([]); width = 0; }
      const cur = lines[lines.length - 1];
      width += (cur.length ? space() : 0) + ww;
      cur.push({ w, gold: t.gold, ww, tail: t.tail });
    }
    return lines.filter((l) => l.length).map((l) => ({ words: l, width: l.reduce((s, x) => s + x.ww, 0) + (l.length - 1) * space() }));
  }

  // fit: largest size so the text block fits maxW × maxH
  function fit(g, text, maxW, maxH, font, start, lh = 1.22, upper = false) {
    let size = start, lines;
    for (; size > 20; size -= 2) {
      lines = layout(g, text, maxW, size, font, upper);
      if (lines.length * size * lh <= maxH) break;
    }
    return { size, lines, lh: size * lh };
  }

  function drawText(g, block, x, y, align, font, color, gold, opts = {}) {
    const { size, lines, lh } = block;
    g.textBaseline = "middle";
    lines.forEach((ln, i) => {
      let cx = align === "center" ? x - ln.width / 2 : align === "right" ? x - ln.width : x;
      const cy = y + i * lh;
      g.font = font(size, false);
      const sp = g.measureText(" ").width;
      for (const wd of ln.words) {
        g.font = font(size, wd.gold);
        g.fillStyle = wd.gold ? gold : color;
        if (opts.glow && wd.gold) { g.shadowColor = gold; g.shadowBlur = size * 0.5; }
        else if (opts.shadow) { g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = size * 0.35; }
        g.textAlign = "left";
        g.fillText(wd.w, cx, cy + (wd.gold && opts.goldDy ? size * opts.goldDy : 0));
        g.shadowBlur = 0; g.shadowColor = "transparent";
        if (wd.tail) { const gw = g.measureText(wd.w).width; g.font = font(size, false); g.fillStyle = color; g.fillText(wd.tail, cx + gw, cy); }
        cx += wd.ww + sp;
      }
    });
    return y + lines.length * lh;
  }

  function grain(g, W, H, r, amt = 0.05) {
    const img = g.getImageData(0, 0, W, H), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 255 * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(img, 0, 0);
  }

  // "kimo sounds" written small, a different way on each design (no logo image)
  function sign(g, text, x, y, font, color) {
    g.save(); g.font = font; g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, x, y); g.restore();
  }

  function vignette(g, W, H, a = 0.55) {
    const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, `rgba(0,0,0,${a})`);
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }

  const D = {};

  // 1 ── Vinyl: a record turning off the edge, the quote beside it
  D.vinyl = (g, W, H, q, r, logo) => {
    const bgs = [["#0b0f1a", "#151b2e"], ["#120a0a", "#2a1414"], ["#0a1210", "#13261f"], ["#0d0b14", "#211a33"]];
    const [a, b] = pick(r, bgs);
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, a); bg.addColorStop(1, b);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const gold = pick(r, ["#e3b04b", "#f2c879", "#e8a87c", "#d4af7a"]);
    const right = r() > 0.5;
    const R = W * lerp(0.48, 0.58, r());
    const cx = right ? W + R * 0.25 : -R * 0.25, cy = H * lerp(0.62, 0.75, r());
    g.save(); g.translate(cx, cy); g.rotate(r() * 6);
    g.fillStyle = "#050505"; g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill();
    for (let k = R * 0.36; k < R * 0.98; k += 5 + r() * 3) {
      g.strokeStyle = `rgba(255,255,255,${0.025 + r() * 0.04})`; g.lineWidth = 1.2; g.beginPath(); g.arc(0, 0, k, 0, Math.PI * 2); g.stroke();
    }
    const sh = g.createLinearGradient(-R, -R, R, R);
    sh.addColorStop(0.35, "rgba(255,255,255,0)"); sh.addColorStop(0.5, "rgba(255,255,255,0.09)"); sh.addColorStop(0.65, "rgba(255,255,255,0)");
    g.fillStyle = sh; g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill();
    g.fillStyle = gold; g.beginPath(); g.arc(0, 0, R * 0.33, 0, Math.PI * 2); g.fill();
    g.fillStyle = "rgba(0,0,0,.25)"; g.font = FONTS.sansBold(R * 0.05); g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("KIMO SOUNDS", 0, -R * 0.12); g.font = FONTS.sans(R * 0.035); g.fillText("SIDE A · 33⅓", 0, R * 0.12);
    g.fillStyle = "#050505"; g.beginPath(); g.arc(0, 0, R * 0.025, 0, Math.PI * 2); g.fill();
    g.restore();
    const font = (px, gd) => (gd ? FONTS.script(px * 1.35) : FONTS.serif(px));
    const x = right ? W * 0.09 : W * 0.91;
    const block = fit(g, q.text, W * 0.8, H * 0.42, font, 96);
    g.fillStyle = gold; g.font = FONTS.serif(180); g.textAlign = right ? "left" : "right"; g.textBaseline = "alphabetic";
    g.globalAlpha = 0.35; g.fillText("“", x - (right ? 10 : -10), H * 0.2); g.globalAlpha = 1;
    drawText(g, block, x, H * 0.2, right ? "left" : "right", font, "#f4efe6", gold, { goldDy: 0.05 });
    sign(g, "♪ side K — kimo sounds", right ? W * 0.24 : W * 0.76, H * 0.93, FONTS.mono(30), "rgba(244,239,230,.7)");
    grain(g, W, H, r, 0.04);
  };

  // 2 ── Zellige arch: Moroccan arch in gold over a deep tile pattern
  D.arch = (g, W, H, q, r, logo) => {
    const pal = pick(r, [["#0e3b3a", "#062221"], ["#3a0e1d", "#1d0610"], ["#10284a", "#081428"], ["#2b2440", "#141022"]]);
    const bg = g.createRadialGradient(W / 2, H * 0.45, 50, W / 2, H / 2, H * 0.8); bg.addColorStop(0, pal[0]); bg.addColorStop(1, pal[1]);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const gold = pick(r, ["#d9b26a", "#e7c27d", "#c99a4b"]);
    // 8-point star tiles
    const s = lerp(110, 150, r());
    g.strokeStyle = "rgba(255,255,255,0.06)"; g.lineWidth = 2;
    for (let y = -s; y < H + s; y += s) for (let x = -s; x < W + s; x += s) {
      g.save(); g.translate(x + ((y / s) % 2 ? s / 2 : 0), y);
      for (let k = 0; k < 2; k++) { g.rotate(Math.PI / 4 * k); g.strokeRect(-s * 0.28, -s * 0.28, s * 0.56, s * 0.56); }
      g.restore();
    }
    // arch
    const aw = W * 0.72, ax = (W - aw) / 2, top = H * 0.14, bottom = H * 0.86;
    const path = (inset) => {
      const x0 = ax + inset, x1 = ax + aw - inset, mid = W / 2, rr = (x1 - x0) / 2;
      g.beginPath(); g.moveTo(x0, bottom - inset);
      g.lineTo(x0, top + rr + inset);
      g.quadraticCurveTo(x0, top + inset, mid, top + inset - rr * 0.15);
      g.quadraticCurveTo(x1, top + inset, x1, top + rr + inset);
      g.lineTo(x1, bottom - inset); g.closePath();
    };
    path(0); g.fillStyle = "rgba(0,0,0,0.38)"; g.fill();
    g.strokeStyle = gold; g.lineWidth = 4; path(0); g.stroke();
    g.lineWidth = 1.5; g.globalAlpha = 0.6; path(18); g.stroke(); g.globalAlpha = 1;
    // small star at the key of the arch
    g.save(); g.translate(W / 2, top + 70); g.fillStyle = gold;
    for (let k = 0; k < 2; k++) { g.rotate(Math.PI / 4); g.fillRect(-14, -14, 28, 28); } g.restore();
    const font = (px, gd) => (gd ? FONTS.garamond(px * 1.08, true) : FONTS.garamond(px));
    const block = fit(g, q.text, aw * 0.78, H * 0.42, font, 82);
    const y0 = H * 0.53 - (block.lines.length - 1) * block.lh / 2;
    drawText(g, block, W / 2, y0, "center", font, "#f6efe1", gold);
    g.strokeStyle = gold; g.lineWidth = 2; g.beginPath(); g.moveTo(W / 2 - 60, H * 0.78); g.lineTo(W / 2 + 60, H * 0.78); g.stroke();
    sign(g, "✦  kimo sounds  ✦", W / 2, H * 0.93, FONTS.garamond(46, true), gold);
    vignette(g, W, H, 0.45); grain(g, W, H, r, 0.035);
  };

  // 3 ── Desert dusk: layered dunes under a low sun
  D.dunes = (g, W, H, q, r, logo) => {
    const skies = [["#1b1033", "#6b2d5c", "#f08a5d"], ["#0f1c3f", "#4a3f78", "#f4a261"], ["#2a0f22", "#8c3b4a", "#f6bd60"], ["#0c2233", "#33658a", "#f6ae2d"]];
    const [s1, s2, s3] = pick(r, skies);
    const sky = g.createLinearGradient(0, 0, 0, H * 0.75); sky.addColorStop(0, s1); sky.addColorStop(0.6, s2); sky.addColorStop(1, s3);
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(255,255,255,${r() * 0.6})`; g.fillRect(r() * W, r() * H * 0.35, 2, 2); }
    const sunX = W * lerp(0.3, 0.7, r()), sunY = H * 0.66, sr = W * lerp(0.13, 0.18, r());
    const glow = g.createRadialGradient(sunX, sunY, sr * 0.6, sunX, sunY, sr * 3.2); glow.addColorStop(0, "rgba(255,210,140,.55)"); glow.addColorStop(1, "rgba(255,210,140,0)");
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    g.fillStyle = "#ffd59a"; g.beginPath(); g.arc(sunX, sunY, sr, 0, Math.PI * 2); g.fill();
    const layers = 4;
    for (let i = 0; i < layers; i++) {
      const base = H * (0.68 + i * 0.075), amp = H * (0.04 + r() * 0.03), ph = r() * 6;
      g.fillStyle = `rgba(${20 + i * 6},${10 + i * 4},${25 + i * 3},${0.55 + i * 0.15})`;
      g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 10) g.lineTo(x, base - Math.sin(x / W * Math.PI * (1.2 + i * 0.4) + ph) * amp);
      g.lineTo(W, H); g.closePath(); g.fill();
    }
    const font = (px, gd) => (gd ? FONTS.script(px * 1.4) : FONTS.sans(px));
    const block = fit(g, q.text, W * 0.84, H * 0.36, font, 92);
    drawText(g, block, W / 2, H * 0.17, "center", font, "#fff7ec", "#ffd59a", { shadow: true, goldDy: 0.06 });
    sign(g, "k i m o    s o u n d s", W / 2, H * 0.94, FONTS.sans(30), "rgba(255,247,236,.75)");
    grain(g, W, H, r, 0.03);
  };

  // 4 ── Frequency: bold condensed type over an equalizer horizon
  D.eq = (g, W, H, q, r, logo) => {
    g.fillStyle = "#07070a"; g.fillRect(0, 0, W, H);
    const pal = pick(r, [["#ff4d6d", "#ffb703"], ["#2dd4bf", "#a78bfa"], ["#f97316", "#fde047"], ["#60a5fa", "#f472b6"]]);
    const n = 64, bw = W / n, base = H * lerp(0.7, 0.78, r());
    const grad = g.createLinearGradient(0, base - H * 0.3, 0, base); grad.addColorStop(0, pal[1]); grad.addColorStop(1, pal[0]);
    for (let i = 0; i < n; i++) {
      const t = i / n, env = Math.sin(t * Math.PI) ** 1.5, h = H * 0.3 * env * (0.25 + r() * 0.75);
      g.fillStyle = grad; g.fillRect(i * bw + 2, base - h, bw - 4, h);
      g.globalAlpha = 0.18; g.fillRect(i * bw + 2, base + 6, bw - 4, h * 0.45); g.globalAlpha = 1;
    }
    const fade = g.createLinearGradient(0, base, 0, H); fade.addColorStop(0, "rgba(7,7,10,.2)"); fade.addColorStop(0.5, "rgba(7,7,10,1)");
    g.fillStyle = fade; g.fillRect(0, base + 4, W, H - base);
    const font = (px, gd) => FONTS.bebas(px * (gd ? 1.08 : 1));
    const block = fit(g, q.text, W * 0.86, base - H * 0.46, font, 150, 1.02, true);
    drawText(g, block, W * 0.07, H * 0.1 + block.size / 2, "left", font, "#f5f5f5", pal[0], { glow: true });
    g.fillStyle = "rgba(255,255,255,.55)"; g.font = FONTS.mono(30); g.textAlign = "left"; g.textBaseline = "alphabetic";
    g.fillText(`${(118 + Math.floor(r() * 10))} BPM · DEEP HOUSE`, W * 0.07, H * 0.9);
    sign(g, "▮▯▮▮ kimo.sounds", W * 0.79, H * 0.9, FONTS.mono(30), pal[1]);
  };

  // 5 ── Night drive: neon road to the horizon
  D.drive = (g, W, H, q, r, logo) => {
    const pal = pick(r, [["#ff3d81", "#3dd6ff"], ["#ff8a3d", "#b13dff"], ["#3dffb4", "#3d7bff"]]);
    const sky = g.createLinearGradient(0, 0, 0, H * 0.55); sky.addColorStop(0, "#050414"); sky.addColorStop(1, "#1d0b33");
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    const hz = H * 0.55, vx = W * lerp(0.4, 0.6, r());
    const sun = g.createLinearGradient(0, hz - 260, 0, hz); sun.addColorStop(0, pal[0]); sun.addColorStop(1, pal[1]);
    g.save(); g.beginPath(); g.arc(vx, hz, 220, Math.PI, 0); g.clip(); g.fillStyle = sun; g.fillRect(vx - 220, hz - 220, 440, 220);
    g.fillStyle = "#1d0b33"; for (let k = 0; k < 6; k++) g.fillRect(vx - 230, hz - 30 - k * 30, 460, 4 + k);
    g.restore();
    g.fillStyle = "#07031a"; g.fillRect(0, hz, W, H - hz);
    g.strokeStyle = pal[0]; g.lineWidth = 2; g.shadowColor = pal[0]; g.shadowBlur = 12;
    for (let i = -12; i <= 12; i++) { g.beginPath(); g.moveTo(vx, hz); g.lineTo(vx + i * W * 0.22, H); g.stroke(); }
    for (let k = 1; k < 14; k++) { const y = hz + (H - hz) * (k / 14) ** 2.2; g.globalAlpha = 0.25 + k / 20; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    g.globalAlpha = 1; g.shadowBlur = 0;
    const font = (px, gd) => (gd ? FONTS.script(px * 1.45) : FONTS.sansBold(px));
    const block = fit(g, q.text, W * 0.86, hz - H * 0.22, font, 92);
    drawText(g, block, W / 2, H * 0.1, "center", font, "#ffffff", pal[1], { glow: true, goldDy: 0.05 });
    sign(g, "kimo sounds", W / 2, H * 0.93, FONTS.script(62), pal[1]);
  };

  // 6 ── Editorial: cream paper, magazine layout
  D.editorial = (g, W, H, q, r, logo) => {
    const paper = pick(r, ["#f3ece0", "#efe7dc", "#ece6da", "#f1e9e4"]);
    g.fillStyle = paper; g.fillRect(0, 0, W, H);
    const ink = "#1a1714", accent = pick(r, ["#b3802f", "#9c3b2f", "#2f5d62", "#6b4c9a"]);
    g.fillStyle = ink; g.font = FONTS.mono(30); g.textAlign = "left"; g.textBaseline = "alphabetic";
    g.fillText(`N° ${100 + Math.floor(r() * 900)}`, W * 0.08, H * 0.08);
    g.textAlign = "right"; g.fillText("KIMO SOUNDS — NOTES", W * 0.92, H * 0.08);
    g.fillRect(W * 0.08, H * 0.1, W * 0.84, 2);
    g.fillStyle = accent; g.font = FONTS.serif(420, true); g.textAlign = "left"; g.globalAlpha = 0.9;
    g.fillText("“", W * 0.04, H * 0.42); g.globalAlpha = 1;
    const font = (px, gd) => FONTS.serif(px, gd);
    const block = fit(g, q.text, W * 0.82, H * 0.5, font, 112, 1.16);
    drawText(g, block, W * 0.1, H * 0.34, "left", font, ink, accent);
    const end = H * 0.34 + block.lines.length * block.lh;
    g.fillStyle = accent; g.fillRect(W * 0.1, end + 20, 90, 4);
    g.fillStyle = ink; g.font = FONTS.sans(36); g.textAlign = "left"; g.fillText("— Kimo Sounds", W * 0.1, end + 80);
    g.fillRect(W * 0.08, H * 0.9, W * 0.84, 2);
    
    grain(g, W, H, r, 0.06);
  };

  // 7 ── Waves: the sea and a sound wave are the same line
  D.waves = (g, W, H, q, r, logo) => {
    const pal = pick(r, [["#031a2b", "#0b4f6c", "#8fd3fe"], ["#120b26", "#3c2a6b", "#c4b5fd"], ["#04201b", "#0f5e52", "#7ee8d0"]]);
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, pal[0]); bg.addColorStop(1, pal[1]);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    for (let k = 0; k < 7; k++) {
      const y0 = H * (0.62 + k * 0.05), amp = 30 + k * 10, f = 2 + r() * 2, ph = r() * 6;
      g.strokeStyle = pal[2]; g.globalAlpha = 0.12 + k * 0.08; g.lineWidth = 2 + k * 0.6;
      g.beginPath();
      for (let x = 0; x <= W; x += 6) g.lineTo(x, y0 + Math.sin(x / W * Math.PI * f + ph) * amp * Math.sin(x / W * Math.PI));
      g.stroke();
    }
    g.globalAlpha = 1;
    const mx = W * lerp(0.2, 0.8, r()), my = H * 0.12;
    const mg = g.createRadialGradient(mx, my, 10, mx, my, 160); mg.addColorStop(0, "rgba(255,255,255,.9)"); mg.addColorStop(0.25, "rgba(255,255,255,.35)"); mg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = mg; g.beginPath(); g.arc(mx, my, 160, 0, Math.PI * 2); g.fill();
    const font = (px, gd) => (gd ? FONTS.garamond(px * 1.15, true) : FONTS.garamond(px));
    const block = fit(g, q.text, W * 0.82, H * 0.36, font, 100);
    drawText(g, block, W / 2, H * 0.3, "center", font, "#f2f8ff", pal[2], { glow: true });
    sign(g, "~  kimo sounds  ~", W / 2, H * 0.94, FONTS.garamond(46, true), pal[2]);
    grain(g, W, H, r, 0.03);
  };

  // 8 ── Moon: a big glowing moon phase and a column of text
  D.moon = (g, W, H, q, r, logo) => {
    const sky = pick(r, ["#06060b", "#070912", "#0b0710"]); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) { const s = r() * 2.2; g.fillStyle = `rgba(255,255,255,${r() * 0.8})`; g.beginPath(); g.arc(r() * W, r() * H, s, 0, Math.PI * 2); g.fill(); }
    const R = W * 0.3, cx = W * lerp(0.55, 0.75, r()), cy = H * 0.3;
    const halo = g.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 2.4); halo.addColorStop(0, "rgba(255,236,200,.25)"); halo.addColorStop(1, "rgba(255,236,200,0)");
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    const mg = g.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R); mg.addColorStop(0, "#fff7e6"); mg.addColorStop(1, "#d8c7a4");
    g.fillStyle = mg; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 12; i++) { g.fillStyle = "rgba(120,100,70,.12)"; g.beginPath(); g.arc(cx + (r() - 0.5) * R * 1.4, cy + (r() - 0.5) * R * 1.4, R * (0.04 + r() * 0.1), 0, Math.PI * 2); g.fill(); }
    const ph = lerp(0.25, 0.75, r());
    g.save(); g.beginPath(); g.arc(cx, cy, R + 2, 0, Math.PI * 2); g.clip();
    g.filter = "blur(6px)"; g.fillStyle = sky; g.beginPath(); g.arc(cx - R * ph * 1.3, cy - R * 0.08, R * 1.02, 0, Math.PI * 2); g.fill(); g.restore();
    const gold = "#f3d9a4";
    const font = (px, gd) => (gd ? FONTS.script(px * 1.4) : FONTS.serif(px));
    const block = fit(g, q.text, W * 0.84, H * 0.3, font, 92);
    drawText(g, block, W * 0.09, H * 0.6, "left", font, "#efeae0", gold, { goldDy: 0.05 });
    sign(g, "☾ kimo sounds", W * 0.18, H * 0.93, FONTS.mono(30), "rgba(243,217,164,.8)");
  };

export const DESIGNS = D;
export const DESIGN_NAMES = Object.keys(D);
