/**
 * Waits for `work` only until `signal` aborts, then resolves undefined. For work that takes no
 * signal of its own: a read that never answers, or a write to a reader who has stopped reading.
 */
export async function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> {
  // Left behind on abort, it may still fail; nobody is listening by then.
  work.catch(() => {});
  if (signal.aborted) return undefined;
  let stop = (): void => {};
  const aborted = new Promise<undefined>((resolve) => {
    stop = () => resolve(undefined);
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** Why a call was abandoned: the host went quiet. A reader leaving aborts with any other reason. */
export class HostSilent extends Error {}
