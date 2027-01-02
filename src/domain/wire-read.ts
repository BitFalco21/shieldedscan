import { isOneOf } from "./closed-set";
import { parseUtcDayStart } from "./list";

/**
 * Readers for what the agent's events carry. Each returns the field or throws `Malformed`, so a
 * parser built from them takes a payload whole or not at all.
 */

export type Json = Record<string, unknown>;

/** Thrown by the readers below on a field that is not what it must be. */
export class Malformed extends Error {}

export function must(ok: boolean): asserts ok {
  if (!ok) throw new Malformed();
}

/** More rows than anything drawn has: the longest list of the largest transactions. */
const MAX_ROWS = 100;

export const obj = (v: unknown): Json => {
  must(typeof v === "object" && v !== null && !Array.isArray(v));
  return v as Json;
};
export const list = (v: unknown): unknown[] => {
  must(Array.isArray(v) && v.length <= MAX_ROWS);
  return v as unknown[];
};
export const flag = (v: unknown): boolean => {
  must(typeof v === "boolean");
  return v as boolean;
};
export const whole = (v: unknown): number => {
  must(typeof v === "number" && Number.isSafeInteger(v));
  return v as number;
};
export const count = (v: unknown): number => {
  must(whole(v) >= 0);
  return v as number;
};
/** A unix second a date can be made of. */
export const seconds = (v: unknown): number => {
  must(count(v) < 1e11);
  return v as number;
};
export const pct = (v: unknown): number => {
  must(typeof v === "number" && v >= 0 && v <= 100);
  return v as number;
};
export const day = (v: unknown): string => {
  must(typeof v === "string" && parseUtcDayStart(v) !== null);
  return v as string;
};
export const among = <T extends string>(all: readonly T[], v: unknown): T => {
  must(typeof v === "string" && isOneOf(all, v));
  return v as T;
};
export const orNull = <T>(v: unknown, read: (v: unknown) => T): T | null =>
  v === null ? null : read(v);
export const distinct = <T>(all: T[]): T[] => {
  must(new Set(all).size === all.length);
  return all;
};
