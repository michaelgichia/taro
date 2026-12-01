import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { detectRepoContractIssues } from "#core/repo-contracts.ts";
import { summarizeRubric } from "#core/rubric.ts";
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

function expectAdvisoryBand({
  overall,
  grade,
}: {
  overall: number;
  grade: string;
}) {
  expect(overall).toBeGreaterThanOrEqual(80);
  expect(overall).toBeLessThanOrEqual(88);
  expect(grade).toBe("B");
}

describe("rubric golden fixtures", () => {
  it("scores the gold test in A without review", () => {
    expect(gold.overall).toBeGreaterThanOrEqual(95);
    expect(gold.grade).toBe("A");
    expect(gold.requiresReview).toBe(false);
  });

  it("grades FireEvent usage B and identifies the advisory", () => {
    const { score, reasons } = evaluate("fire-event");
    expectAdvisoryBand(score);
    expect(reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "fire-event-usage",
          severity: "advisory",
        }),
      ])
    );
  });

  it("grades DOM traversal C or below and identifies the blocker", () => {
    const { score, reasons } = evaluate("dom-traversal");
    expect(score.overall).toBeLessThanOrEqual(79);
    expect(["C", "D", "F"]).toContain(score.grade);
    expect(reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "layout-coupled-selectors",
          severity: "blocker",
        }),
      ])
    );
  });

  it.each([
    ["regex-matchers", "regex-text-matcher"],
    ["loose-payload", "loose-payload"],
  ])("penalizes %s and identifies the repo contract issue", (name, code) => {
    const { score, issues } = evaluate(name);
    expectAdvisoryBand(score);
    expect(issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code })])
    );
  });

  it("keeps a material deduction for presence-only assertions after capping overlap", () => {
    const { score, reasons } = evaluate("presence-only");
    expect(score.overall).toBeLessThanOrEqual(79);
    expect(["C", "D", "F"]).toContain(score.grade);
    expect(
      reasons.some(({ code }) =>
        ["presence-only-assertions", "weak-assertions-only"].includes(code)
      )
    ).toBe(true);
  });

  it("caps overlapping visibility and presence deductions while keeping each reason", () => {
    const { score: mixed } = evaluate("stacked-weak-assertions");
    const { score: presenceOnly } = evaluate("presence-only");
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
      56 * 1.25
    );
    expect(mixed.overall).toBeLessThanOrEqual(79);
    expect(mixed.overall).toBeGreaterThanOrEqual(presenceOnly.overall - 5);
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
    expectAdvisoryBand(score);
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
