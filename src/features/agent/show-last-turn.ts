/** Room left above a settled turn's question, so it does not sit flush against the header. */
const LAST_TURN_MARGIN_PX = 12;

/**
 * Scroll a settled conversation to its last turn's question. The answer is drawn whole at the end,
 * and with a table or in a narrow pane it is taller than the pane: at its foot it would open on the
 * sources with its beginning out of sight. A shorter turn ends at the foot, as far as a pane scrolls.
 */
export function showLastTurn(pane: HTMLElement): void {
  const turns = pane.querySelectorAll("[data-turns] > article");
  const last = turns[turns.length - 1];
  // One turn: the top of the pane, so a `clear` above the question stays in sight.
  if (last === undefined || turns.length < 2) {
    pane.scrollTop = 0;
    return;
  }
  const offset = last.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollTop += offset - LAST_TURN_MARGIN_PX;
}
