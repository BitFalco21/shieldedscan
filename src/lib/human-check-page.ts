import { CHECK_SCRIPT } from "./human-check-script";
import { isTestnet } from "./network";
import { THEME_BOOT_SCRIPT, THEMES, TOKEN_RECIPES, cssOklch } from "./theme";

/**
 * The page shown while a browser is checked: one response with nothing to fetch, because it is
 * sent before the site's own files are worth loading. Outside React, so it carries its own style
 * and script; its colours still come from the theme recipes, and it wears the reader's theme.
 *
 * Nothing from the request is printed in it, so there is nothing to escape.
 */

const TOKENS = [
  TOKEN_RECIPES.bg,
  TOKEN_RECIPES.panel,
  TOKEN_RECIPES.green,
  TOKEN_RECIPES.greenDim,
  TOKEN_RECIPES.greenFaint,
  TOKEN_RECIPES.ink,
  TOKEN_RECIPES.inkDim,
];

const defaultHue = THEMES.find((theme) => theme.isDefault)!.hue;

export const CHECK_STYLE = [
  `:root{color-scheme:dark;--h:${defaultHue};${TOKENS.map((t) => `--${t.cssName}:${cssOklch(t)}`).join(";")}}`,
  ...THEMES.filter((theme) => !theme.isDefault).map(
    (theme) => `:root[data-theme="${theme.id}"]{--h:${theme.hue}}`,
  ),
  "*{box-sizing:border-box;margin:0}",
  "body{min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:14px/1.6 ui-monospace,Menlo,Consolas,monospace}",
  "main{width:100%;max-width:480px;padding:24px;display:grid;gap:12px;background:var(--panel);border:1px solid var(--green-faint);border-radius:6px}",
  "h1{font-size:18px;font-weight:500}",
  ".logo,#bar,a{color:var(--green)}",
  "#bar:empty,[hidden]{display:none}",
  ".note{color:var(--ink-dim)}",
  "button{justify-self:start;min-height:44px;padding:0 16px;font:inherit;color:var(--green);background:none;border:1px solid var(--green-dim);border-radius:4px;cursor:pointer}",
  ":focus-visible{outline:2px solid var(--green);outline-offset:2px}",
  "@keyframes blink{50%{opacity:0}}",
  '.logo::after{content:"";display:inline-block;width:8px;height:14px;margin-left:6px;vertical-align:-2px;background:var(--green)}',
  "@media(prefers-reduced-motion:no-preference){.logo::after{animation:blink 1.1s steps(1) infinite}}",
].join("");

/**
 * What the page says until its script replaces it, so it is also what a browser without
 * JavaScript, or one too old to read the script, is left with. Testnet serves no public API, so it
 * offers none.
 */
export const NO_SCRIPT_MESSAGE = `This page needs JavaScript and a current browser for a short automated check.${
  isTestnet ? "" : ' The same data is in the <a href="/api-docs">public API</a>.'
}`;

export function checkPage(challenge: string, stuck: boolean): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Checking your browser | shieldedscan</title><link rel="icon" href="data:,"><style>${CHECK_STYLE}</style><script>${THEME_BOOT_SCRIPT}</script></head><body><main id="check" data-challenge="${challenge}"${stuck ? " data-stuck" : ""}><p class="logo" translate="no">./shieldedscan</p><h1>Checking your browser</h1><p id="status" role="status">${NO_SCRIPT_MESSAGE}</p><p id="bar" aria-hidden="true"></p><button id="retry" type="button" hidden>try again</button><p class="note">Your browser solves a small puzzle so automated crawlers cannot overload the site. Passing sets one cookie that lasts 12 hours. <a href="/privacy">Privacy</a></p></main><script>${CHECK_SCRIPT}</script></body></html>`;
}

let policy: Promise<string> | undefined;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
}

/** Tighter than the site's own: this page may run its two scripts and talk to this origin. */
export function checkPagePolicy(): Promise<string> {
  policy ??= (async () =>
    [
      "default-src 'none'",
      `script-src ${await sha256(THEME_BOOT_SCRIPT)} ${await sha256(CHECK_SCRIPT)}`,
      `style-src ${await sha256(CHECK_STYLE)}`,
      "img-src data:",
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join("; "))();
  return policy;
}
