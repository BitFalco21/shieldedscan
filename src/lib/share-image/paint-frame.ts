import { loaded, paintSvg } from "./paint-svg";
import { paintText } from "./paint-text";

/** Where the frame sits and how many image pixels one CSS pixel is. */
export interface PaintTarget {
  ctx: CanvasRenderingContext2D;
  /** The frame's own corner, in viewport pixels: everything is placed from it. */
  origin: { left: number; top: number };
  scale: number;
}

/**
 * Draws a laid-out element as a PNG.
 *
 * The browser has already placed every box and every line; this copies them, so the picture is the
 * frame and not a second layout of it. It knows what a share frame uses and nothing more: solid
 * backgrounds, borders, rounded corners, text, `<img>` and inline `<svg>`. A frame that holds
 * anything else it would get wrong is refused; a glow is left out.
 *
 * The canvas is never on the page. It is here because the browser offers no other PNG encoder.
 */
export async function paintFrame(frame: HTMLElement, scale: number): Promise<Blob> {
  const box = frame.getBoundingClientRect();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(box.width * scale);
  canvas.height = Math.round(box.height * scale);
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("This browser cannot draw an image.");
  ctx.scale(scale, scale);
  await paintElement(frame, { ctx, origin: { left: box.left, top: box.top }, scale });
  if (!readsBack(ctx)) throw new ImageBlockedError();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob === null ? reject(new Error("The image could not be encoded.")) : resolve(blob),
      "image/png",
    );
  });
}

/** The browser gives no page the true pixels of what it drew. */
export class ImageBlockedError extends Error {
  constructor() {
    super("This browser blocks images made by a page.");
  }
}

/** Some browsers add a little noise, which no eye sees; the strict ones return only noise. */
const NOISE = 8;

/** No sheet's background is lighter than this, out of 255. */
const DARK = 64;

/**
 * Whether the picture can be read at all. A browser that guards against fingerprinting hands back
 * random pixels (Tor Browser) or plain white instead, and a reader would save those as a chart. The
 * corner is the sheet's plain dark background, so there every pixel has to be dark and the same.
 */
function readsBack(ctx: CanvasRenderingContext2D): boolean {
  const { data } = ctx.getImageData(0, 0, 8, 8);
  return data.every((v, i) => Math.abs(v - data[i % 4]!) <= NOISE && (i % 4 === 3 || v < DARK));
}

/** Styles that would change the picture and are not drawn. */
const UNDRAWN = [
  "background-image",
  "transform",
  "rotate",
  "translate",
  "scale",
  "filter",
  "clip-path",
  "mask-image",
] as const;

/** An image has no such content; Firefox names its alt text as if it had. */
const drawsBeside = (el: Element, pseudo: "::before" | "::after") =>
  !(el instanceof HTMLImageElement) &&
  !["none", "normal"].includes(getComputedStyle(el, pseudo).content);

function refuse(el: Element, style: CSSStyleDeclaration) {
  const clipped = style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth;
  const undrawn =
    // A browser that does not know a property answers with nothing.
    UNDRAWN.some((name) => !["none", ""].includes(style.getPropertyValue(name))) ||
    drawsBeside(el, "::before") ||
    drawsBeside(el, "::after");
  if (undrawn || clipped) {
    throw new Error(`Cannot draw <${el.tagName.toLowerCase()} class="${el.className}">.`);
  }
}

/** Said to a screen reader and drawn for no one (`sr-only`). */
const unseen = (style: CSSStyleDeclaration, box: DOMRect) =>
  style.position === "absolute" && box.width <= 1 && box.height <= 1;

async function paintElement(el: Element, target: PaintTarget): Promise<void> {
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  if (style.display === "none" || style.visibility === "hidden" || unseen(style, box)) return;
  const { ctx } = target;
  ctx.save();
  ctx.globalAlpha *= Number(style.opacity);
  if (el instanceof SVGSVGElement) {
    await paintSvg(el, target);
  } else {
    refuse(el, style);
    paintBox(style, box, target);
    if (el instanceof HTMLImageElement) await paintImage(el, style, box, target);
    for (const child of el.childNodes) {
      if (child instanceof Text) paintText(child, style, target);
      else if (child instanceof Element) await paintElement(child, target);
    }
  }
  ctx.restore();
}

/** A box's corner radius, as far as its size allows one. */
const radiusOf = (style: CSSStyleDeclaration, box: DOMRect) =>
  Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.width / 2, box.height / 2);

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const DASHES: Readonly<Record<string, (width: number) => number[]>> = {
  dashed: (w) => [3 * w, 2 * w],
  dotted: (w) => [w, w],
};

function paintBox(style: CSSStyleDeclaration, box: DOMRect, { ctx, origin }: PaintTarget) {
  const x = box.left - origin.left;
  const y = box.top - origin.top;
  const { width, height } = box;
  const radius = radiusOf(style, box);
  ctx.fillStyle = style.backgroundColor;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();

  const sides = SIDES.map((side) => ({
    side,
    width: style[`border${side}Style`] === "none" ? 0 : parseFloat(style[`border${side}Width`]),
    color: style[`border${side}Color`],
    line: style[`border${side}Style`],
  }));
  const [first] = sides;
  const pen = (s: (typeof sides)[number]) => {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.setLineDash(DASHES[s.line]?.(s.width) ?? []);
  };
  if (
    first!.width > 0 &&
    sides.every((s) => s.width === first!.width && s.color === first!.color)
  ) {
    const half = first!.width / 2;
    pen(first!);
    ctx.beginPath();
    ctx.roundRect(
      x + half,
      y + half,
      width - 2 * half,
      height - 2 * half,
      Math.max(0, radius - half),
    );
    ctx.stroke();
    return;
  }
  for (const s of sides) {
    if (s.width === 0) continue;
    const half = s.width / 2;
    pen(s);
    ctx.beginPath();
    if (s.side === "Top" || s.side === "Bottom") {
      const at = s.side === "Top" ? y + half : y + height - half;
      ctx.moveTo(x, at);
      ctx.lineTo(x + width, at);
    } else {
      const at = s.side === "Left" ? x + half : x + width - half;
      ctx.moveTo(at, y);
      ctx.lineTo(at, y + height);
    }
    ctx.stroke();
  }
}

async function paintImage(
  img: HTMLImageElement,
  style: CSSStyleDeclaration,
  box: DOMRect,
  { ctx, origin }: PaintTarget,
) {
  await loaded(img);
  const x = box.left - origin.left;
  const y = box.top - origin.top;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, box.width, box.height, radiusOf(style, box));
  ctx.clip();
  ctx.drawImage(img, x, y, box.width, box.height);
  ctx.restore();
}
