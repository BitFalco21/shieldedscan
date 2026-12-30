/**
 * A zatoshi sum as a number, or null where no JSON number holds it exactly. The supply always fits;
 * a gross flow counts the same coins each time they move, so over years it need not.
 */
export function safeZat(sum: string | number): number | null {
  const zat = Number(sum);
  return Number.isSafeInteger(zat) ? zat : null;
}
