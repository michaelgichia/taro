import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { detectRepoContractIssues } from "#core/repo-contracts.ts";
import {
  combineRubricDimensions,
  scoreRubric,
  summarizeRubric,
} from "#core/rubric.ts";
import { toGrade } from "#core/score-utils.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";

function readFixture(name: string) {
  const root = new URL("../../../tests/fixtures/rubric/", import.meta.url);
  return readFileSync(new URL(`${name}.test.tsx`, root), "utf8");
}

function evaluate(name: string) {
  const code = readFixture(name);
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

describe("rubric golden fixtures", () => {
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

  it("keeps a material deduction for presence-only assertions after capping overlap", () => {
    const { score, reasons } = evaluate("presence-only");
    const uncapped = scoreRubric(combineRubricDimensions(score));
    expect(["C", "D", "F"]).toContain(toGrade(uncapped));
    expect(score.overall).toBe(87);
    expect(score.grade).toBe("B");
    expect(
      reasons.some(({ code }) =>
        ["presence-only-assertions", "weak-assertions-only"].includes(code)
      )
    ).toBe(true);
  });

  it("caps overlapping visibility and presence deductions while keeping each reason", () => {
    const code = readFixture("stacked-weak-assertions");
    const score = (text: string) =>
      scoreTestQuality(text, { queryEvidencePolicy: "code-only" });
    const mixed = score(code);
    const visibilityOnly = score(
      code.replaceAll("toBeInTheDocument()", "toBeVisible()")
    );
    const presenceOnly = score(
      code.replaceAll("toBeVisible()", "toBeInTheDocument()")
    );
    const negatives = summarizeRubric(mixed).reasons.filter(
      ({ impact }) => impact === "negative"
    );
    expect(negatives.map(({ code }) => code).sort()).toEqual([
      "presence-only-assertions",
      "visibility-assertions-only",
      "weak-assertions-only",
    ]);
    expect(negatives.every(({ weight }) => weight > 0)).toBe(true);
    expect(negatives.reduce((sum, { weight }) => sum + weight, 0)).toBeCloseTo(
      43.75
    );
    const overallCapMargin = Math.ceil(35 * 0.25 * 0.3);
    expect(mixed.overall).toBeGreaterThanOrEqual(
      Math.min(visibilityOnly.overall, presenceOnly.overall) - overallCapMargin
    );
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
