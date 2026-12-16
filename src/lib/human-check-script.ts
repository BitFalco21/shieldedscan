import { ROUNDS, ROUND_BITS } from "./human-check-token";

/**
 * The script inside the check page. Plain JavaScript in a string because the page is one
 * self-contained response: no bundle, no request.
 *
 * SHA-256 is written out rather than taken from `crypto.subtle`, whose every call is a promise:
 * tens of thousands of small hashes would spend most of their time waiting. The constants are
 * computed from the primes, as the standard defines them, which is shorter than listing them.
 */

/** `solve(challengeHex, onRound)` resolves to the answer, pausing so the page stays alive. */
export const SOLVER = `
const K = new Uint32Array(64), H = new Uint32Array(8), W = new Uint32Array(64);
for (let n = 2, i = 0; i < 64; n++) {
  let d = 2;
  while (n % d) d++;
  if (d < n) continue;
  if (i < 8) H[i] = (Math.sqrt(n) % 1) * 2 ** 32;
  K[i++] = (Math.cbrt(n) % 1) * 2 ** 32;
}
const r = (x, n) => (x >>> n) | (x << (32 - n));
function head() {
  for (let i = 16; i < 64; i++) {
    const x = W[i - 15], y = W[i - 2];
    W[i] = W[i - 16] + W[i - 7] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + (r(y, 17) ^ r(y, 19) ^ (y >>> 10));
  }
  let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
  for (let i = 0; i < 64; i++) {
    const t = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const u = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
  }
  return (a + H[0]) >>> 0;
}
function solve(challenge, onRound) {
  for (let i = 0; i < 8; i++) W[i] = parseInt(challenge.substr(i * 8, 8), 16);
  W[10] = 2 ** 31;
  W[15] = 320;
  const found = [], turn = new MessageChannel();
  let nonce = 0;
  return new Promise((resolve) => {
    turn.port1.onmessage = () => {
      const pause = Date.now() + 30;
      do {
        W[8] = found.length;
        W[9] = nonce;
        if (head() >>> ${32 - ROUND_BITS}) nonce++;
        else {
          found.push(nonce);
          nonce = 0;
          onRound(found.length);
          if (found.length == ${ROUNDS}) {
            turn.port1.close();
            return resolve(found.join("."));
          }
        }
      } while (nonce & 255 || Date.now() < pause);
      turn.port2.postMessage(0);
    };
    turn.port2.postMessage(0);
  });
}`;

/** What the page says when the check cannot finish. Read by tests, so each string lives once. */
export const CHECK_MESSAGES = {
  working: "This takes about a second.",
  opening: "Done. Opening the page.",
  lost: "The check passed, but its cookie did not come back. Allow cookies for this site, then try again. A VPN or mobile network that keeps changing your address can also cause this.",
  busy: "Too many requests from your network. Wait a minute, then try again.",
  failed: "The check did not finish. Check your connection, then try again.",
} as const;

/**
 * Solves, sends the answer to the page's own address, then asks whether the pass came back before
 * reloading. Without that question a browser that drops cookies would reload for ever.
 */
export const CHECK_SCRIPT = `(() => {${SOLVER}
const M = ${JSON.stringify(CHECK_MESSAGES)};
const get = (id) => document.getElementById(id);
const main = get("check"), retry = get("retry");
const say = (text) => { get("status").textContent = text; };
const stop = (text) => { say(text); retry.hidden = false; };
const send = async (value) =>
  (await fetch(location.pathname + location.search, {
    method: "POST", headers: { "x-human-check": value }, cache: "no-store", redirect: "error",
  })).status;
async function run() {
  retry.hidden = true;
  retry.onclick = () => location.reload();
  say(M.working);
  try {
    const answer = await solve(main.dataset.challenge, (n) => {
      get("bar").textContent = "[" + "#".repeat(n) + "-".repeat(${ROUNDS} - n) + "]";
    });
    const status = await send(answer);
    if (status == 429) return stop(M.busy);
    if (status != 204) return stop(M.failed);
    if ((await send("confirm")) != 204) return stop(M.lost);
    say(M.opening);
    location.reload();
  } catch (e) {
    stop(M.failed);
  }
}
if ("stuck" in main.dataset) {
  stop(M.lost);
  retry.onclick = run;
} else run();
})()`.replace(/\n\s*/g, "\n");
