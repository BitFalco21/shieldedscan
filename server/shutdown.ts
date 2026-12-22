import type { Server } from "node:http";

/** How long requests in flight may take to finish once the process is told to stop. */
export const DRAIN_MS = 10_000;
/** How often connections that have since gone idle are closed while draining. */
const IDLE_SWEEP_MS = 100;

/**
 * An HTTP server's orderly stop: replacing a container must not cut a request in flight.
 *
 * `fetch` wraps the application so an answer sent while draining tells its client to close the
 * connection, since a client reusing it a moment later would find it gone.
 */
export function createDrain<E extends unknown[]>(
  handler: (request: Request, ...env: E) => Response | Promise<Response>,
) {
  let draining = false;
  return {
    async fetch(request: Request, ...env: E): Promise<Response> {
      const response = await handler(request, ...env);
      if (!draining) return response;
      const headers = new Headers(response.headers);
      headers.set("Connection", "close");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },

    /**
     * Accept no new connection, close the idle ones, and wait for the rest: true when every request
     * finished, false when `graceMs` ran out and the remaining connections were closed.
     */
    drain(server: Server, graceMs = DRAIN_MS): Promise<boolean> {
      draining = true;
      return new Promise((resolve) => {
        const sweep = setInterval(() => server.closeIdleConnections(), IDLE_SWEEP_MS);
        const deadline = setTimeout(() => {
          settle(false);
          server.closeAllConnections();
        }, graceMs);
        const settle = (finished: boolean) => {
          clearInterval(sweep);
          clearTimeout(deadline);
          resolve(finished);
        };
        server.close(() => settle(true));
        server.closeIdleConnections();
      });
    },
  };
}
