"use client";

import { useSyncExternalStore } from "react";

/** Below Tailwind's `sm`, where a panel becomes a bottom sheet. */
const PHONE = "(max-width: 39.99rem)";

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Whether the window is phone-width. False on the server, and corrected on the first render. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}
