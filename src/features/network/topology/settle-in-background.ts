import { settleHubs, type HubGraph } from "./settle-hubs";

/**
 * `settleHubs` in a worker, so a phone keeps scrolling while it runs. If the worker cannot start or
 * fails (an old browser, a blocked script), the same arithmetic runs here instead: slower to the
 * hand, the same picture. After `signal` aborts, the promise never settles.
 */
export function settleInBackground(graph: HubGraph, signal: AbortSignal): Promise<Float64Array> {
  return new Promise((resolve) => {
    const here = () => {
      if (!signal.aborted) resolve(settleHubs(graph));
    };
    let worker: Worker;
    try {
      worker = new Worker(new URL("./settle-hubs.worker.ts", import.meta.url), { type: "module" });
    } catch {
      here();
      return;
    }
    signal.addEventListener("abort", () => worker.terminate());
    worker.onmessage = ({ data }: MessageEvent<Float64Array>) => {
      worker.terminate();
      if (!signal.aborted) resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      here();
    };
    worker.postMessage(graph);
  });
}
