// Brand-new designs: Claude draws the whole picture as SVG, then looks at the result once and repairs it.
import { renderCard } from "./render.js";

const str = { type: "string" };
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

const SYSTEM = `You are an award-winning graphic designer and copywriter. You make picture posts for the Facebook page of Kimo Sounds, an independent Moroccan producer of deep house, melodic house and afro house. His world: patience, resilience, rising slowly, late nights, the sea, the road.

Invent ONE new visual concept that people have not seen before, with words that only make sense inside it (the way a boarding pass goes "from doubt to peace"). The words are original, in simple English, warm, with a surprising turn: never a famous quote or lyric, never a cliché, never ask people to vote or tag. At most 30 words in the whole picture.

Draw it as one complete SVG:
- <svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">, with a full background.
- Only basic shapes, paths, groups, gradients, clipPath, opacity, transforms and feGaussianBlur (give blur filters x="-50%" y="-50%" width="200%" height="200%"). No <image>, <style>, <script>, foreignObject, textPath or links.
- Fonts available, with these exact names: "Playfair Display", "Playfair Display Italic", "Cormorant Garamond", "Cormorant Garamond Italic", "Montserrat", "Montserrat Bold", "Bebas Neue" (condensed capitals), "Great Vibes" (script), "Space Mono". Do not use font-weight or font-style.
- SVG does not wrap text: use one <text> per line. Average letter width as a share of the font size: Montserrat 0.6, Montserrat Bold 0.65, Playfair 0.52, Cormorant 0.43, Bebas Neue 0.4, Great Vibes 0.38, Space Mono 0.6; an emoji is 1.2. Check every line: it stays inside x 70 to 1010 and inside its own box, and lines never overlap.
- Most followers are over 40: main words 80 px or more, all other words 42 px or more, strong contrast.
- 1 to 4 emoji inside the text elements, where they add feeling.
- "kimo sounds" appears once, small (30 to 36 px), written as a natural part of the concept (a stamp, a label, a street name...). Never a logo. Never a website address or link anywhere in the picture.
- Rich, polished work: depth, light, texture, a clear focal point, a confident palette.`;

const WORDS = { concept: str, words: str, ar: str, caption: str, svg: str };
const ABOUT = `"concept": 3 to 6 words naming the idea. "words": all the English words of the picture. "ar": their natural Arabic translation. "caption": the Facebook text, one or two short warm lines with 1 or 2 emoji, then 4 hashtags on the last line: #KimoSounds and three about the feeling or subject of the picture, never about a music genre.`;

/** Drawing only: nothing that runs or loads anything. */
export function cleanSvg(svg) {
  const s = String(svg ?? "").trim();
  if (!/^<svg[\s>]/.test(s) || !s.endsWith("</svg>") || s.length > 60_000) return null;
  if (/<(script|image|foreignObject|style|iframe|a|use)\b|<!|\son\w+\s*=|url\(\s*['"]?(?!#)|href\s*=/i.test(s)) return null;
  return s;
}

export async function invent(ask, { idea, words, used, designs }) {
  const task = [
    idea ? `The artist's idea for this post: ${idea}` : "Choose the concept yourself.",
    words ? `Keep exactly this message, in a completely different visual concept: ${words}` : "",
    `Concepts already made (choose something clearly different):\n${designs.join("\n") || "(none)"}`,
    `Words already posted (do not repeat):\n${used}`,
    ABOUT,
  ].filter(Boolean).join("\n\n");
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await ask(SYSTEM, task, obj(WORDS), { effort: "medium", max: 16000 });
    let svg = cleanSvg(out?.svg);
    if (!svg) continue;
    let jpeg;
    try { jpeg = await renderCard({ design: "svg", svg }); } catch { continue; }
    // one look at the real picture: repair cut, overlapping or unreadable words
    const review = await ask(SYSTEM, [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } },
      { type: "text", text: `This is how your SVG was drawn. Look for words that are cut, overlapping, outside their box, too small or hard to read, and for anything unfinished. If it is ready to publish, answer good = true and svg = "". Otherwise good = false and the complete corrected SVG, with the same words.\n\n${svg}` },
    ], obj({ good: { type: "boolean" }, svg: str }), { effort: "medium", max: 16000 }).catch(() => null);
    if (review && !review.good) {
      const fixed = cleanSvg(review.svg);
      if (fixed) try { await renderCard({ design: "svg", svg: fixed }); svg = fixed; } catch { /* keep the first one */ }
    }
    return { svg, concept: out.concept.trim(), text: out.words.trim(), ar: out.ar.trim(), caption: out.caption.trim() };
  }
  throw new Error("Claude did not finish the new design");
}
