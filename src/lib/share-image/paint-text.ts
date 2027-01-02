import type { PaintTarget } from "./paint-frame";

/** Sets the canvas up to write in an element's own face, size and colour. */
export function setType(
  ctx: CanvasRenderingContext2D,
  style: CSSStyleDeclaration,
  size: number,
): void {
  ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  ctx.textBaseline = "alphabetic";
}

interface Run {
  text: string;
  left: number;
  box: DOMRect;
}

/**
 * A text node as the lines the browser broke it into, each with its place. Where letters are spaced
 * out every letter is its own run, since not every browser's canvas can space them.
 */
function runsOf(node: Text, spaced: boolean): Run[] {
  const runs: Run[] = [];
  const range = document.createRange();
  let at = 0;
  for (const char of node.data) {
    range.setStart(node, at);
    at += char.length;
    range.setEnd(node, at);
    const box = range.getBoundingClientRect();
    // White space the browser collapsed takes no room.
    if (box.width === 0) continue;
    const last = runs.at(-1);
    if (last !== undefined && !spaced && Math.abs(last.box.top - box.top) < 1) last.text += char;
    else runs.push({ text: char, left: box.left, box });
  }
  return runs;
}

/** Writes a text node where the page has it, with the fonts the page has already loaded. */
export function paintText(
  node: Text,
  style: CSSStyleDeclaration,
  { ctx, origin }: PaintTarget,
): void {
  if (node.data.trim() === "") return;
  setType(ctx, style, parseFloat(style.fontSize));
  ctx.fillStyle = style.color;
  ctx.textAlign = "left";
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText("x");
  // Without them the lines would be placed nowhere, and the image would lose its words in silence.
  if (ascent === undefined) throw new Error("This browser cannot place text.");
  const spaced = (parseFloat(style.letterSpacing) || 0) !== 0;
  for (const { text, left, box } of runsOf(node, spaced)) {
    const baseline = box.top + (box.height - ascent - descent) / 2 + ascent;
    ctx.fillText(
      style.textTransform === "uppercase" ? text.toUpperCase() : text,
      left - origin.left,
      baseline - origin.top,
    );
  }
}
