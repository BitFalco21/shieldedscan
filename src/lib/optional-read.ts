/**
 * A read the page can do without: null when it fails, for any reason, or takes longer than `ms`.
 * The read itself is not cancelled, so a memoised one still lands for the next view. Only for a
 * detail whose absence states nothing; everything else keeps its failures loud.
 */
export async function optionalRead<T>(read: () => Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([read().catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}
