// Draws a card to a JPEG with one of the designs.
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { DESIGNS } from "./designs.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FONTS = [
  ["PlayfairDisplay-Medium.ttf", "Playfair Display"], ["PlayfairDisplay-MediumItalic.ttf", "Playfair Display Italic"],
  ["CormorantGaramond-Medium.ttf", "Cormorant Garamond"], ["CormorantGaramond-MediumItalic.ttf", "Cormorant Garamond Italic"],
  ["Montserrat-Medium.ttf", "Montserrat"], ["Montserrat-Bold.ttf", "Montserrat Bold"],
  ["BebasNeue-Regular.ttf", "Bebas Neue"], ["GreatVibes-Regular.ttf", "Great Vibes"], ["SpaceMono-Regular.ttf", "Space Mono"],
];
let ready = null;
async function setup() {
  for (const [file, name] of FONTS) GlobalFonts.registerFromPath(path.join(ROOT, "fonts", file), name);
  return loadImage(fs.readFileSync(path.join(ROOT, "assets", "kimo-logo.png")));
}

/** A small seeded random generator: the same seed gives the same card. */
export function rng(seed) {
  return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export async function renderCard(design, text, seed, W = 1080, H = 1350) {
  const logo = await (ready ??= setup());
  const c = createCanvas(W, H);
  const g = c.getContext("2d");
  DESIGNS[design](g, W, H, { text }, rng(seed), logo);
  return c.encode("jpeg", 92);
}
