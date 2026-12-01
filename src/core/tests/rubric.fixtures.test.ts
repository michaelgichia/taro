import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { detectRepoContractIssues } from "#core/repo-contracts.ts";
import {
  gradeRubric,
  hasTraceableDimensions,
  summarizeRubric,
} from "#core/rubric.ts";
import { analyzeTestCode } from "#core/scorer.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";
import type { SnapshotReason } from "#types/store.ts";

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
    expect(gold.overall).toBe(100);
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

  it("caps the single DOM traversal fixture at B while keeping its numeric score", () => {
    const { score } = evaluate("dom-traversal-single");
    expect(score.overall).toBeGreaterThanOrEqual(90);
    expect(score.grade).toBe("B");
    expect(score.gradeCappedBy).toBe("layout-coupled-selectors");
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

  it("counts only the unnamed role block as weak in the presence fixture", () => {
    const { score, reasons } = evaluate("presence-only");
    const weakCodes = new Set([
      "presence-only-assertions",
      "visibility-assertions-only",
      "weak-assertions-only",
    ]);
    const weakReasons = reasons.filter(({ code }) => weakCodes.has(code));
    expect(weakReasons).toHaveLength(3);
    expect(
      weakReasons.every(({ message }) => message.includes("1 of 2 test blocks"))
    ).toBe(true);
    expect(score.overall).toBeGreaterThanOrEqual(
      evaluate("stacked-weak-assertions").score.overall
    );
    const summary = summarizeRubric(score);
    expect(hasTraceableDimensions(summary.dimensions, summary.reasons)).toBe(
      true
    );
  });

  it("caps overlapping visibility and presence deductions while keeping each reason", () => {
    const { score: mixed } = evaluate("stacked-weak-assertions");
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

  it.each([
    ['screen.queryByText("Saved")', true],
    ["await screen.findByText(`Saved ${name}`)", true],
    ['screen.getAllByText("Saved")[0]', true],
    ['screen.getByRole("button", { name: "Save" })', true],
    ['getByLabelText("Name")', true],
    ['screen.getByDisplayValue("Ada")', true],
    ['screen.getByTitle("Profile")', true],
    ['screen.getByAltText("Profile avatar")', true],
    ['screen.getByRole("button")', false],
    ['screen.getByRole("button", { name: /save/i })', false],
    ["screen.getByText(/saved/i)", false],
    ['screen.getByText("Saved", { exact: false })', false],
    ['screen.getByTestId("saved")', false],
    ['container.querySelector("p")', false],
    ['screen.getByText("Saved").closest("form")', false],
    ['within(container.querySelector("form")).getByText("Saved")', false],
  ])("classifies presence assertions on %s", (subject, specific) => {
    const analysis = analyzeTestCode(
      `it("checks the outcome", async () => { expect(${subject}).not.toBeInTheDocument(); });`
    );
    expect(analysis.strongAssertionCount).toBe(specific ? 1 : 0);
    expect(analysis.weakOnlyTestCount).toBe(specific ? 0 : 1);
  });

  it.each([
    "toHaveBeenCalled()",
    "toHaveBeenCalledTimes(1)",
    "toHaveBeenCalledOnce()",
    'toHaveBeenCalledWith("Ada")',
    'toHaveBeenLastCalledWith("Ada")',
    'toHaveBeenNthCalledWith(1, "Ada")',
  ])("classifies a negated %s as a specific outcome", (matcher) => {
    const analysis = analyzeTestCode(
      `it("checks no call", () => { expect(save).not.${matcher}; });`
    );
    expect(analysis.strongAssertionCount).toBe(1);
    expect(analysis.genericMockOnlyTestCount).toBe(0);
    expect(analysis.unverifiedScenarioCount).toBe(0);
  });

  it.each([
    ["", 'expect(screen.getByText("Saved")).toBeVisible()', 1],
    [
      "fireEvent.click(button);",
      'expect(screen.getByText("Saved")).toBeVisible()',
      0,
    ],
    [
      "const actor = userEvent.setup(); await actor.click(button);",
      'expect(screen.getByText("Saved")).toBeVisible()',
      0,
    ],
    [
      'await screen.findByRole("status");',
      'expect(screen.getByText("Saved")).toBeVisible()',
      0,
    ],
    [
      "await confirmReady();",
      'expect(screen.getByText("Saved")).toBeVisible()',
      0,
    ],
    ["confirmReady();", 'expect(screen.getByText("Saved")).toBeVisible()', 1],
    [
      'const deferred = async () => { await screen.findByRole("status"); };',
      'expect(screen.getByText("Saved")).toBeVisible()',
      1,
    ],
    [
      "await Promise.resolve();",
      'expect(screen.getByText("Saved")).toBeVisible()',
      1,
    ],
    ["", 'expect(await screen.findByText("Saved")).toBeVisible()', 0],
    [
      "",
      'await waitFor(() => expect(screen.getByText("Saved")).toBeVisible())',
      0,
    ],
    [
      "",
      'expect(screen.getByText("Saved")).toBeVisible(); await waitFor(() => ready())',
      1,
    ],
    [
      "await waitForElementToBeRemoved(waiting);",
      'expect(screen.getByText("Saved")).toBeVisible()',
      0,
    ],
    ["", 'expect(screen.queryByText("Unsaved")).not.toBeVisible()', 0],
    [
      "",
      'expect(screen.getByText("Saved")).toBeVisible(); expect(field).toHaveValue("Ada")',
      0,
    ],
  ])(
    "counts static render checks when the block runs %s then %s",
    (before, checks, staticBlocks) => {
      const code = `
      function loadStatus() { return screen.findByRole("status"); }
      async function confirmReady() { await loadStatus(); }
      it("checks the outcome", async () => { ${before} ${checks}; });
    `;
      const analysis = analyzeTestCode(code);
      expect(analysis.staticRenderTestCount).toBe(staticBlocks);
      expect(analysis.weakOnlyTestCount).toBe(0);
      expect(analysis.unverifiedScenarioCount).toBe(0);
    }
  );
});

describe("merged rubric letter grade", () => {
  const blocker: SnapshotReason = {
    code: "layout-coupled-selectors",
    dimension: "queries",
    impact: "negative",
    severity: "blocker",
    weight: 20,
  };
  const advisory: SnapshotReason = {
    ...blocker,
    code: "test-id-queries",
    severity: "advisory",
    weight: 40,
  };

  it("gives 95 a B when a negative blocker applies", () => {
    expect(gradeRubric(95, [blocker])).toStrictEqual({
      grade: "B",
      gradeCappedBy: blocker.code,
    });
  });

  it("uses the highest-weight negative blocker for the cap explanation", () => {
    const highest = { ...blocker, code: "missing-dynamic-mock", weight: 30 };
    expect(gradeRubric(95, [blocker, advisory, highest])).toStrictEqual({
      grade: "B",
      gradeCappedBy: highest.code,
    });
  });

  it("gives 95 an A when the findings are advisory only", () => {
    expect(gradeRubric(95, [advisory])).toStrictEqual({ grade: "A" });
  });

  it("gives 72 a C when a negative blocker applies", () => {
    expect(gradeRubric(72, [blocker])).toStrictEqual({ grade: "C" });
  });
});
