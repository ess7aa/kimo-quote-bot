// Draws every design once into preview/ (to look at them): npm run preview
import fs from "node:fs";
import { DESIGN_NAMES } from "./designs.js";
import { renderCard } from "./render.js";
fs.mkdirSync("preview", { recursive: true });
const text = process.argv[2] || "The sea does not argue with the shore.\nIt simply returns, *patiently*.";
for (const [i, d] of DESIGN_NAMES.entries()) {
  fs.writeFileSync(`preview/${i + 1}-${d}.jpg`, await renderCard({ design: d, text, seed: 1000 + i * 7 }));
}
console.log("ok", DESIGN_NAMES.length);
