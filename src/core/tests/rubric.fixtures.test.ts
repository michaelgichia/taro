import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { detectRepoContractIssues } from "#core/repo-contracts.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";

function evaluate(name: string) {
  const root = new URL("../../../tests/fixtures/rubric/", import.meta.url);
  const code = readFileSync(new URL(`${name}.test.tsx`, root), "utf8");
  const score = scoreTestQuality(code, { queryEvidencePolicy: "code-only" });
  return {
    score,
    reasons: [
      ...score.families.generation.reasons,
      ...score.families.grading.reasons,
    ],
    issues: detectRepoContractIssues(code),
  };
}

const gold = evaluate("gold").score;

describe("rubric v2 golden fixtures", () => {
  it("scores the gold test in A without review", () => {
    expect(gold.overall).toBeGreaterThanOrEqual(90);
    expect(gold.grade).toBe("A");
    expect(gold.requiresReview).toBe(false);
  });

  it.each([
    ["fire-event", "fire-event-usage"],
    ["dom-traversal", "layout-coupled-selectors"],
  ])("penalizes %s and identifies the reason", (name, code) => {
    const { score, reasons } = evaluate(name);
    expect(score.overall).toBeLessThan(gold.overall);
    expect(reasons).toEqual(
      expect.arrayContaining([expect.objectContaining({ code })])
    );
  });

  it.each([
    ["regex-matchers", "regex-text-matcher"],
    ["loose-payload", "loose-payload"],
  ])("penalizes %s and identifies the repo contract issue", (name, code) => {
    const { score, issues } = evaluate(name);
    expect(score.overall).toBeLessThan(gold.overall);
    expect(issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code })])
    );
  });

  it("grades presence-only assertions at C or below", () => {
    const { score, reasons } = evaluate("presence-only");
    expect(["C", "D", "F"]).toContain(score.grade);
    expect(
      reasons.some(({ code }) =>
        ["presence-only-assertions", "weak-assertions-only"].includes(code)
      )
    ).toBe(true);
  });

  it("grades a test with no assertions F and requires review", () => {
    const { score, reasons } = evaluate("no-assertions");
    expect(score.grade).toBe("F");
    expect(score.requiresReview).toBe(true);
    expect(reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "no-assertions" }),
      ])
    );
  });

  it("scores class-name assertions below outcome assertions", () => {
    expect(evaluate("class-assertions").score.overall).toBeLessThan(
      gold.overall
    );
  });
});
