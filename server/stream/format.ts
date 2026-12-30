/** How an event is written for one kind of connection. The data is the same JSON in each. */
export interface Format {
  name: "sse" | "websocket";
  frame(type: string, json: string, id?: string): Buffer;
}

/** Server-sent events: `id:`, `event:` and `data:` lines. */
export const SSE: Format = {
  name: "sse",
  frame: (type, json, id) =>
    Buffer.from(`${id === undefined ? "" : `id: ${id}\n`}event: ${type}\ndata: ${json}\n\n`),
};

/** One JSON object a WebSocket message. `event` and `id` are ours and hold nothing to escape. */
export const WEBSOCKET: Format = {
  name: "websocket",
  frame: (type, json, id) =>
    Buffer.from(`{${id === undefined ? "" : `"id":"${id}",`}"event":"${type}","data":${json}}`),
};
