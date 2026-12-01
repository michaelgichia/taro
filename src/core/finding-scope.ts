import { z } from "zod";

const count = z.number().int().nonnegative();
export const findingScopeSchema = z.object({
  affected: count,
  total: count,
  unit: z.enum([
    "interactions",
    "queries",
    "assertions",
    "blocks",
    "payload-assertions",
  ]),
  lines: z.array(z.number().int().positive()).max(20).optional(),
});

export type FindingScope = z.infer<typeof findingScopeSchema>;

export function findingScope(
  affected: number,
  total: number,
  unit: FindingScope["unit"],
  lines?: number[]
): FindingScope {
  return {
    affected,
    total,
    unit,
    lines: lines?.sort((a, b) => a - b).slice(0, 20),
  };
}

export function matchingLines(code: string, pattern: RegExp): number[] {
  const lines = [];
  let offset = 0;
  let line = 1;
  for (const match of code.matchAll(pattern)) {
    while (offset < match.index) {
      if (
        code[offset] === "\n" ||
        (code[offset] === "\r" && code[offset + 1] !== "\n")
      )
        line += 1;
      offset += 1;
    }
    lines.push(line);
    if (lines.length === 20) break;
  }
  return lines;
}

export function addLine(lines: number[], line?: number): void {
  if (line !== undefined) lines.push(line);
}
