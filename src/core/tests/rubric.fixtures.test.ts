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
    expect(gold.overall).toBeGreaterThanOrEqual(93);
    expect(gold.grade).toBe("A");
    expect(gold.requiresReview).toBe(false);
  });

  it.each([
    ["fire-event", "fire-event-usage", 6, "advisory"],
    ["dom-traversal", "layout-coupled-selectors", 10, "blocker"],
  ])("penalizes %s and identifies the reason", (name, code, gap, severity) => {
    const { score, reasons } = evaluate(name);
    expect(gold.overall - score.overall).toBeGreaterThanOrEqual(gap);
    expect(reasons).toEqual(
      expect.arrayContaining([expect.objectContaining({ code, severity })])
    );
  });

  it.each([
    ["regex-matchers", "regex-text-matcher"],
    ["loose-payload", "loose-payload"],
  ])("penalizes %s and identifies the repo contract issue", (name, code) => {
    const { score, issues } = evaluate(name);
    expect(gold.overall - score.overall).toBeGreaterThanOrEqual(6);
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
        expect.objectContaining({
          code: "no-assertions",
          message: "The test has no load-bearing assertions.",
        }),
      ])
    );
  });

  it("scores class-name assertions below outcome assertions", () => {
    const { score, reasons } = evaluate("class-assertions");
    expect(gold.overall - score.overall).toBeGreaterThanOrEqual(6);
    expect(reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "implementation-detail-assertions",
          severity: "advisory",
          impact: "negative",
        }),
      ])
    );
    expect(reasons.map(({ code }) => code)).not.toContain("no-assertions");
  });

  it.each([
    'toHaveClass("active")',
    'toHaveStyle({ color: "red" })',
    'toHaveAttribute("class", "active")',
  ])("recognizes %s as an implementation-detail assertion", (matcher) => {
    const score = scoreTestQuality(
      `test("changes appearance", () => { expect(node).${matcher}; });`,
      { queryEvidencePolicy: "code-only" }
    );
    for (const family of Object.values(score.families)) {
      expect(
        family?.reasons.filter(({ impact }) => impact === "negative")
      ).toEqual([
        expect.objectContaining({
          code: "implementation-detail-assertions",
          severity: "advisory",
        }),
      ]);
    }
  });

  it("keeps accessible attribute assertions as strong assertions", () => {
    const score = scoreTestQuality(
      'test("expands", () => { expect(node).toHaveAttribute("aria-expanded", "true"); });',
      { queryEvidencePolicy: "code-only" }
    );
    expect(score.overall).toBe(100);
    expect(score.families.generation.signals.strongAssertionCount).toBe(1);
  });
});
