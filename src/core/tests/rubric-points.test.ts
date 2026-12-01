import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { REASON_CATALOG } from "#core/reason-catalog.ts";
import { summarizeRubric } from "#core/rubric.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";
import type { GradeDimensions } from "#types/store.ts";

function findTests(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return findTests(path);
    return /\.(?:spec|test)\.[jt]sx?$/u.test(entry.name) ? [path] : [];
  });
}

const fixtures = fileURLToPath(
  new URL("../../../tests/fixtures/", import.meta.url)
);
const files = ["rubric", "sample-app"].flatMap((directory) =>
  findTests(join(fixtures, directory))
);

it.each(files.map((file) => [relative(fixtures, file), file]))(
  "traces every deduction in %s to a weighted reason",
  (_name, file) => {
    const result = scoreTestQuality(readFileSync(file, "utf8"), {
      queryEvidencePolicy: "code-only",
    });
    const negative = summarizeRubric(result).reasons.filter(
      (reason) => reason.impact === "negative"
    );
    if (result.grade === "A")
      expect(negative.some(({ severity }) => severity === "blocker")).toBe(
        false
      );
    expect(
      negative.every(({ code }) => Boolean(REASON_CATALOG[code]?.fix))
    ).toBe(true);
    const titles = negative.map(({ code }) => REASON_CATALOG[code]?.title);
    expect(titles).toEqual([...new Set(titles)]);
    if (result.overall < 90)
      expect(negative.some(({ weight }) => weight > 0)).toBe(true);
    for (const dimension of Object.keys(
      result.rubricDimensions
    ) as (keyof GradeDimensions)[]) {
      const value = result.rubricDimensions[dimension];
      const pointsLost = negative
        .filter((reason) => reason.dimension === dimension)
        .reduce((sum, reason) => sum + reason.weight, 0);
      expect(Math.abs(100 - value - pointsLost)).toBeLessThanOrEqual(0.051);
      expect(value).toBe(Math.round(value * 10) / 10);
    }
  }
);
