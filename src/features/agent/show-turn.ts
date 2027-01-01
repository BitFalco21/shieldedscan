/** Room left above a turn's question, so it does not sit flush against a panel's header. */
const TURN_MARGIN_PX = 12;

/** How far below the pane's top a question may start and still be the turn being read. */
const READING_LINE_PX = 80;

const turnsOf = (pane: HTMLElement) => Array.from(pane.querySelectorAll("[data-turns] article"));

/** Scroll the pane so the turn's question is at its top, as far as the pane scrolls. */
export function showTurn(pane: HTMLElement, index: number): void {
  const turn = turnsOf(pane)[index];
  // The first turn: the top of the pane, so a `clear` above the question stays in sight.
  if (turn === undefined || index === 0) {
    pane.scrollTop = 0;
    return;
  }
  const offset = turn.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollTop += offset - TURN_MARGIN_PX;
}

/**
 * Scroll a settled conversation to its last turn's question. The answer is drawn whole at the end,
 * and with a table or in a narrow pane it is taller than the pane: at its foot it would open on the
 * sources with its beginning out of sight.
 */
export const showLastTurn = (pane: HTMLElement): void => showTurn(pane, turnsOf(pane).length - 1);

/**
 * Move the keyboard to the newest question: the button that asked it is gone with its list. Waits a
 * frame, for the turn to be on the page.
 */
export function focusNewestTurn(pane: HTMLElement | null): void {
  requestAnimationFrame(() =>
    turnsOf(pane ?? document.body)
      .at(-1)
      ?.querySelector<HTMLElement>("h2")
      ?.focus({ preventScroll: true }),
  );
}

/** The turn a reader is on: the last one whose question has reached the top of the pane. */
export function turnInView(pane: HTMLElement): number {
  const line = pane.getBoundingClientRect().top + READING_LINE_PX;
  const turns = turnsOf(pane);
  const at = turns.findLastIndex((turn) => turn.getBoundingClientRect().top <= line);
  return Math.max(0, at);
}
