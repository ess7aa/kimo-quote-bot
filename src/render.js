// Draws a card to a JPEG with one of the designs.
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { DESIGNS } from "./designs.js";
import { SCENES } from "./scenes.js";

const EMOJI = "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf";
const ALL = { ...DESIGNS, ...SCENES };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FONTS = [
  ["PlayfairDisplay-Medium.ttf", "Playfair Display"], ["PlayfairDisplay-MediumItalic.ttf", "Playfair Display Italic"],
  ["CormorantGaramond-Medium.ttf", "Cormorant Garamond"], ["CormorantGaramond-MediumItalic.ttf", "Cormorant Garamond Italic"],
  ["Montserrat-Medium.ttf", "Montserrat"], ["Montserrat-Bold.ttf", "Montserrat Bold"],
  ["BebasNeue-Regular.ttf", "Bebas Neue"], ["GreatVibes-Regular.ttf", "Great Vibes"], ["SpaceMono-Regular.ttf", "Space Mono"],
  // lettering of the ready designs (library/)
  ["AbrilFatface-Regular.ttf", "Abril Fatface"], ["AlfaSlabOne-Regular.ttf", "Alfa Slab One"], ["Anton-Regular.ttf", "Anton"], ["Bungee-Regular.ttf", "Bungee"], ["DMSerifDisplay-Regular.ttf", "DM Serif Display"], ["GochiHand-Regular.ttf", "Gochi Hand"], ["Pacifico-Regular.ttf", "Pacifico"], ["PatrickHand-Regular.ttf", "Patrick Hand"], ["PermanentMarker-Regular.ttf", "Permanent Marker"], ["PressStart2P-Regular.ttf", "Press Start 2P"], ["Righteous-Regular.ttf", "Righteous"], ["ShareTechMono-Regular.ttf", "Share Tech Mono"], ["Shrikhand-Regular.ttf", "Shrikhand"], ["SpecialElite-Regular.ttf", "Special Elite"], ["VT323-Regular.ttf", "VT323"],
];
let ready = false;
export function setup() {
  if (ready) return;
  for (const [file, name] of FONTS) GlobalFonts.registerFromPath(path.join(ROOT, "fonts", file), name);
  if (fs.existsSync(EMOJI)) GlobalFonts.registerFromPath(EMOJI, "Noto Color Emoji");
  ready = true;
}

/** A small seeded random generator: the same seed gives the same card. */
export function rng(seed) {
  return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

/** `card` = { design, seed, text } for a quote design, or { design, seed, data } for an everyday one. */
export async function renderCard(card, W = 1080, H = 1350) {
  setup();
  const c = createCanvas(W, H);
  const g = c.getContext("2d");
  if (card.svg) g.drawImage(await loadImage(Buffer.from(card.svg)), 0, 0, W, H);
  else ALL[card.design](g, W, H, card, rng(card.seed));
  return c.encode("jpeg", 92);
}
