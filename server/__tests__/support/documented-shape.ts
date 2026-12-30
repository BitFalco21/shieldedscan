import { API_GROUPS } from "@/api-catalogue";

/** An answer's keys, nested, a list standing for its first item: what an example must match. */
export function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.length === 0 ? [] : [shapeOf(value[0])];
  if (typeof value !== "object" || value === null) return value === null ? "null" : typeof value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => [key, shapeOf(v)]),
  );
}

/** The example answer `/api-docs` prints for an endpoint. */
export function documentedExample(path: string) {
  const endpoint = API_GROUPS.flatMap((g) => g.endpoints).find((e) => e.path === path);
  if (endpoint === undefined) throw new Error(`${path} is not documented`);
  return JSON.parse(endpoint.exampleResponse);
}
