"use client";

import { useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { SheetBoundary } from "@/components/SheetBoundary";
import { useHydrated } from "@/lib/use-hydrated";

export interface ImageActionsProps {
  /** The file's name, without its extension. */
  name: string;
  /** The sheet to draw, a `ShareFrame`. Loaded on the first click, so a page that is only read pays nothing. */
  frame: () => Promise<ReactNode>;
}

/** Image pixels per CSS pixel: a 600 px sheet comes out 1500 px wide. */
const SCALE = 2.5;
const SAID_MS = 2000;

type Action = "copy" | "save";
type State = "idle" | "busy" | "done" | "failed" | "blocked";

const nextPaint = () => new Promise((resolve) => requestAnimationFrame(resolve));

const BLOCKED = "blocked by your browser";
const WORDS: Record<Action, Record<State, string>> = {
  copy: {
    idle: "copy image",
    busy: "drawing",
    done: "copied",
    failed: "could not copy",
    blocked: BLOCKED,
  },
  save: { idle: "png", busy: "drawing", done: "saved", failed: "could not save", blocked: BLOCKED },
};

/**
 * Copies a figure as an image, or saves it. The sheet is laid out off screen, drawn in this tab and
 * handed to the clipboard or the disk: nothing is sent anywhere.
 */
export function ImageActions({ name, frame }: ImageActionsProps) {
  const [sheet, setSheet] = useState<ReactNode>(null);
  const [at, setAt] = useState<{ action: Action; state: State } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const blocked = useRef(false);
  const hydrated = useHydrated();
  // Some browsers cannot put an image on the clipboard; the file always works.
  const canCopy = hydrated && typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;

  async function draw(): Promise<Blob> {
    const [node, { ImageBlockedError, paintFrame }] = await Promise.all([
      frame(),
      import("@/lib/share-image/paint-frame"),
    ]);
    flushSync(() => setSheet(node));
    try {
      const el = host.current?.firstElementChild;
      if (!(el instanceof HTMLElement)) throw new Error("Nothing to draw.");
      // A weight the page had not used yet starts loading when the sheet is laid out, so it is laid
      // out before the fonts are waited for.
      el.getBoundingClientRect();
      await nextPaint();
      await document.fonts.ready;
      await nextPaint();
      return await paintFrame(el, SCALE).catch((error: unknown) => {
        // The clipboard replaces a failed image's error with its own, so the reason is kept here.
        blocked.current = error instanceof ImageBlockedError;
        throw error;
      });
    } finally {
      setSheet(null);
    }
  }

  async function run(action: Action, work: () => Promise<void>) {
    setAt({ action, state: "busy" });
    blocked.current = false;
    const state = await work().then(
      () => "done" as const,
      () => (blocked.current ? ("blocked" as const) : ("failed" as const)),
    );
    const said = { action, state };
    setAt(said);
    // Only its own word: a second click may be drawing by then.
    setTimeout(() => setAt((now) => (now === said ? null : now)), SAID_MS);
  }

  // The image is handed over as a promise, inside the click: Safari refuses one that arrives later.
  const copy = () =>
    run("copy", () => navigator.clipboard.write([new ClipboardItem({ "image/png": draw() })]));

  const save = () =>
    run("save", async () => {
      const url = URL.createObjectURL(await draw());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${name}.png`;
      anchor.click();
      // Deferred, so it cannot cancel the download.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

  const button = (action: Action, glyph: string, onClick: () => void, look: string) => {
    const state = at?.action === action ? at.state : "idle";
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={at?.state === "busy"}
        className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xs border px-3 transition-colors disabled:cursor-wait ${look}`}
      >
        <span aria-hidden>{state === "done" ? "✓" : glyph}</span>
        {WORDS[action][state]}
      </button>
    );
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {canCopy && button("copy", "⧉", copy, "border-green text-green hover:bg-green hover:text-bg")}
      {button("save", "↓", save, "border-edge text-ink-dim hover:border-green hover:text-green")}
      <span role="status" className="sr-only">
        {at === null || at.state === "busy" ? "" : WORDS[at.action][at.state]}
      </span>
      {sheet !== null &&
        createPortal(
          <div ref={host} aria-hidden inert className="fixed top-0 -left-[9999px]">
            <SheetBoundary>{sheet}</SheetBoundary>
          </div>,
          document.body,
        )}
    </span>
  );
}
