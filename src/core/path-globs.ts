import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const picomatch = require("picomatch") as (
  patterns: string[],
  options: { dot: boolean }
) => (path: string) => boolean;

export function createPathMatcher(
  patterns: string[]
): (path: string) => boolean {
  const included: string[] = [];
  const excluded: string[] = [];
  for (const value of patterns) {
    const negated = value.startsWith("!");
    const pattern = (negated ? value.slice(1) : value)
      .replace(/^\.\//u, "")
      .replace(/\/$/u, "");
    if (pattern) (negated ? excluded : included).push(pattern);
  }
  if (!included.length) return () => false;
  const include = picomatch(included, { dot: true });
  const exclude = excluded.length
    ? picomatch(excluded, { dot: true })
    : () => false;
  return (path) => include(path) && !exclude(path);
}
