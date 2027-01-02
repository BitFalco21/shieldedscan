import type { PaintTarget } from "./paint-frame";
import { setType } from "./paint-text";

const SVG_NS = "http://www.w3.org/2000/svg";

/** What a class or a parent may have set on a shape, written onto it: an image has no stylesheet. */
const PAINT = [
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "stroke-width",
  "display",
  "visibility",
] as const;

/** Lengths a browser writes in px, scaled: "3px, 3px" by 2.5 is "7.5px, 7.5px". */
const scaled = (value: string, by: number) =>
  value.replace(/[\d.]+/g, (n) => String(Number(n) * by));

function writeStyles(from: Element, to: Element, scale: number) {
  const style = getComputedStyle(from);
  // A stroke that ignores the drawing's scale would ignore the image's too, and come out hair-thin.
  const fixed = style.getPropertyValue("vector-effect") === "non-scaling-stroke" ? scale : 1;
  const written = PAINT.map((name) => {
    const value = style.getPropertyValue(name);
    // A pattern is named by id, which a computed value may spell as the page's own address.
    if (value.startsWith("url(")) return "";
    const sized = name === "stroke-width" || name === "stroke-dasharray";
    return `${name}:${sized ? scaled(value, fixed) : value}`;
  }).filter((rule) => rule !== "");
  to.removeAttribute("class");
  to.setAttribute("style", written.join(";"));
  [...from.children].forEach((child, i) => writeStyles(child, to.children[i]!, scale));
}

/** Resolves once an image can be drawn. `decode()` refuses some SVG images outside Chrome. */
export function loaded(image: HTMLImageElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = () =>
      image.naturalWidth > 0 ? resolve() : reject(new Error("An image could not be loaded."));
    if (image.complete) return settle();
    image.onload = settle;
    image.onerror = settle;
  });
}

/**
 * Draws an inline `<svg>`: its shapes as an image at the final size, then its words with the page's
 * own fonts, which an image cannot use. So its words must have nothing drawn over them.
 */
export async function paintSvg(svg: SVGSVGElement, target: PaintTarget): Promise<void> {
  const { ctx, origin, scale } = target;
  const box = svg.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return;

  const shapes = svg.cloneNode(true) as SVGSVGElement;
  writeStyles(svg, shapes, scale);
  // The element's own opacity is already on the canvas.
  shapes.style.opacity = "1";
  shapes.querySelectorAll("text, title").forEach((el) => el.remove());

  // Whole image pixels, with the remainder inside the drawing: a picture placed between pixels blurs.
  const left = (box.left - origin.left) * scale;
  const top = (box.top - origin.top) * scale;
  const x = Math.floor(left);
  const y = Math.floor(top);
  const width = Math.ceil(left + box.width * scale) - x;
  const height = Math.ceil(top + box.height * scale) - y;
  const sheet = document.createElementNS(SVG_NS, "svg");
  sheet.setAttribute("width", String(width));
  sheet.setAttribute("height", String(height));
  // Without one it is drawn in CSS pixels, which the larger picture would leave small.
  if (!shapes.hasAttribute("viewBox")) {
    shapes.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
  }
  shapes.setAttribute("x", String(left - x));
  shapes.setAttribute("y", String(top - y));
  shapes.setAttribute("width", String(box.width * scale));
  shapes.setAttribute("height", String(box.height * scale));
  sheet.append(shapes);

  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(sheet))}`;
  await loaded(image);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(image, x, y, width, height);
  ctx.restore();

  for (const text of svg.querySelectorAll("text")) paintLabel(text, target);
}

const ANCHORS: Readonly<Record<string, CanvasTextAlign>> = { middle: "center", end: "right" };

/** From a capital's middle to its baseline, in ems: what `dominant-baseline: middle` asks for. */
const MIDDLE_EM = 0.275;

function paintLabel(text: SVGTextElement, { ctx, origin }: PaintTarget) {
  const style = getComputedStyle(text);
  const place = text.getScreenCTM();
  if (place === null) return;
  // Letters are written at one size; in a stretched drawing they would sit beside their place.
  if (Math.abs(place.a - place.d) > 0.02 * place.a) throw new Error("Cannot draw stretched text.");
  const size = parseFloat(style.fontSize) * place.a;
  const at = new DOMPoint(
    Number(text.getAttribute("x") ?? 0),
    Number(text.getAttribute("y") ?? 0),
  ).matrixTransform(place);
  const middle = style.getPropertyValue("dominant-baseline") === "middle" ? size * MIDDLE_EM : 0;
  setType(ctx, style, size);
  ctx.fillStyle = style.fill;
  ctx.textAlign = ANCHORS[style.textAnchor] ?? "left";
  // Spacing only widens a note's look; a browser without it writes the same words tighter.
  ctx.letterSpacing = `${(parseFloat(style.letterSpacing) || 0) * place.a}px`;
  ctx.fillText(text.textContent, at.x - origin.left, at.y - origin.top + middle);
  ctx.letterSpacing = "0px";
}
