"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useIsPhone } from "@/lib/use-is-phone";

export interface PickerOption<T extends string> {
  value: T;
  name: string;
  /** What choosing it means, in a few words. */
  line: string;
  mark?: ReactNode;
}

export interface PickerMenuProps<T extends string> {
  /** What is being picked: the sheet's title, and spoken before the choice the button shows. */
  title: string;
  /** The current choice, as the button shows it. */
  trigger: ReactNode;
  options: readonly PickerOption<T>[];
  value: T;
  onPick: (value: T) => void;
}

/**
 * A button in the ask box that opens a list to pick one from: a menu above the box, or a bottom
 * sheet on a phone.
 *
 * A `<dialog>` in both forms. Opened as a modal on a phone, it is drawn in the browser's top layer,
 * which is what lets the sheet leave the ask box: the box is a size container inside panels that
 * clip and scroll. Beside a wide page it opens in place, and the page stays usable.
 */
export function PickerMenu<T extends string>({
  title,
  trigger,
  options,
  value,
  onPick,
}: PickerMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  const root = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!open || el === null) return;
    if (phone) el.showModal();
    else el.show();
    el.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    // Closing hands focus back to the button by itself.
    return () => el.close();
  }, [open, phone]);

  useEffect(() => {
    if (!open || phone) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, phone]);

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      // Handled here, so the panel this may sit in does not close as well.
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "Tab" && !phone) {
      setOpen(false);
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    );
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at <= 0 ? items.length : at) - 1,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div ref={root} className="@md:relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded border border-edge-faint px-2 text-xs whitespace-nowrap text-ink hover:border-edge-strong hover:text-ink-bright focus-visible:border-green focus-visible:text-ink-bright max-sm:min-h-11"
      >
        <span className="sr-only">{title}: </span>
        {trigger}
        <svg
          aria-hidden
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="shrink-0"
        >
          <path d="M2 3.5 5 6.5 8 3.5" />
        </svg>
      </button>

      <dialog
        ref={dialog}
        aria-label={title}
        onKeyDown={onKeyDown}
        // The browser closes it too, on a phone's back gesture.
        onClose={() => setOpen(false)}
        // The dialog's own box is only its backdrop: the content below fills it.
        onClick={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
        className="z-30 m-0 max-w-none overflow-y-auto border-edge-strong bg-(--bg-solid) p-0 text-ink shadow-2xl backdrop:bg-(--scrim) max-sm:fixed max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[80dvh] max-sm:w-full max-sm:rounded-t-xl max-sm:border-t sm:absolute sm:inset-x-0 sm:top-auto sm:bottom-[calc(100%+8px)] sm:max-h-[min(24rem,60dvh)] sm:w-auto sm:rounded-md sm:border sm:@md:right-auto sm:@md:w-[22rem] sm:@2xl:right-0 sm:@2xl:left-auto"
      >
        <div className="max-sm:pb-5">
          <div className="flex items-center justify-between pt-2 pr-1.5 pl-4 sm:px-3">
            <span className="text-sm font-bold text-ink-bright sm:hidden">{title}</span>
            <span className="microlabel hidden sm:inline">{title.toUpperCase()}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-11 cursor-pointer px-2.5 text-xs text-ink-dim hover:text-green sm:hidden"
            >
              close
            </button>
          </div>
          <div role="menu" aria-label={title} className="py-1">
            {options.map((option) => {
              const chosen = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={chosen}
                  tabIndex={chosen ? 0 : -1}
                  onClick={() => {
                    onPick(option.value);
                    setOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left hover:bg-green-wash focus-visible:bg-green-wash max-sm:min-h-[54px] max-sm:px-4 sm:min-h-11 ${
                    chosen ? "bg-green-wash-strong" : ""
                  }`}
                >
                  {option.mark}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] leading-snug text-ink-bright">
                      {option.name}
                    </span>
                    <span className="block text-[11.5px] leading-snug text-ink-dim">
                      {option.line}
                    </span>
                  </span>
                  <svg
                    aria-hidden
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    className={`shrink-0 text-green ${chosen ? "" : "invisible"}`}
                  >
                    <path d="M2.5 7.5 5.5 10.5 11.5 3.5" />
                  </svg>
                </button>
              );
            })}
          </div>
        </div>
      </dialog>
    </div>
  );
}
