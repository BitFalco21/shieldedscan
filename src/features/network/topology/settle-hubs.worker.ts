import { settleHubs, type HubGraph } from "./settle-hubs";

/** One graph in, its resting positions out. The page ends the worker after the answer. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HubGraph>) => void) | null;
  postMessage(message: Float64Array, transfer: Transferable[]): void;
};

scope.onmessage = ({ data }) => {
  const settled = settleHubs(data);
  scope.postMessage(settled, [settled.buffer]);
};
