import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { parse as parseYaml } from "yaml";

import { postGradeComment } from "../dist/cli/commands/ci-comment.js";
import { gradeResultSchema } from "../dist/cli/commands/grade-format.js";
import { REASON_CATALOG } from "../dist/core/reason-catalog.js";
import { requiresReview } from "../dist/core/review-policy.js";
import { hasTraceableDimensions } from "../dist/core/rubric.js";
import { analyzeTestCode } from "../dist/core/scorer.js";
import { appendGeneratedTestRecord } from "../dist/core/state.js";
import {
  gradeRunRowSchema,
  gradeSnapshotRowSchema,
  manifestSchema,
  ruleChangeSchema,
  sourceRowSchema,
  testFileRowSchema,
} from "../dist/core/store/schemas.js";
import { scoreTestQuality } from "../dist/core/test-quality-scorer.js";
import { buildReportData } from "../dist/report/build-data.js";
import { readExport, visitReport } from "../ui/e2e/browser.mjs";
import { auditEvidence, auditState } from "../ui/e2e/evidence.spec.mjs";
import {
  BENCHMARK_BUDGET_SECONDS,
  BENCHMARK_FILES,
  interruptGradeDuringBenchmark,
  measureGradeBenchmark,
  prepareGradeBenchmark,
} from "./bench-grade.mjs";
import { makeHistoryFixture } from "./make-history-fixture.mjs";

const completedPhase = 8;
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const sampleApp = new URL("../tests/fixtures/sample-app/", import.meta.url);
const rubricFixtures = new URL("../tests/fixtures/rubric/", import.meta.url);
const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const run = promisify(execFile);
const stories = [
  ["BUG-R1", "Relative paths and portable scores", 1],
  ["BUG-R16", "CLI version matches package version", 1],
  ["1.1", "Single overall score", 3],
  ["1.2", "No Recorder penalty", 3],
  ["1.3", "Selective review flag", 3],
  ["1.4", "Rubric version in score history", 3],
  ["1.5", "Every deduction has a reason", 3],
  ["BETA1-1", "One deduction per canonical finding", 7],
  ["BETA1-2", "Stable semantic boundary codes", 7],
  ["BETA1-3", "Overlap cap for weak assertions", 7],
  ["BETA1-5", "Scenario assertions and scoped deductions", 7],
  ["BETA1-6", "Advisory deductions reflect affected share", 7],
  ["BETA1-7", "Specific outcomes and mixed-file calibration", 7],
  ["BETA1-8", "Blockers cap the letter without changing scores", 7],
  ["2.1", "Grade history separate from scan cache", 2],
  ["2.2", "Package-relative paths", 2],
  ["2.3", "Automatic state migration with backup", 2],
  ["3.1", "Grade the whole suite", 4],
  ["3.2", "Score ratchet", 4],
  ["3.3", "Exclude files from grading", 4],
  ["4.1", "Grade changed tests in CI", 5],
  ["4.2", "Sticky PR comment", 5],
  ["4.3", "Example CI workflow", 5],
  ["CI-GATE", "Required workflow checks", 5],
  ["5.1", "Report overview", 6],
  ["5.2", "Report worklist", 6],
  ["5.3", "Report file detail", 6],
  ["5.4", "Report ungraded files", 6],
  ["BETA1-4", "Suite trend separates rubrics and counts files", 7],
  ["6.1", "README leads with grading", 7],
  ["6.2", "Migration guide", 7],
  ["6.3", "Recorder decision recorded", null],
  ["UI-0", "Synthetic package with grading history", 7],
  ["UI-1", "Append-only grading runs", 7],
  ["UI-2", "Structured findings preserve rubric scores", 7],
  ["UI-3", "Recoverable points reconcile to scores", 7],
  ["UI-4", "Source evidence, coverage and project identity", 7],
  ["UI-5", "Catalogue examples agree with the grader", 7],
  ["UI-6", "Managed rules and measured effect", 7],
  ["UI-7", "Evidence UI static export and browser workflows", 7],
  ["UI-8", "Evidence UI machine state and validation", 7],
  ["UI-9", "Evidence UI guides and package contents", 8],
];
const checks = new Map();

function copySampleApp(destination) {
  return cp(sampleApp, destination, {
    recursive: true,
    filter: (path) => basename(path) !== ".taro",
  });
}

function check(id, name, verify) {
  if (!stories.some(([storyId]) => storyId === id) || checks.has(id)) {
    throw new Error(`Unknown or duplicate audit story: ${id}`);
  }
  checks.set(id, { name, verify });
}

async function findAbsoluteStatePath(directory, forbiddenPaths) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await findAbsoluteStatePath(path, forbiddenPaths);
      if (nested) return nested;
    } else if (entry.isFile()) {
      const content = await readFile(path, "utf8");
      if (!/\.jsonl?$/u.test(entry.name)) {
        if (forbiddenPaths.some((forbidden) => content.includes(forbidden)))
          return path;
        continue;
      }
      const pending = (
        entry.name.endsWith(".jsonl")
          ? content.trim().split("\n").filter(Boolean)
          : [content]
      ).map((line) => JSON.parse(line));
      while (pending.length > 0) {
        const value = pending.pop();
        if (typeof value === "string") {
          if (
            /^(?:\/|[a-z]:[\\/])/i.test(value) ||
            forbiddenPaths.some((forbidden) => value.includes(forbidden))
          ) {
            return path;
          }
        } else if (value && typeof value === "object") {
          pending.push(...Object.values(value));
        }
      }
    }
  }
  return null;
}

async function runCli(root, ...args) {
  return run(process.execPath, [cli, ...args], {
    cwd: root,
    env: { ...process.env, NO_COLOR: "1" },
    maxBuffer: 32 * 1024 * 1024,
  });
}

function parseSingleScore(result) {
  return (result.stdout + result.stderr).match(/Score: (\d+)\/100/)?.[1];
}

async function scoreRubricFixtures() {
  const names = (await readdir(rubricFixtures)).filter((name) =>
    name.endsWith(".test.tsx")
  );
  return Object.fromEntries(
    await Promise.all(
      names.map(async (file) => {
        const code = await readFile(new URL(file, rubricFixtures), "utf8");
        return [
          file.replace(".test.tsx", ""),
          scoreTestQuality(code, { queryEvidencePolicy: "code-only" }),
        ];
      })
    )
  );
}

async function* runtimeSourceFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== "tests")
      yield* runtimeSourceFiles(path);
    if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts")
    )
      yield path;
  }
}

async function gradeRubricFixtures(projectRoot) {
  await cp(rubricFixtures, join(projectRoot, "rubric"), { recursive: true });
  const { stdout } = await runCli(
    projectRoot,
    "grade",
    "rubric",
    "--format",
    "json",
    "--no-write"
  );
  const { files } = gradeResultSchema.parse(JSON.parse(stdout));
  return new Map(
    files.map((file) => [basename(file.testFile, ".test.tsx"), file])
  );
}

const calibrationBands = {
  gold: { min: 100, grades: ["A"] },
  "fire-event": { min: 80, max: 88, grades: ["B"], blocker: false },
  "regex-matchers": { min: 80, max: 88, grades: ["B"], blocker: false },
  "loose-payload": { min: 80, max: 88, grades: ["B"], blocker: false },
  "class-assertions": { min: 80, max: 88, grades: ["B"], blocker: false },
  "dom-traversal": { max: 79, grades: ["C", "D", "F"], blocker: true },
  "stacked-weak-assertions": { max: 79 },
  "no-assertions": { grades: ["F"] },
  "fire-event-single": { min: 90, grades: ["A"] },
  "dom-traversal-single": { min: 90, grades: ["B"], blocker: true },
  "negative-path-mock": { min: 95 },
  "unverified-block": { min: 86, max: 90, grades: ["B"] },
  "multi-issue": { grades: ["D", "F"] },
  "absence-assertion": { min: 95 },
  "exact-text-presence": { min: 82, max: 88, grades: ["B"] },
  "static-render-single": { min: 90 },
  "mock-call-only": { max: 79 },
  "realistic-mixed": { min: 60, max: 78 },
};

function checkCalibrationBand(scores, name) {
  const { min = 0, max = 100, grades, blocker } = calibrationBands[name];
  const fixture = scores.get(name);
  if (!fixture) return [`${name} missing`];
  const { overall, grade, reasons } = fixture;
  const blockers = reasons.filter(
    ({ impact, severity }) => impact === "negative" && severity === "blocker"
  );
  if (
    overall < min ||
    overall > max ||
    (grades && !grades.includes(grade)) ||
    (blocker === false && blockers.length > 0) ||
    (blocker === true &&
      !blockers.some(({ code }) => code === "layout-coupled-selectors"))
  )
    return [
      `${name} ${overall}/${grade} outside ${min}–${max} ${grades?.join("/") ?? ""} (blockers: ${blockers.map(({ code }) => code).join(", ") || "none"})`,
    ];
  return [];
}

check("1.1", "Single overall score", async ({ projectRoot }) => {
  const scores = await gradeRubricFixtures(projectRoot);
  const gold = scores.get("gold");
  if (!gold)
    return { pass: false, detail: "The golden fixture was unavailable" };
  const { queries, assertions, structure, boundaries } = gold.dimensions;
  const computed = Math.round(
    queries * 0.25 + assertions * 0.3 + structure * 0.2 + boundaries * 0.25
  );
  const goldCode = await readFile(
    new URL("gold.test.tsx", rubricFixtures),
    "utf8"
  );
  const internalGold = scoreTestQuality(goldCode, {
    queryEvidencePolicy: "code-only",
  });
  const gradeLadders = [];
  let gradeDefinitions = 0;
  const src = fileURLToPath(new URL("../src", import.meta.url));
  for await (const file of runtimeSourceFiles(src)) {
    const source = await readFile(file, "utf8");
    gradeDefinitions += (source.match(/\bfunction toGrade\(/gu) ?? []).length;
    if (/\btotal >= (?:90|80|70|60)\b/u.test(source)) gradeLadders.push(file);
  }
  const bandFailures = Object.keys(calibrationBands).flatMap((name) =>
    checkCalibrationBand(scores, name)
  );
  return {
    pass:
      scores.size === 19 &&
      gold.grade === "A" &&
      gold.overall === computed &&
      internalGold.overall === computed &&
      internalGold.grade === "A" &&
      Object.keys(gold.dimensions).length === 4 &&
      Object.keys(internalGold.rubricDimensions).length === 4 &&
      gradeDefinitions === 1 &&
      gradeLadders.length === 1 &&
      gradeLadders[0] === join(src, "core", "score-utils.ts") &&
      bandFailures.length === 0,
    detail: `Gold ${gold.overall}/${gold.grade}, recomputed ${computed}, threshold definitions ${gradeDefinitions}, band failures ${bandFailures.join(", ") || "none"}`,
  };
});

check("1.5", "Every deduction has a reason", async ({ projectRoot }) => {
  await cp(rubricFixtures, join(projectRoot, "rubric"), { recursive: true });
  const { stdout } = await runCli(
    projectRoot,
    "grade",
    "--all",
    "--no-write",
    "--format",
    "json"
  );
  const { files } = gradeResultSchema.parse(JSON.parse(stdout));
  if (files.length !== 21)
    return {
      pass: false,
      detail: `Expected twenty-one graded RTL fixtures, received ${files.length}`,
    };

  for (const file of files) {
    const negative = file.reasons.filter(
      (reason) => reason.impact === "negative"
    );
    if (file.overall < 90 && !negative.some(({ weight }) => weight > 0))
      return {
        pass: false,
        detail: `${file.testFile} scored below 90 without a negative reason`,
      };
    for (const [dimension, value] of Object.entries(file.dimensions)) {
      const loss = negative
        .filter((reason) => reason.dimension === dimension)
        .reduce((sum, reason) => sum + reason.weight, 0);
      if (
        Math.abs(100 - value - loss) > 0.051 ||
        value !== Math.round(value * 10) / 10
      )
        return {
          pass: false,
          detail: `${file.testFile} has an unexplained ${dimension} deduction`,
        };
    }
  }
  const { stdout: suite } = await run(
    process.execPath,
    [
      join(repoRoot, "node_modules/vitest/vitest.mjs"),
      "run",
      "src/core/tests/rubric-points.test.ts",
      "--reporter=json",
    ],
    { cwd: repoRoot }
  );
  const tests = JSON.parse(suite);
  return {
    pass: tests.numPassedTests === 22 && tests.numTotalTests === 22,
    detail:
      "The rubric deduction invariant suite must cover all twenty-two test fixtures",
  };
});

async function gradeAcrossCopies(projectRoot, directory, testFile) {
  const otherRoot = join(directory, "relocated");
  await copySampleApp(otherRoot);
  await cp(join(projectRoot, ".taro"), join(otherRoot, ".taro"), {
    recursive: true,
  });
  return Promise.all([
    runCli(projectRoot, "__grade", testFile).then(parseSingleScore),
    runCli(otherRoot, "__grade", testFile).then(parseSingleScore),
  ]);
}

check("1.2", "No Recorder penalty", async () => {
  const { gold } = await scoreRubricFixtures();
  const note = gold.reasons.find(
    ({ code }) => code === "code-only-query-scoring"
  );
  const isBlocker = gold.blockers.some((blocker) =>
    blocker.includes("Recorder query evidence")
  );
  return {
    pass:
      gold.evidence === "code-only" &&
      note?.impact === "neutral" &&
      note.weight === 0 &&
      note.severity === "info" &&
      !isBlocker,
    detail: `Evidence ${gold.evidence}, note ${JSON.stringify(note)}, Recorder blocker ${isBlocker}`,
  };
});

check(
  "BETA1-1",
  "One deduction per canonical finding",
  async ({ projectRoot }) => {
    const scores = await gradeRubricFixtures(projectRoot);
    const files = [...scores.values()];
    const titles = Object.values(REASON_CATALOG).map(({ title }) => title);
    const repeated = files.filter(({ reasons }) => {
      const negative = reasons.filter(({ impact }) => impact === "negative");
      const labels = negative.map(({ code }) => REASON_CATALOG[code]?.title);
      return labels.length !== new Set(labels).size;
    });
    const regex = files.find(
      ({ testFile }) => basename(testFile) === "regex-matchers.test.tsx"
    );
    const regexDeductions = regex?.reasons.filter(
      ({ impact }) => impact === "negative"
    );
    return {
      pass:
        titles.length === new Set(titles).size &&
        repeated.length === 0 &&
        regexDeductions?.length === 1 &&
        regexDeductions[0].code === "regex-text-matcher" &&
        checkCalibrationBand(scores, "regex-matchers").length === 0,
      detail: `Regex deductions: ${JSON.stringify(regexDeductions)}. Files with repeated titles: ${repeated.map(({ testFile }) => testFile).join(", ")}`,
    };
  }
);

check("BETA1-2", "Stable semantic boundary codes", async ({ projectRoot }) => {
  const folder = join(projectRoot, "boundary");
  await mkdir(folder);
  const testCode = (component) => `
    import { render, screen } from "@testing-library/react";
    import { expect, it, vi } from "vitest";
    vi.mock("./data", () => ({ useSaveMutation: vi.fn() }));
    it("renders the status", () => {
      render(<${component} />);
      screen.getByRole("button");
      expect(screen.getByRole("heading")).toHaveTextContent("Status");
    });
  `;
  await Promise.all([
    writeFile(join(folder, "leaf.test.tsx"), testCode("LeafForm")),
    writeFile(join(folder, "standalone.test.tsx"), testCode("Status")),
  ]);
  const { stdout } = await runCli(
    projectRoot,
    "grade",
    "boundary",
    "--format",
    "json",
    "--no-write"
  );
  const { files } = gradeResultSchema.parse(JSON.parse(stdout));
  const codes = files.flatMap(({ reasons }) => reasons.map(({ code }) => code));
  const leaf = files.find(
    ({ testFile }) => basename(testFile) === "leaf.test.tsx"
  );
  const standalone = files.find(
    ({ testFile }) => basename(testFile) === "standalone.test.tsx"
  );
  const has = (file, code) =>
    file?.reasons.some((reason) => reason.code === code);
  return {
    pass:
      has(leaf, "inline-hook-mock") &&
      has(standalone, "inline-hook-mock") &&
      has(leaf, "leaf-render-boundary") &&
      !has(standalone, "leaf-render-boundary") &&
      codes.every((code) => !/-\d+$/u.test(code) && REASON_CATALOG[code]?.fix),
    detail: `Expected stable, catalogued boundary reasons. Emitted: ${codes.join(", ")}`,
  };
});

check("BETA1-3", "Overlap cap for weak assertions", async ({ projectRoot }) => {
  const scores = await gradeRubricFixtures(projectRoot);
  const mixed = scores.get("stacked-weak-assertions");
  const negative =
    mixed?.reasons.filter(({ impact }) => impact === "negative") ?? [];
  const codes = negative.map(({ code }) => code).sort();
  const loss = negative.reduce((sum, { weight }) => sum + weight, 0);
  const expected = [
    "presence-only-assertions",
    "visibility-assertions-only",
    "weak-assertions-only",
  ];
  const bandFailures = checkCalibrationBand(scores, "stacked-weak-assertions");
  return {
    pass:
      mixed &&
      bandFailures.length === 0 &&
      codes.join() === expected.join() &&
      negative.every(
        ({ dimension, weight }) => dimension === "assertions" && weight > 0
      ) &&
      Math.abs(loss - 56 * 1.25) < 0.001 &&
      Math.abs(100 - mixed.dimensions.assertions - loss) <= 0.051,
    detail: `Mixed score ${mixed?.overall}/${mixed?.grade}, assertions loss ${loss}, reasons ${codes.join(", ")}, band failures ${bandFailures.join(", ") || "none"}`,
  };
});

check(
  "BETA1-5",
  "Scenario assertions and scoped deductions",
  async ({ projectRoot }) => {
    const scores = await gradeRubricFixtures(projectRoot);
    const reason = (file, code) =>
      file?.reasons.find(
        (finding) => finding.code === code && finding.impact === "negative"
      );
    const unverified = "unverified-scenario";
    const generic = "generic-mock-call-assertions";
    const mock = scores.get("negative-path-mock");
    const partial = scores.get("unverified-block");
    const none = scores.get("no-assertions");
    const conflicts = [];
    for (const [name, file] of scores) {
      if (!reason(file, unverified) || !reason(file, generic)) continue;
      const code = await readFile(
        new URL(`${name}.test.tsx`, rubricFixtures),
        "utf8"
      );
      const blocks = analyzeTestCode(code);
      if (
        blocks.genericMockOnlyTestCount === 0 ||
        blocks.unverifiedScenarioCount === 0
      )
        conflicts.push(name);
    }

    const probe = join(projectRoot, "mixed-scenarios.test.tsx");
    await writeFile(
      probe,
      `
    import { render } from "@testing-library/react";
    import { expect, it } from "vitest";
    it("checks a collaborator", () => {
      render(<Form />);
      expect(save).toHaveBeenCalledTimes(1);
    });
    it("uses an unclassified matcher", () => {
      render(<Form />);
      expect(status).toMatchCustomState();
    });
    it("checks the outcome", () => {
      render(<Form />);
      expect(status).toHaveTextContent("Saved");
    });
  `
    );
    const { stdout } = await runCli(
      projectRoot,
      "grade",
      basename(probe),
      "--format",
      "json",
      "--no-write"
    );
    const [mixed] = gradeResultSchema.parse(JSON.parse(stdout)).files;
    const isOneOfThree = (finding) =>
      finding?.message.includes("1 of 3 test blocks");

    return {
      pass:
        mock?.overall >= 95 &&
        !reason(mock, unverified) &&
        !mock.reasons.some(
          ({ dimension, impact }) =>
            dimension === "assertions" && impact === "negative"
        ) &&
        partial?.overall >= 86 &&
        partial.overall <= 90 &&
        partial.grade === "B" &&
        isOneOfThree(reason(partial, unverified)) &&
        Math.abs(reason(partial, unverified)?.weight - 160 / 3) < 0.001 &&
        !reason(partial, generic) &&
        none?.grade === "F" &&
        partial.overall > none.overall &&
        conflicts.length === 0 &&
        isOneOfThree(reason(mixed, generic)) &&
        isOneOfThree(reason(mixed, unverified)),
      detail: `Mock ${mock?.overall}/${mock?.grade}, partial ${partial?.overall}/${partial?.grade}, no assertions ${none?.overall}/${none?.grade}, mixed findings ${JSON.stringify(mixed?.reasons.filter(({ code }) => code === generic || code === unverified))}, conflicts ${conflicts.join(", ") || "none"}`,
    };
  }
);

check(
  "BETA1-6",
  "Advisory deductions reflect affected share",
  async ({ projectRoot }) => {
    const scores = await gradeRubricFixtures(projectRoot);
    const pairs = [
      [
        "fire-event",
        "fire-event-usage",
        "1 of 6 interactions",
        "4 of 4 interactions",
      ],
      [
        "dom-traversal",
        "layout-coupled-selectors",
        "1 of 7 queries",
        "3 of 7 queries",
      ],
    ];
    const failures = pairs.flatMap(([name, code, singleShare, suiteShare]) => {
      const full = scores.get(name);
      const single = scores.get(`${name}-single`);
      const find = (file) =>
        file?.reasons.find(
          (reason) => reason.code === code && reason.impact === "negative"
        );
      const singleReason = find(single);
      const fullReason = find(full);
      return single?.overall - full?.overall >= 5 &&
        singleReason?.message.includes(singleShare) &&
        fullReason?.message.includes(suiteShare) &&
        singleReason.weight > 0 &&
        singleReason.weight < fullReason.weight
        ? []
        : [
            `${name} ${full?.overall} → ${single?.overall}, ${fullReason?.message} ${singleReason?.message}`,
          ];
    });
    return { pass: failures.length === 0, detail: failures.join(" | ") };
  }
);

check(
  "BETA1-7",
  "Specific outcomes and mixed-file calibration",
  async ({ projectRoot }) => {
    const scores = await gradeRubricFixtures(projectRoot);
    const failures = [
      "absence-assertion",
      "exact-text-presence",
      "static-render-single",
      "mock-call-only",
      "realistic-mixed",
      "dom-traversal-single",
      "negative-path-mock",
    ].flatMap((name) => checkCalibrationBand(scores, name));
    const negatives = (name) =>
      scores.get(name)?.reasons.filter(({ impact }) => impact === "negative") ??
      [];
    const weakCodes = new Set([
      "weak-assertions-only",
      "presence-only-assertions",
      "visibility-assertions-only",
    ]);
    const weakReasons = (name) =>
      negatives(name).filter(({ code }) => weakCodes.has(code));
    const reasonsFor = (name, code) =>
      negatives(name).find((reason) => reason.code === code);
    if (
      weakReasons("absence-assertion").length ||
      weakReasons("exact-text-presence").length ||
      weakReasons("static-render-single").length
    )
      failures.push("An exact-text outcome was counted as weak");
    if (
      negatives("absence-assertion").some(
        ({ dimension }) => dimension === "assertions"
      )
    )
      failures.push("The exact absence fixture lost assertion points");

    const staticCode = "static-render-assertions";
    const exactStatic = scores.get("exact-text-presence");
    const singleStatic = scores.get("static-render-single");
    const exactStaticReason = reasonsFor("exact-text-presence", staticCode);
    const singleStaticReason = reasonsFor("static-render-single", staticCode);
    if (
      !exactStatic ||
      !singleStatic ||
      singleStatic.overall - exactStatic.overall < 5 ||
      exactStaticReason?.dimension !== "assertions" ||
      exactStaticReason.severity !== "advisory" ||
      exactStaticReason.weight !== 50 ||
      !exactStaticReason.message.includes("2 of 2 test blocks") ||
      singleStaticReason?.dimension !== "assertions" ||
      Math.abs(singleStaticReason.weight - 100 / 3) > 0.001 ||
      !singleStaticReason.message.includes("1 of 3 test blocks")
    )
      failures.push(
        `Static-only score ${exactStatic?.overall}, static single ${singleStatic?.overall}, deductions ${exactStaticReason?.weight} and ${singleStaticReason?.weight}`
      );

    const probe = "static-and-weak.test.tsx";
    await writeFile(
      join(projectRoot, probe),
      `
      import { render, screen, waitFor } from "@testing-library/react";
      import { expect, it } from "vitest";
      it("checks only the first render", () => {
        render(<Notice />);
        expect(screen.getByText("Saved")).toBeVisible();
      });
      it("checks an unnamed role", () => {
        render(<Notice />);
        expect(screen.getByRole("status")).toBeInTheDocument();
      });
      it("waits for the saved notice", async () => {
        render(<Notice />);
        await waitFor(() => expect(screen.getByText("Saved")).toBeVisible());
      });
    `
    );
    const { stdout } = await runCli(
      projectRoot,
      "grade",
      probe,
      "--format",
      "json",
      "--no-write"
    );
    const [separateBlocks] = gradeResultSchema.parse(JSON.parse(stdout)).files;
    const probeReasons =
      separateBlocks?.reasons.filter(
        ({ code, impact }) =>
          impact === "negative" && (code === staticCode || weakCodes.has(code))
      ) ?? [];
    if (
      probeReasons.length !== 3 ||
      [staticCode, "weak-assertions-only", "presence-only-assertions"].some(
        (code) =>
          !probeReasons.some(
            (finding) =>
              finding.code === code &&
              finding.message.includes("1 of 3 test blocks")
          )
      )
    )
      failures.push(
        `Static and weak deductions must count different blocks. Emitted ${JSON.stringify(probeReasons)}`
      );

    if (
      negatives("negative-path-mock").some(
        ({ dimension }) => dimension === "assertions"
      )
    )
      failures.push("The negative mock-path fixture lost assertion points");

    const singleDom = scores.get("dom-traversal-single");
    const fullDom = scores.get("dom-traversal");
    const singleDomReason = reasonsFor(
      "dom-traversal-single",
      "layout-coupled-selectors"
    );
    const fullDomReason = reasonsFor(
      "dom-traversal",
      "layout-coupled-selectors"
    );
    if (
      !singleDom?.requiresReview ||
      !fullDom ||
      singleDom.overall - fullDom.overall < 5 ||
      !singleDomReason ||
      !fullDomReason ||
      Math.abs(singleDomReason.weight - fullDomReason.weight / 3) > 0.001
    )
      failures.push(
        `Traversal single ${singleDom?.overall}, all ${fullDom?.overall}, single weight ${singleDomReason?.weight}, review ${singleDom?.requiresReview}`
      );

    const presence = scores.get("presence-only");
    const stacked = scores.get("stacked-weak-assertions");
    const presenceWeakReasons = weakReasons("presence-only");
    if (
      !presence ||
      !stacked ||
      presence.overall < stacked.overall ||
      !hasTraceableDimensions(presence.dimensions, presence.reasons) ||
      presenceWeakReasons.length !== weakCodes.size ||
      presenceWeakReasons.some(
        ({ message }) => !message.includes("1 of 2 test blocks")
      )
    )
      failures.push(
        `Presence ${presence?.overall}, stacked ${stacked?.overall}, weak scope ${presenceWeakReasons.map(({ message }) => message).join(" ")}`
      );

    const mockOnlyReason = reasonsFor(
      "mock-call-only",
      "generic-mock-call-assertions"
    );
    if (
      !mockOnlyReason ||
      mockOnlyReason.weight < 70 ||
      negatives("mock-call-only").length !== 1
    )
      failures.push(
        `Mock-call-only generic deduction ${mockOnlyReason?.weight}`
      );
    const mixed = scores.get("realistic-mixed");
    const noAssertions = scores.get("no-assertions");
    if (!mixed || !noAssertions || mixed.overall - noAssertions.overall < 8)
      failures.push(
        `Realistic mixed ${mixed?.overall}, no assertions ${noAssertions?.overall}`
      );
    return { pass: failures.length === 0, detail: failures.join(" | ") };
  }
);

// CLI JSON fixture grades from 95fc13c, before blockers could cap the letter.
const blockerCapBaseline = [
  ["absence-assertion", 100, "A"],
  ["class-assertions", 87, "B"],
  ["dom-traversal-single", 93, "A"],
  ["dom-traversal", 79, "C"],
  ["exact-text-presence", 85, "B"],
  ["fire-event-single", 96, "A"],
  ["fire-event", 88, "B"],
  ["gold", 100, "A"],
  ["loose-payload", 88, "B"],
  ["mock-call-only", 76, "C"],
  ["multi-issue", 44, "F"],
  ["negative-path-mock", 100, "A"],
  ["no-assertions", 54, "F"],
  ["presence-only", 79, "C"],
  ["realistic-mixed", 74, "C"],
  ["regex-matchers", 88, "B"],
  ["stacked-weak-assertions", 79, "C"],
  ["static-render-single", 90, "A"],
  ["unverified-block", 89, "B"],
  ["Form", 76, "C"],
  ["Greeting", 100, "A"],
];

check(
  "BETA1-8",
  "Blockers cap the letter without changing scores",
  async ({ projectRoot, directory }) => {
    await cp(rubricFixtures, join(projectRoot, "rubric"), { recursive: true });
    const { stdout } = await runCli(
      projectRoot,
      "grade",
      "--all",
      "--no-write",
      "--format",
      "json"
    );
    const { files } = gradeResultSchema.parse(JSON.parse(stdout));
    const scores = new Map(
      files.map((file) => [basename(file.testFile, ".test.tsx"), file])
    );
    const cappedFixture = "dom-traversal-single";
    const capCode = "layout-coupled-selectors";
    const failures = blockerCapBaseline.flatMap(
      ([name, overall, previousGrade]) => {
        const result = scores.get(name);
        const grade = name === cappedFixture ? "B" : previousGrade;
        const gradeCappedBy = name === cappedFixture ? capCode : undefined;
        return result?.overall === overall &&
          result.grade === grade &&
          result.gradeCappedBy === gradeCappedBy
          ? []
          : [
              `${name} expected ${overall}/${grade} ${gradeCappedBy ?? ""}, received ${result?.overall}/${result?.grade} ${result?.gradeCappedBy ?? ""}`,
            ];
      }
    );
    const uncapped = files.filter(
      (file) =>
        file.grade === "A" &&
        file.reasons.some(
          ({ impact, severity }) =>
            impact === "negative" && severity === "blocker"
        )
    );
    if (uncapped.length)
      failures.push(
        `Grade A with blockers in ${uncapped.map(({ testFile }) => testFile).join(", ")}`
      );
    if (
      files.length !== blockerCapBaseline.length ||
      scores.size !== files.length
    )
      failures.push(
        `Expected ${blockerCapBaseline.length} distinct fixture results, got ${scores.size}`
      );
    if (failures.length) return { pass: false, detail: failures.join(" | ") };

    const file = scores.get(cappedFixture);
    const testFile = `rubric/${cappedFixture}.test.tsx`;
    const gradeLabel = `B (capped: ${REASON_CATALOG[capCode].title})`;
    const scoreLabel = `${file.overall} ${gradeLabel}`;
    const text = await runCli(
      projectRoot,
      "grade",
      testFile,
      "--min-score",
      String(file.overall)
    );
    const markdown = await runCli(
      projectRoot,
      "grade",
      testFile,
      "--no-write",
      "--format",
      "markdown"
    );
    const snapshot = JSON.parse(
      (
        await readFile(
          join(projectRoot, ".taro", "grades", "snapshots.jsonl"),
          "utf8"
        )
      ).trim()
    );
    const { output, data } = await exportReport(projectRoot, directory);
    if (
      !text.stdout.includes(scoreLabel) ||
      !markdown.stdout.includes(`| ${scoreLabel} |`) ||
      snapshot.grade !== "B" ||
      snapshot.gradeCappedBy !== capCode ||
      data.files[0]?.grade !== "B" ||
      data.files[0]?.gradeCappedBy !== capCode ||
      data.summary.gradeCounts.A !== 0 ||
      data.summary.gradeCounts.B !== 1
    )
      return {
        pass: false,
        detail:
          "The cap was missing from text, the PR comment, snapshots, or the report",
      };

    await visitReport(
      output,
      async (page) => {
        await page
          .getByRole("cell", { name: gradeLabel, exact: true })
          .waitFor();
        await page.getByRole("button", { name: testFile, exact: true }).click();
        await page
          .getByRole("region", { name: "File details" })
          .getByText(scoreLabel, { exact: true })
          .waitFor();
      },
      { hash: "#screen-files" }
    );
    return {
      pass: true,
      detail: `All ${files.length} scores unchanged. ${scoreLabel}`,
    };
  }
);

check("BUG-R1", "Relative paths and portable scores", async (context) => {
  const { directory, projectRoot } = context;
  const sourceFile = "src/components/Greeting.tsx";
  const testFile = "src/components/tests/Greeting.test.tsx";
  const code = await readFile(join(projectRoot, testFile), "utf8");
  await appendGeneratedTestRecord(projectRoot, {
    packagePath: ".",
    testFile: join(projectRoot, testFile),
    recordingFile: join(projectRoot, sourceFile),
    scoreResult: scoreTestQuality(code),
  });

  const stateDirectory = join(projectRoot, ".taro");
  const absolutePathFile = await findAbsoluteStatePath(stateDirectory, [
    directory,
    homedir(),
  ]);
  if (absolutePathFile) {
    return {
      pass: false,
      detail: `Absolute path found in ${absolutePathFile}`,
    };
  }
  const row = JSON.parse(
    await readFile(join(stateDirectory, "grades", "files.jsonl"), "utf8")
  );
  if (row.source.path !== sourceFile) {
    return { pass: false, detail: "Package-relative source was not retained" };
  }

  const [original, relocated] = await gradeAcrossCopies(
    projectRoot,
    directory,
    testFile
  );
  return {
    pass: original !== undefined && original === relocated,
    detail: `Original score: ${original}, relocated score: ${relocated}`,
  };
});

check(
  "2.1",
  "Grade history separate from scan cache",
  async ({ projectRoot }) => {
    const testFile = "src/components/tests/Greeting.test.tsx";
    const git = (...args) => run("git", args, { cwd: projectRoot });
    const read = (file) => readFile(join(projectRoot, ".taro", file), "utf8");
    await git("init", "--quiet");
    await runCli(projectRoot, "__init");
    const initialScore = parseSingleScore(
      await runCli(projectRoot, "__grade", testFile)
    );
    const [files, snapshots, manifest, profile, legacyState] =
      await Promise.all([
        read("grades/files.jsonl"),
        read("grades/snapshots.jsonl"),
        read("manifest.json"),
        read("profile/packages.json"),
        read("state.json").catch((error) =>
          error.code === "ENOENT" ? null : Promise.reject(error)
        ),
      ]);
    if (
      !initialScore ||
      !files ||
      !snapshots ||
      !manifest ||
      !profile ||
      legacyState !== null
    ) {
      return {
        pass: false,
        detail: "Unexpected split store layout after init and grade",
      };
    }
    await git("check-ignore", ".taro/cache/scan/_root/conventions.json");
    const gradesIgnored = await git(
      "check-ignore",
      ".taro/grades/snapshots.jsonl"
    ).then(
      () => true,
      (error) => (error.code === 1 ? false : Promise.reject(error))
    );
    if (gradesIgnored)
      return { pass: false, detail: "Grade history was ignored" };
    await git("add", "--", ".");
    await git(
      "-c",
      "user.name=Taro audit",
      "-c",
      "user.email=audit@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "Snapshot audit fixture"
    );
    await runCli(projectRoot, "__grade", testFile);
    const { stdout } = await git("status", "--porcelain", ".taro");
    const expected = [
      "M .taro/grades/snapshots.jsonl",
      "M .taro/manifest.json",
    ];
    if (
      stdout
        .trim()
        .split("\n")
        .map((line) => line.trim())
        .join("\n") !== expected.join("\n")
    ) {
      return {
        pass: false,
        detail: `Unexpected files changed after a second grade: ${stdout.trim()}`,
      };
    }
    await rm(join(projectRoot, ".taro", "cache"), { recursive: true });
    const withoutCache = parseSingleScore(
      await runCli(projectRoot, "__grade", testFile)
    );
    const scanRebuilt = await read("cache/scan/_root/conventions.json").then(
      () => true,
      (error) => (error.code === "ENOENT" ? false : Promise.reject(error))
    );
    return {
      pass: initialScore === withoutCache && !scanRebuilt,
      detail: `With cache ${initialScore}, without cache ${withoutCache}, scan rebuilt ${scanRebuilt}`,
    };
  }
);

check(
  "BUG-R16",
  "CLI version matches package version",
  async ({ projectRoot }) => {
    const { version } = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8")
    );
    const result = await run(process.execPath, [cli, "--version"], {
      cwd: projectRoot,
    });
    const actual = result.stdout.trim();
    return {
      pass: actual === version,
      detail: `Expected ${version}, got ${actual}`,
    };
  }
);

check("2.2", "Package-relative paths", async ({ projectRoot, directory }) => {
  await runCli(projectRoot, "__init");
  const testFile = "src/components/tests/Greeting.test.tsx";
  const sourceFile = "src/components/Greeting.tsx";
  const code = await readFile(join(projectRoot, testFile), "utf8");
  const scoreResult = scoreTestQuality(code);
  await appendGeneratedTestRecord(projectRoot, {
    packagePath: ".",
    testFile: join(projectRoot, testFile),
    source: { kind: "component", path: join(projectRoot, sourceFile) },
    scoreResult,
  });
  await appendGeneratedTestRecord(projectRoot, {
    packagePath: ".",
    testFile: "src/components/tests/Form.test.tsx",
    source: { kind: "recording", path: join(directory, "outside.js") },
    scoreResult,
  });
  const state = join(projectRoot, ".taro");
  const rows = (await readFile(join(state, "grades", "files.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const greeting = rows.find((row) => row.testFile === testFile);
  const form = rows.find((row) => row.testFile.endsWith("/Form.test.tsx"));
  if (
    greeting?.source.kind !== "component" ||
    greeting.source.path !== sourceFile ||
    form?.source.kind !== "none" ||
    form.source.path !== null
  ) {
    return {
      pass: false,
      detail: "Stored source kinds or package-relative paths were incorrect",
    };
  }
  const [original, relocated] = await gradeAcrossCopies(
    projectRoot,
    directory,
    testFile
  );
  const absolutePathFile = await findAbsoluteStatePath(state, [
    directory,
    homedir(),
  ]);
  if (absolutePathFile)
    return {
      pass: false,
      detail: `Absolute path found in ${absolutePathFile}`,
    };
  return {
    pass: original !== undefined && original === relocated,
    detail: `Original score: ${original}, relocated score: ${relocated}`,
  };
});

check(
  "2.3",
  "Automatic state migration with backup",
  async ({ projectRoot, directory }) => {
    const legacy = await readFile(
      new URL(
        "../tests/fixtures/state/v2-absolute-paths.json",
        import.meta.url
      ),
      "utf8"
    );
    const testFile = "src/components/tests/Greeting.test.tsx";
    const oldStateName = ".taro/state.json";
    await mkdir(join(projectRoot, ".taro"));
    await writeFile(join(projectRoot, oldStateName), legacy);
    const dryRun = await runCli(projectRoot, "migrate", "--dry-run");
    const dryRunFiles = await readdir(join(projectRoot, ".taro"));
    if (
      !dryRun.stdout.includes("2 files, 4 snapshots, 2 paths repaired") ||
      dryRunFiles.length !== 1 ||
      dryRunFiles[0] !== "state.json"
    ) {
      return {
        pass: false,
        detail: "Dry-run counts or read-only behavior were incorrect",
      };
    }
    await runCli(projectRoot, "__grade", testFile);
    const stateDir = join(projectRoot, ".taro");
    const manifest = JSON.parse(
      await readFile(join(stateDir, "manifest.json"), "utf8")
    );
    const backup = await readdir(join(stateDir, "backup"));
    const legacyStillExists = (await readdir(stateDir)).includes("state.json");
    const snapshots = (
      await readFile(join(stateDir, "grades", "snapshots.jsonl"), "utf8")
    )
      .trim()
      .split("\n");
    if (
      manifest.schemaVersion !== 3 ||
      backup.length !== 1 ||
      legacyStillExists ||
      snapshots.length !== JSON.parse(legacy).generatedTests.length + 1
    ) {
      return {
        pass: false,
        detail:
          "Migrated manifest, backup, state removal, or snapshot count was incorrect",
      };
    }
    const leak = await findAbsoluteStatePath(stateDir, [directory, homedir()]);
    if (leak)
      return {
        pass: false,
        detail: `Migrated state contains an absolute path in ${leak}`,
      };

    const failingRoot = join(directory, "blocked-app");
    await copySampleApp(failingRoot);
    await mkdir(join(failingRoot, ".taro"));
    await writeFile(join(failingRoot, oldStateName), legacy);
    await writeFile(join(failingRoot, ".taro", "grades"), "blocked", {
      mode: 0o444,
    });
    let code = 0;
    try {
      await runCli(failingRoot, "__grade", testFile);
    } catch (error) {
      code = error.code;
    }
    const unaffected = await readFile(join(failingRoot, oldStateName), "utf8");
    const failedNames = await readdir(join(failingRoot, ".taro"));
    return {
      pass:
        code === 2 &&
        unaffected === legacy &&
        !failedNames.includes("manifest.json") &&
        !failedNames.some((name) => name.startsWith(".migration-")),
      detail: `Failure code ${code}; original preserved ${unaffected === legacy}; artifacts ${failedNames.join(", ")}`,
    };
  }
);

check("1.3", "Selective review flag", async () => {
  const scores = await scoreRubricFixtures();
  const flags = new Set(
    Object.values(scores).map((score) => score.requiresReview)
  );
  const blocker = requiresReview({
    overall: 95,
    reasons: [{ impact: "negative", severity: "blocker" }],
  });
  const advisory = requiresReview({
    overall: 72,
    reasons: [{ impact: "negative", severity: "advisory" }],
  });
  return {
    pass:
      scores.gold.requiresReview === false &&
      scores["no-assertions"].requiresReview === true &&
      flags.size === 2 &&
      blocker &&
      !advisory,
    detail: `Gold review ${scores.gold.requiresReview}, no-assertions review ${scores["no-assertions"].requiresReview}, blocker ${blocker}, advisory ${advisory}`,
  };
});

check("1.4", "Rubric version in score history", async ({ projectRoot }) => {
  const stateDir = join(projectRoot, ".taro");
  await mkdir(stateDir);
  await cp(
    new URL("../tests/fixtures/state/v2-absolute-paths.json", import.meta.url),
    join(stateDir, "state.json")
  );
  const result = await runCli(
    projectRoot,
    "__grade",
    "src/components/tests/Greeting.test.tsx"
  );
  const files = (
    await readFile(join(stateDir, "grades", "files.jsonl"), "utf8")
  )
    .trim()
    .split("\n")
    .map(JSON.parse);
  const greeting = files.find((row) =>
    row.testFile.endsWith("/Greeting.test.tsx")
  );
  const snapshotPath = join(stateDir, "grades", "snapshots.jsonl");
  const snapshots = (await readFile(snapshotPath, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  const versions = new Set(
    snapshots
      .filter((row) => row.fileId === greeting?.fileId)
      .map((row) => row.rubricVersion)
  );
  const output = result.stdout + result.stderr;
  await writeFile(
    snapshotPath,
    snapshots
      .map((snapshot) =>
        JSON.stringify({
          ...snapshot,
          rubricVersion:
            snapshot.rubricVersion === 3 ? 2 : snapshot.rubricVersion,
        })
      )
      .join("\n") + "\n"
  );
  const previous = await runCli(
    projectRoot,
    "grade",
    greeting.testFile,
    "--no-write"
  );
  return {
    pass:
      versions.has(1) &&
      versions.has(3) &&
      output.includes("rubric changed (v1 to v3), delta not comparable") &&
      previous.stdout.includes(
        "rubric changed (v2 to v3), delta not comparable"
      ) &&
      !output.includes("Delta:"),
    detail: `Known rubric versions: ${[...versions].join(", ")}. Output: ${output}\n${previous.stdout}`,
  };
});

check("3.3", "Exclude files from grading", async ({ projectRoot }) => {
  const stateDir = join(projectRoot, ".taro");
  await mkdir(stateDir);
  await writeFile(
    join(stateDir, "overrides.json"),
    JSON.stringify({
      grade: { ignore: ["src/components/tests/Form.test.tsx"] },
    })
  );
  const result = await runCli(
    projectRoot,
    "grade",
    "--all",
    "--format",
    "json"
  );
  const output = JSON.parse(result.stdout);
  const files = output.files.map(({ testFile }) => testFile);
  return {
    pass:
      files.length === 1 &&
      files[0] === "src/components/tests/Greeting.test.tsx",
    detail: `Unexpected graded files: ${files.join(", ")}`,
  };
});

check("3.1", "Grade the whole suite", async ({ projectRoot, directory }) => {
  await runCli(
    projectRoot,
    "grade",
    "--all",
    "--format",
    "json",
    "--output",
    "out.json"
  );
  const first = JSON.parse(
    await readFile(join(projectRoot, "out.json"), "utf8")
  );
  const gradeDir = join(projectRoot, ".taro", "grades");
  const fileRows = (await readFile(join(gradeDir, "files.jsonl"), "utf8"))
    .trim()
    .split("\n");
  const history = await readFile(join(gradeDir, "snapshots.jsonl"), "utf8");
  const expected = [
    "src/components/tests/Form.test.tsx",
    "src/components/tests/Greeting.test.tsx",
  ];
  if (
    first.summary.graded !== 2 ||
    fileRows.length !== 2 ||
    JSON.stringify(first.files.map((file) => file.testFile)) !==
      JSON.stringify(expected)
  ) {
    return {
      pass: false,
      detail:
        "Discovered files or persisted rows did not match the two RTL tests",
    };
  }
  const second = JSON.parse(
    (await runCli(projectRoot, "grade", "--all", "--format", "json")).stdout
  );
  const unchanged =
    second.summary.unchanged === 2 &&
    second.files.every((file) => file.status === "unchanged");
  const unmodified =
    history === (await readFile(join(gradeDir, "snapshots.jsonl"), "utf8"));
  if (!unchanged || !unmodified)
    return {
      pass: false,
      detail: `Unchanged ${unchanged}, history intact ${unmodified}`,
    };
  const measured = await measureGradeBenchmark(join(directory, "performance"));
  const interrupted = join(directory, "resume");
  await prepareGradeBenchmark(interrupted);
  await interruptGradeDuringBenchmark(interrupted);
  const resumed = JSON.parse(
    (await runCli(interrupted, "grade", "--all", "--format", "json")).stdout
  );
  return {
    pass:
      measured.seconds < BENCHMARK_BUDGET_SECONDS &&
      resumed.summary.unchanged > 0 &&
      resumed.summary.unchanged < BENCHMARK_FILES &&
      resumed.summary.graded + resumed.summary.unchanged === BENCHMARK_FILES,
    detail: `Benchmark ${measured.seconds.toFixed(2)}s, resumed ${resumed.summary.unchanged} unchanged of ${BENCHMARK_FILES}`,
  };
});

const sampleFormTest = "src/components/tests/Form.test.tsx";

function useFireEvent(code) {
  return code
    .replace("{ render, screen }", "{ fireEvent, render, screen }")
    .replace('import userEvent from "@testing-library/user-event";\n', "")
    .replace("  const user = userEvent.setup();\n", "")
    .replace("return { user, ...renderResult };", "return renderResult;")
    .replace("    const { user } = setup(onSubmit);", "    setup(onSubmit);")
    .replace(
      'await user.type(screen.getByRole("textbox", { name: "Name" }), "Ada");',
      'fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Ada" } });'
    )
    .replace("await user.click(", "fireEvent.click(");
}

async function runCliWithStatus(root, ...args) {
  try {
    return { ...(await runCli(root, ...args)), code: 0 };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { stdout: error.stdout, stderr: error.stderr, code: error.code };
  }
}

check("3.2", "Score ratchet", async ({ projectRoot }) => {
  const form = join(projectRoot, sampleFormTest);
  const baselinePath = join(projectRoot, ".taro", "grades", "baseline.json");
  const baseline = async () => JSON.parse(await readFile(baselinePath, "utf8"));
  const formScore = (value) =>
    Object.values(value.entries).find(
      (entry) => entry.testFile === sampleFormTest
    )?.overall;
  const original = await readFile(form, "utf8");
  const missing = await runCliWithStatus(
    projectRoot,
    "grade",
    sampleFormTest,
    "--ratchet",
    "--no-write"
  );
  if (
    missing.code !== 2 ||
    !missing.stderr.includes(".taro/grades/baseline.json") ||
    !missing.stderr.includes("taro grade --all --update-baseline")
  )
    return {
      pass: false,
      detail: `Missing baseline exit ${missing.code}: ${missing.stderr}`,
    };

  const legacyPath = join(projectRoot, ".taro", "state.json");
  const legacy = await readFile(
    new URL("../tests/fixtures/state/v2-absolute-paths.json", import.meta.url)
  );
  await mkdir(join(projectRoot, ".taro"), { recursive: true });
  await writeFile(legacyPath, legacy);
  const legacyResults = await Promise.all([
    runCliWithStatus(
      projectRoot,
      "grade",
      sampleFormTest,
      "--no-write",
      "--ratchet"
    ),
    runCliWithStatus(
      projectRoot,
      "grade",
      sampleFormTest,
      "--no-write",
      "--min-score",
      "0"
    ),
    runCliWithStatus(projectRoot, "grade", sampleFormTest, "--no-write"),
  ]);
  const diagnostics = legacyResults.map(
    ({ stderr }) =>
      stderr.split("\n").filter((line) => line.includes("taro migrate")).length
  );
  if (
    legacyResults.map(({ code }) => code).join() !== "2,2,0" ||
    diagnostics.join() !== "1,1,1" ||
    !legacy.equals(await readFile(legacyPath)) ||
    (await readdir(join(projectRoot, ".taro"))).join() !== "state.json"
  )
    return {
      pass: false,
      detail: `Unexpected legacy-state exits or diagnostics: ${JSON.stringify(diagnostics)}`,
    };
  await rm(legacyPath);

  await runCli(projectRoot, "grade", "--all", "--update-baseline");
  const initial = await baseline();
  const initialScore = formScore(initial);
  if (Object.keys(initial.entries).length !== 2 || initialScore === undefined) {
    return {
      pass: false,
      detail: "Baseline did not have one row per RTL test",
    };
  }

  const newTest = join(projectRoot, "src/components/tests/New.test.tsx");
  await writeFile(newTest, original);
  const newRatchet = await Promise.all(
    ["text", "markdown", "json"].map((format) =>
      runCliWithStatus(
        projectRoot,
        "grade",
        "--all",
        "--ratchet",
        "--no-write",
        "--format",
        format
      )
    )
  );
  await rm(newTest);
  if (
    newRatchet.some(({ code }) => code !== 0) ||
    newRatchet
      .slice(0, 2)
      .some(
        ({ stdout }) =>
          !stdout.includes("new, no baseline") ||
          !stdout.includes("(2 compared, 1 new)")
      ) ||
    gradeResultSchema.parse(JSON.parse(newRatchet[2].stdout)).summary
      .compared !== 2 ||
    JSON.parse(newRatchet[2].stdout).summary.new !== 1
  )
    return {
      pass: false,
      detail:
        "The ratchet did not report two comparisons and one unbaselined file",
    };

  await writeFile(form, useFireEvent(original));
  const regression = await runCliWithStatus(
    projectRoot,
    "grade",
    "--all",
    "--ratchet"
  );
  const regressionJson = await runCliWithStatus(
    projectRoot,
    "grade",
    "--all",
    "--ratchet",
    "--no-write",
    "--format",
    "json"
  );
  const detail = gradeResultSchema.parse(JSON.parse(regressionJson.stdout));
  const regressedForm = detail.files.find(
    ({ testFile }) => testFile === sampleFormTest
  );
  if (
    regression.code !== 1 ||
    !regression.stdout.includes(`FAIL ${sampleFormTest}`) ||
    regressionJson.code !== 1 ||
    !detail.failures.some(
      ({ testFile, regressedFromBaseline }) =>
        testFile === sampleFormTest && regressedFromBaseline
    ) ||
    !regressedForm?.reasons.some(
      ({ code, impact, weight }) =>
        code === "fire-event-usage" && impact === "negative" && weight > 0
    )
  ) {
    return {
      pass: false,
      detail: `Ratchet exit ${regression.code}. Output: ${regression.stdout}`,
    };
  }

  await writeFile(
    form,
    original.replace(
      "expect(onSubmit).toHaveBeenCalledTimes(1);",
      'expect(onSubmit).toHaveBeenCalledTimes(1);\n    expect(onSubmit).toHaveBeenCalledWith({ name: "Ada" });'
    )
  );
  await runCli(projectRoot, "grade", "--all", "--ratchet", "--update-baseline");
  const improved = formScore(await baseline());
  if (!(improved > initialScore))
    return {
      pass: false,
      detail: `Baseline did not rise from ${initialScore} to ${improved}`,
    };

  await writeFile(form, useFireEvent(original));
  await runCli(projectRoot, "grade", "--all", "--update-baseline");
  const preserved = await baseline();
  if (formScore(preserved) !== improved)
    return { pass: false, detail: "Unforced update lowered the baseline" };
  await writeFile(
    baselinePath,
    JSON.stringify({ ...preserved, rubricVersion: 1 })
  );
  const oldRubric = await runCliWithStatus(
    projectRoot,
    "grade",
    "--all",
    "--ratchet"
  );
  return {
    pass:
      oldRubric.code === 2 &&
      oldRubric.stderr.includes("Baseline was written with rubric v1"),
    detail: `Old baseline exit ${oldRubric.code}: ${oldRubric.stderr}`,
  };
});

async function prepareChangedTestRepo(projectRoot) {
  const git = (...args) => run("git", args, { cwd: projectRoot });
  const commit = async (message) => {
    await git("add", "--", ".");
    await git(
      "-c",
      "user.name=Taro audit",
      "-c",
      "user.email=audit@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      message
    );
  };
  await git("init", "--quiet", "-b", "main");
  await runCli(projectRoot, "grade", "--all", "--update-baseline");
  await commit("Set fixture baselines");
  await git("switch", "-c", "degraded");
  const form = join(projectRoot, sampleFormTest);
  await writeFile(form, useFireEvent(await readFile(form, "utf8")));
  await commit("Degrade form assertions");
  return git;
}

check(
  "4.1",
  "Grade changed tests in CI",
  async ({ projectRoot, directory }) => {
    const git = await prepareChangedTestRepo(projectRoot);
    const options = [
      "grade",
      "--changed",
      "main",
      "--ratchet",
      "--no-write",
      "--format",
      "json",
    ];
    const result = await runCliWithStatus(projectRoot, ...options);
    const files = gradeResultSchema.parse(JSON.parse(result.stdout)).files;
    if (
      result.code !== 1 ||
      files.length !== 1 ||
      files[0].testFile !== sampleFormTest ||
      (await git("status", "--porcelain")).stdout !== ""
    ) {
      return {
        pass: false,
        detail: "Changed-only grading or read-only working tree check failed",
      };
    }
    const loader = join(directory, "offline-grade-loader.mjs");
    await writeFile(
      loader,
      `export async function resolve(specifier, context, next) {
    if (specifier === "playwright" || /\\/commands\\/(?:generate|target)\\.[jt]s$/.test(specifier)) {
      throw new Error("Grade tried to import " + specifier);
    }
    return next(specifier, context);
  }\n`
    );
    let offline;
    try {
      await run(
        process.execPath,
        ["--experimental-loader", loader, cli, ...options],
        {
          cwd: projectRoot,
          env: {
            ...process.env,
            HTTP_PROXY: "http://127.0.0.1:9",
            HTTPS_PROXY: "http://127.0.0.1:9",
          },
        }
      );
    } catch (error) {
      offline = error;
    }
    const badRef = await runCliWithStatus(
      projectRoot,
      "grade",
      "--changed",
      "does-not-exist"
    );
    const start = performance.now();
    await runCli(projectRoot, "--version");
    const elapsed = performance.now() - start;
    return {
      pass:
        offline?.code === 1 &&
        offline.stdout === result.stdout &&
        badRef.code === 2 &&
        elapsed < 300 &&
        (await git("status", "--porcelain")).stdout === "",
      detail: `Offline exit ${offline?.code}, identical output ${offline?.stdout === result.stdout}, invalid ref ${badRef.code}, version startup ${elapsed.toFixed(0)}ms`,
    };
  }
);

check("4.2", "Sticky PR comment", async ({ projectRoot }) => {
  await prepareChangedTestRepo(projectRoot);
  const result = await runCliWithStatus(
    projectRoot,
    "grade",
    "--changed",
    "main",
    "--ratchet",
    "--format",
    "markdown",
    "--output",
    "taro.md",
    "--no-write"
  );
  const markdown = await readFile(join(projectRoot, "taro.md"), "utf8");
  const marker = "<!-- taro-grade -->";
  const row = markdown
    .split("\n")
    .find((line) => line.startsWith(`| ${sampleFormTest} |`));
  const validMarkdown =
    result.code === 1 &&
    markdown.startsWith(marker) &&
    markdown.includes("FAILED") &&
    /^-\d+$/u.test(row?.split("|")[4]?.trim() ?? "");
  const target = {
    repository: "example/project",
    pullRequest: 42,
    token: "test-token",
  };
  async function exercise(existing) {
    const requests = [];
    const outcome = await postGradeComment(
      target,
      markdown,
      async (url, options) => {
        requests.push({ url, method: options.method, body: options.body });
        if (options.method === "GET")
          return new Response(JSON.stringify(existing));
        return new Response("{}");
      }
    );
    return { requests, outcome };
  }
  const created = await exercise([]);
  const updated = await exercise([{ id: 15, body: marker }]);
  const createsOnce =
    created.outcome === "created" &&
    created.requests.map(({ method }) => method).join() === "GET,POST";
  const updatesOnce =
    updated.outcome === "updated" &&
    updated.requests.map(({ method }) => method).join() === "GET,PATCH" &&
    updated.requests[1].url.endsWith("/comments/15");
  return {
    pass: validMarkdown && createsOnce && updatesOnce,
    detail: `Markdown ${validMarkdown}, created once ${createsOnce}, updated once ${updatesOnce}`,
  };
});

check("4.3", "Example CI workflow", async ({ projectRoot }) => {
  const docs = await readFile(
    new URL("../docs/CI.md", import.meta.url),
    "utf8"
  );
  const snippet = docs.match(/```yaml\n([\s\S]*?)\n```/u)?.[1];
  const documented = snippet && parseYaml(snippet);
  if (
    !Array.isArray(documented) ||
    snippet.split("\n").length > 10 ||
    !documented.some(
      (step) =>
        step.run?.includes("--changed") && step.run?.includes("--no-write")
    ) ||
    !documented.some((step) => step.run?.includes("ci comment"))
  ) {
    return {
      pass: false,
      detail:
        "CI example is missing, exceeds 10 lines, or omits grading or commenting",
    };
  }
  const workflow = parseYaml(
    await readFile(
      new URL("../.github/workflows/dry-run.yml", import.meta.url),
      "utf8"
    )
  );
  const gradeArgs = [
    "grade",
    "--all",
    "--ratchet",
    "--no-write",
    "--format",
    "markdown",
    "--output",
    "taro-grade.md",
  ];
  const dogfood = workflow.jobs?.["grade-dogfood"];
  const step = dogfood?.steps?.find(
    (entry) =>
      entry.run === `node ../../../dist/index.js ${gradeArgs.join(" ")}`
  );
  const comment = dogfood?.steps?.find((entry) =>
    entry.run?.includes("node dist/index.js ci comment --file")
  );
  if (
    !step ||
    step["continue-on-error"] ||
    step["working-directory"] !== "tests/fixtures/sample-app"
  ) {
    return {
      pass: false,
      detail: "The dogfood ratchet step is missing or non-blocking",
    };
  }
  if (
    dogfood.permissions?.["pull-requests"] !== "write" ||
    !comment?.if?.includes(
      "github.event.pull_request.head.repo.full_name == github.repository"
    ) ||
    comment.env?.GITHUB_TOKEN !== "${{ github.token }}"
  ) {
    return {
      pass: false,
      detail:
        "The dogfood job must publish its sticky comment on same-repository PRs",
    };
  }
  const baseline = new URL(".taro/grades/baseline.json", sampleApp);
  const baselineEntries = Object.values(
    JSON.parse(await readFile(baseline, "utf8")).entries
  );
  if (
    baselineEntries.length !== 2 ||
    baselineEntries.some(({ overall }) => overall <= 0)
  ) {
    return {
      pass: false,
      detail: "The fixture ratchet needs two nonzero baselines",
    };
  }
  await mkdir(join(projectRoot, ".taro", "grades"), { recursive: true });
  await cp(baseline, join(projectRoot, ".taro", "grades", "baseline.json"));
  const result = await runCliWithStatus(projectRoot, ...gradeArgs);
  const markdown = await readFile(
    join(projectRoot, "taro-grade.md"),
    "utf8"
  ).catch(() => "");
  return {
    pass:
      result.code === 0 &&
      markdown.startsWith("<!-- taro-grade -->") &&
      markdown.includes("2 files graded") &&
      markdown.includes("gate: PASSED"),
    detail: `Dogfood gate exit ${result.code}. ${result.stderr}`,
  };
});

check("CI-GATE", "Required workflow checks", async () => {
  for (const [file, job] of [
    ["dry-run.yml", "test-publish"],
    ["publish.yml", "publish"],
  ]) {
    const workflow = parseYaml(
      await readFile(join(repoRoot, ".github/workflows", file), "utf8")
    );
    const steps = workflow.jobs?.[job]?.steps ?? [];
    const lint = steps.findIndex(
      (step) => step.run === "pnpm lint:check" && !step["continue-on-error"]
    );
    const types = steps.findIndex(
      (step) => step.run === "pnpm type:check" && !step["continue-on-error"]
    );
    const tests = steps.findIndex((step) => step.name === "Run tests");
    const chromium = steps.findIndex(
      (step) =>
        step.run?.startsWith("pnpm exec playwright install") &&
        !step["continue-on-error"]
    );
    const audit = steps.findIndex(
      (step) => step.run === "pnpm audit:v2" && !step["continue-on-error"]
    );
    const publish = steps.findIndex(
      (step) =>
        step.name ===
        (job === "publish"
          ? "Publish package"
          : "Verify package publish payload")
    );
    if (
      workflow.jobs?.[job]?.["continue-on-error"] ||
      lint < 0 ||
      types < 0 ||
      tests < 0 ||
      lint >= tests ||
      types >= tests ||
      chromium < 0 ||
      audit <= chromium ||
      publish <= audit
    )
      return {
        pass: false,
        detail: `${file} is missing a required lint, type, browser, or audit step before publishing`,
      };
  }
  return { pass: true, detail: "" };
});

const extraRtlTest = "src/components/tests/Unscored.test.tsx";

async function prepareReport(
  { projectRoot, directory },
  includeUngraded = false
) {
  await runCli(projectRoot, "grade", "--all");
  const form = join(projectRoot, sampleFormTest);
  await writeFile(form, useFireEvent(await readFile(form, "utf8")));
  await runCli(projectRoot, "grade", "--all");
  if (includeUngraded) {
    await cp(form, join(projectRoot, extraRtlTest));
  }
  return exportReport(projectRoot, directory);
}

async function exportReport(projectRoot, directory) {
  const output = join(directory, "output");
  await runCli(projectRoot, "report", "--output", output);
  return { output, data: await readExport(output) };
}

check(
  "BETA1-4",
  "Suite trend separates rubrics and counts files",
  async ({ projectRoot, directory }) => {
    await runCli(projectRoot, "grade", "--all");
    const path = join(projectRoot, ".taro", "grades", "runs.jsonl");
    const [run] = await checkedJsonl(path, gradeRunRowSchema);
    const earlier = {
      ...run,
      runId: "11111111-1111-4111-8111-111111111111",
      createdAt: "2026-01-01T09:00:00.000Z",
      rubricVersion: 1,
      files: 1,
      mean: 70,
    };
    const later = {
      ...run,
      createdAt: "2026-01-02T09:00:00.000Z",
      rubricVersion: 2,
      files: 2,
      mean: 75,
    };
    await writeFile(
      path,
      [earlier, later].map((row) => JSON.stringify(row)).join("\n") + "\n"
    );
    const { output, data } = await exportReport(projectRoot, directory);
    assert.deepEqual(
      data.runs.map(({ rubricVersion, mean, files }) => [
        rubricVersion,
        mean,
        files,
      ]),
      [
        [1, 70, 1],
        [2, 75, 2],
      ]
    );
    await visitReport(
      output,
      async (page) => {
        const trend = page.getByRole("tabpanel");
        await trend
          .getByRole("heading", { name: "Mean score per run" })
          .waitFor();
        assert.equal(await trend.locator("[data-rubric-break]").count(), 1);
        assert.equal(await trend.locator("[data-score-segment]").count(), 0);
        const rows = await trend
          .getByRole("table", { name: "Mean score per suite run" })
          .locator("tbody tr")
          .allTextContents();
        assert.deepEqual(rows, [
          earlier.createdAt + "1701",
          later.createdAt + "2752",
        ]);
      },
      { hash: "#screen-trend" }
    );
    return { pass: true };
  }
);

check("5.1", "Report overview", async (context) => {
  const { output, data } = await prepareReport(context);
  const paths = await readdir(output);
  const snapshots = await checkedJsonl(
    join(context.projectRoot, ".taro", "grades", "snapshots.jsonl"),
    gradeSnapshotRowSchema
  );
  const latest = new Map();
  for (const snapshot of snapshots) {
    const previous = latest.get(snapshot.fileId);
    if (!previous || snapshot.createdAt > previous.createdAt)
      latest.set(snapshot.fileId, snapshot);
  }
  const independentlyComputed =
    [...latest.values()].reduce((sum, row) => sum + row.overall, 0) /
    latest.size;
  await visitReport(output, async (page) => {
    const current = page.getByRole("tabpanel");
    await current.getByText("of 2 RTL files", { exact: true }).waitFor();
    await current
      .getByRole("heading", { name: "Grade distribution" })
      .waitFor();
    await current
      .getByRole("heading", { name: "Lines and coverage" })
      .waitFor();
  });
  return {
    pass:
      paths.includes("index.html") &&
      paths.includes("data.json") &&
      paths.includes("_next") &&
      data.summary.gradedCount === 2 &&
      data.summary.rtlTestCount === 2 &&
      data.summary.mean === independentlyComputed,
    detail: "Expected the static folder, both RTL files and the latest mean",
  };
});

check("5.2", "Report worklist", async (context) => {
  const { output, data } = await prepareReport(context);
  const form = data.files.find((file) => file.testFile === sampleFormTest);
  const fireEvent = data.patterns.find(
    (pattern) => pattern.code === "fire-event-usage"
  );
  await visitReport(
    output,
    async (page) => {
      const panel = page.getByRole("tabpanel");
      await panel.getByRole("option", { name: /^Uses fireEvent/u }).click();
      await panel.getByText(/Replace fireEvent/u).waitFor();
      await panel.getByRole("button", { name: "List the files" }).click();
      await panel
        .getByRole("button", { name: sampleFormTest, exact: true })
        .waitFor();
    },
    { hash: "#screen-patterns" }
  );
  return {
    pass: Boolean(
      fireEvent?.files === 1 &&
      fireEvent.points > 0 &&
      form?.reasons.some((reason) => reason.code === fireEvent.code)
    ),
    detail: "Expected ranked issues and fire-event usage on the degraded file",
  };
});

check("5.3", "Report file detail", async (context) => {
  const { output, data } = await prepareReport(context);
  const form = data.files.find((file) => file.testFile === sampleFormTest);
  await visitReport(
    output,
    async (page) => {
      const panel = page.getByRole("tabpanel");
      await panel.getByText("2 of 2 graded files", { exact: true }).waitFor();
      await panel.getByRole("button", { name: "Score", exact: true }).click();
      await panel.getByRole("combobox", { name: "Pattern" }).click();
      await panel
        .getByRole("option", { name: "Uses fireEvent", exact: true })
        .click();
      await panel.getByText("1 of 2 graded files", { exact: true }).waitFor();
      await panel.getByRole("button", { name: sampleFormTest }).click();
      const history = panel.getByRole("list", { name: "Score history" });
      await history.getByRole("listitem").nth(1).waitFor();
      assert.equal(await history.getByRole("listitem").count(), 2);
      await panel.getByRole("heading", { name: "Scoring reasons" }).waitFor();
    },
    { hash: "#screen-files" }
  );
  return {
    pass: Boolean(
      form &&
      form.history.length === 2 &&
      Object.keys(form.dimensions).length === 4 &&
      form.reasons.length &&
      form.reasons.every(({ weight }) => Number.isFinite(weight))
    ),
    detail: "Expected two points, four dimensions, and reasons with weights",
  };
});

check("5.4", "Report ungraded files", async (context) => {
  const { output, data } = await prepareReport(context, true);
  await visitReport(
    output,
    async (page) => {
      const panel = page.getByRole("tabpanel");
      await panel.getByText("1 of 1 ungraded files", { exact: true }).waitFor();
      await panel.getByText(extraRtlTest, { exact: true }).waitFor();
      await panel
        .getByText("taro grade ./src/components/tests", { exact: true })
        .waitFor();
      await panel.getByRole("searchbox", { name: "Path" }).fill("elsewhere");
      await panel.getByText("0 of 1 ungraded files", { exact: true }).waitFor();
    },
    { hash: "#screen-files" }
  );
  return {
    pass:
      data.summary.rtlTestCount === 3 &&
      data.ungraded.length === 1 &&
      data.ungraded[0]?.testFile === extraRtlTest,
    detail:
      "Expected the new RTL test and no Playwright test in the ungraded list",
  };
});

check(
  "6.1",
  "README leads with grading",
  async ({ projectRoot, directory }) => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    const introduction = readme.match(/^# [^\n]+\n+([^\n]+)/u)?.[0] ?? "";
    const grading = readme.search(/\bgrade\b/iu);
    const recorder = readme.search(/\bRecorder\b/iu);
    const quickStart = readme.match(
      /^## .*quick start[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/imu
    )?.[1];
    const commands = quickStart?.match(/```bash\n([\s\S]*?)\n```/u)?.[1];
    if (!/\bgrade\b/iu.test(introduction) || recorder <= grading || !commands) {
      return {
        pass: false,
        detail:
          "Expected grading in the introduction before Recorder and a bash quick start",
      };
    }

    const { stdout: packed } = await run(
      "pnpm",
      ["pack", "--json", "--pack-destination", directory],
      { cwd: repoRoot }
    );
    const archive = resolve(directory, JSON.parse(packed).filename);
    const installed = join(projectRoot, "node_modules", "@tr-rtl", "cli");
    const bin = join(projectRoot, "node_modules", ".bin");
    await Promise.all([
      mkdir(installed, { recursive: true }),
      mkdir(bin, { recursive: true }),
    ]);
    await run("tar", ["-xf", archive, "-C", installed, "--strip-components=1"]);
    // Model the package manager's executable link and reuse the checkout's
    // installed dependencies so npx can exercise the candidate offline.
    await symlink(
      join(repoRoot, "node_modules"),
      join(installed, "node_modules"),
      "junction"
    );
    const launcher = join(installed, "bin", "install.js");
    await chmod(launcher, 0o755);
    await symlink(launcher, join(bin, "taro"), "file");

    const { stdout } = await run("bash", ["-e", "-c", commands], {
      cwd: projectRoot,
      env: {
        ...process.env,
        NO_COLOR: "1",
        npm_config_cache: join(directory, "npm-cache"),
        npm_config_offline: "true",
      },
      timeout: 300_000,
    });
    const report = await readExport(join(projectRoot, "taro-report"));
    return {
      pass:
        /\b\d{1,3}\/100 \([A-DF]\)/u.test(stdout) &&
        report.summary.gradedCount > 0,
      detail:
        "Expected an RTL score and the default report from the documented commands",
    };
  }
);

check("6.2", "Migration guide", async () => {
  const guide = "docs/MIGRATING-TO-V2.md";
  const markdown = await readFile(join(repoRoot, guide), "utf8");
  const required = [
    "source",
    "rubric",
    "requiresReview",
    "taro migrate",
    "baseline",
  ];
  const missing = required.filter((term) => !markdown.includes(term));
  if (missing.length) {
    return {
      pass: false,
      detail: `Missing migration topics: ${missing.join(", ")}`,
    };
  }
  const { stdout } = await run("pnpm", ["pack", "--json", "--dry-run"], {
    cwd: repoRoot,
  });
  const { files } = JSON.parse(stdout);
  return {
    pass: files.some(({ path }) => path === guide),
    detail: "The published package must include the migration guide",
  };
});

async function runCheck(verify) {
  const directory = await mkdtemp(join(tmpdir(), "taro-audit-v2-"));
  const projectRoot = join(directory, "sample-app");

  try {
    await copySampleApp(projectRoot);
    return await verify({ projectRoot, directory });
  } catch (error) {
    return { pass: false, detail: String(error) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function checkedJsonl(path, schema) {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => schema.parse(JSON.parse(line)));
}

check(
  "UI-0",
  "Synthetic package with grading history",
  async ({ directory }) => {
    const { root, runs } = await makeHistoryFixture(directory);
    const store = join(root, ".taro");
    manifestSchema.parse(
      JSON.parse(await readFile(join(store, "manifest.json"), "utf8"))
    );
    const files = await checkedJsonl(
      join(store, "grades/files.jsonl"),
      testFileRowSchema
    );
    const snapshots = await checkedJsonl(
      join(store, "grades/snapshots.jsonl"),
      gradeSnapshotRowSchema
    );
    const timeline = [
      ...new Set(snapshots.map(({ createdAt }) => createdAt)),
    ].sort();
    const commits = (
      await run("git", ["rev-list", "--count", "HEAD"], { cwd: root })
    ).stdout.trim();
    return {
      pass:
        runs.length >= 4 &&
        Number(commits) === runs.length &&
        files.length === 12 &&
        timeline.length === runs.length &&
        runs.every(
          ({ at, result }, index) =>
            timeline[index] === at &&
            result.files.length === 6 + 2 * index &&
            result.summary.graded === (index === 0 ? 6 : 2)
        ),
      detail: `Expected 12 test files and at least four run dates, saw ${files.length} files, ${runs.length} runs and ${timeline.length} snapshot dates`,
    };
  }
);

check("UI-1", "Append-only grading runs", async ({ directory }) => {
  const { root, runs: history } = await makeHistoryFixture(directory);
  const store = join(root, ".taro");
  const path = join(store, "grades/runs.jsonl");
  const initial = await checkedJsonl(path, gradeRunRowSchema);
  assert.deepEqual(
    initial.map(({ createdAt }) => createdAt),
    history.map(({ at }) => at)
  );
  assert.equal(initial.length, 4);
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(store, "manifest.json"), "utf8"))
  );
  assert.equal(manifest.files["grades/runs.jsonl"]?.schemaVersion, 1);
  const attribute = await run(
    "git",
    ["check-attr", "merge", ".taro/grades/runs.jsonl"],
    { cwd: root }
  );
  assert.equal(
    attribute.stdout.trim(),
    ".taro/grades/runs.jsonl: merge: union"
  );

  for (let i = 0; i < 2; i += 1) {
    const { stdout } = await runCli(root, "grade", "--all", "--format", "json");
    const { summary } = gradeResultSchema.parse(JSON.parse(stdout));
    assert.equal(summary.unchanged, 12);
  }
  const before = await readFile(path, "utf8");
  await runCli(root, "grade", "--all", "--no-write");
  assert.equal(await readFile(path, "utf8"), before);
  const runs = await checkedJsonl(path, gradeRunRowSchema);
  assert.equal(runs.length, 6);
  assert.equal(new Set(runs.map(({ runId }) => runId)).size, 6);

  const snapshots = await checkedJsonl(
    join(store, "grades/snapshots.jsonl"),
    gradeSnapshotRowSchema
  );
  const latest = [
    ...new Map(
      snapshots.map((snapshot) => [snapshot.fileId, snapshot])
    ).values(),
  ];
  const scores = latest.map(({ overall }) => overall).sort((a, b) => a - b);
  const grades = Object.fromEntries(
    ["A", "B", "C", "D", "F"].map((grade) => [
      grade,
      latest.filter((row) => row.grade === grade).length,
    ])
  );
  const reasonFiles = {};
  for (const row of latest)
    for (const code of new Set(
      row.reasons
        .filter(({ impact }) => impact === "negative")
        .map(({ code }) => code)
    ))
      reasonFiles[code] = (reasonFiles[code] ?? 0) + 1;
  const commit = (
    await run("git", ["rev-parse", "--short=7", "HEAD"], { cwd: root })
  ).stdout.trim();
  for (const row of runs.slice(-2)) {
    assert.equal(row.scope, "all");
    assert.equal(row.commit, commit);
    assert.equal(row.files, latest.length);
    assert.equal(
      row.mean,
      scores.reduce((sum, score) => sum + score, 0) / latest.length
    );
    assert.equal(row.median, (scores[5] + scores[6]) / 2);
    assert.deepEqual(row.grades, grades);
    assert.equal(
      row.cleanFiles,
      latest.filter(({ reasons }) =>
        reasons.every(({ impact }) => impact !== "negative")
      ).length
    );
    assert.equal(
      row.cappedFiles,
      latest.filter(({ gradeCappedBy }) => gradeCappedBy).length
    );
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(row.reasons).map(([code, counts]) => [
          code,
          counts.files,
        ])
      ),
      reasonFiles
    );
  }
  return { pass: true };
});

const scaledFindings = {
  "fire-event-usage": "interactions",
  "regex-text-matcher": "queries",
  "loose-payload": "payload-assertions",
  "implementation-detail-assertions": "assertions",
  "layout-coupled-selectors": "queries",
  "test-id-queries": "queries",
  "placeholder-queries": "queries",
  "recorded-query-stability": "queries",
  "presence-only-assertions": "blocks",
  "weak-assertions-only": "blocks",
  "visibility-assertions-only": "blocks",
  "static-render-assertions": "blocks",
  "hardcoded-fixture": "blocks",
  "unverified-scenario": "blocks",
  "generic-mock-call-assertions": "blocks",
  "marker-placement-corrections": "assertions",
};

check(
  "UI-2",
  "Structured findings preserve rubric scores",
  async ({ directory }) => {
    const { root, runs } = await makeHistoryFixture(directory);
    const expected = JSON.parse(
      await readFile(
        new URL(
          "../tests/fixtures/history-app/grade-contract-v2.0.0.json",
          import.meta.url
        ),
        "utf8"
      )
    );
    const last = gradeResultSchema.parse(runs.at(-1).result);
    const snapshots = await checkedJsonl(
      join(root, ".taro/grades/snapshots.jsonl"),
      gradeSnapshotRowSchema
    );
    const latest = new Map(snapshots.map((row) => [row.fileId, row]));
    assert.equal(last.files.length, Object.keys(expected).length);
    for (const file of last.files) {
      const { overall, grade, gradeCappedBy, requiresReview, dimensions } =
        file;
      const reasons = file.reasons.map(
        ({ code, dimension, impact, weight, severity }) => ({
          code,
          dimension,
          impact,
          weight,
          severity,
        })
      );
      const actual = createHash("sha256")
        .update(
          JSON.stringify({
            overall,
            grade,
            gradeCappedBy,
            requiresReview,
            dimensions,
            reasons,
          })
        )
        .digest("hex");
      assert.equal(
        actual,
        expected[file.testFile],
        `Rubric output changed for ${file.testFile}`
      );
      const source = await readFile(join(root, file.testFile), "utf8");
      const maxLine = source.trimEnd().split(/\r?\n/u).length;
      for (const reason of latest.get(file.fileId).reasons) {
        if (reason.impact !== "negative" || !scaledFindings[reason.code])
          continue;
        const label = `${file.testFile} ${reason.code}`;
        assert.equal(reason.unit, scaledFindings[reason.code], label);
        assert.ok(
          reason.affected > 0 && reason.affected <= reason.total,
          label
        );
        assert.equal(
          reason.lines?.length,
          Math.min(reason.affected, 20),
          label
        );
        assert.ok(
          reason.lines.every((line) => line >= 1 && line <= maxLine),
          label
        );
      }
    }
    return { pass: true };
  }
);

check(
  "UI-3",
  "Recoverable points reconcile to scores",
  async ({ directory }) => {
    const { root } = await makeHistoryFixture(directory);
    const runs = await checkedJsonl(
      join(root, ".taro/grades/runs.jsonl"),
      gradeRunRowSchema
    );
    const { files } = await buildReportData(root);
    const weights = {
      queries: 0.25,
      assertions: 0.3,
      structure: 0.2,
      boundaries: 0.25,
    };
    const pointsByCode = {};
    for (const file of files) {
      let expected = 0;
      for (const reason of file.reasons) {
        if (reason.impact !== "negative") continue;
        const points = reason.weight * weights[reason.dimension];
        expected += points;
        pointsByCode[reason.code] = (pointsByCode[reason.code] ?? 0) + points;
      }
      assert.ok(Math.abs(expected - file.points) < 1e-9, file.testFile);
      assert.ok(Math.abs(100 - file.overall - file.points) <= 1, file.testFile);
    }
    assert.equal(files.length, 12);
    const patterns = runs.at(-1).reasons;
    assert.deepEqual(
      Object.keys(patterns).sort(),
      Object.keys(pointsByCode).sort()
    );
    for (const [code, points] of Object.entries(pointsByCode))
      assert.ok(Math.abs(patterns[code].points - points) < 1e-9, code);
    return { pass: true };
  }
);

check(
  "UI-4",
  "Source evidence, coverage and project identity",
  async ({ directory }) => {
    const { root } = await makeHistoryFixture(directory);
    const store = join(root, ".taro");
    await run(
      "git",
      [
        "remote",
        "add",
        "origin",
        "git@example.invalid:fixtures/history-app.git",
      ],
      { cwd: root }
    );
    const sampleCoverage = join(root, "coverage/coverage-final.json");
    const override = join(directory, "istanbul.json");
    const coverage = JSON.parse(await readFile(sampleCoverage, "utf8"));
    for (const row of Object.values(coverage)) row.path = join(root, row.path);
    await writeFile(override, JSON.stringify(coverage));
    await runCli(root, "grade", "--all", "--coverage", override);
    const runsPath = join(store, "grades/runs.jsonl");
    const sourcesPath = join(store, "grades/sources.jsonl");
    const runRow = (await checkedJsonl(runsPath, gradeRunRowSchema)).at(-1);
    const sources = await checkedJsonl(sourcesPath, sourceRowSchema);
    assert.deepEqual(
      sources.filter((row) => !row.testFileIds.length).map(({ path }) => path),
      ["src/format-label.ts", "src/is-complete.ts"]
    );
    assert.ok(
      sources
        .filter((row) => row.testFileIds.length)
        .every(({ link }) => link === "name")
    );
    assert.equal(runRow.sourceFiles, 4);
    assert.equal(runRow.sourceFilesWithoutTest, 2);
    assert.equal(
      runRow.sourceLines,
      sources.reduce((sum, row) => sum + row.lines, 0)
    );
    let coveredLines = 0;
    let coverable = 0;
    for (const row of Object.values(coverage)) {
      const statements = Object.entries(row.statementMap);
      coverable += new Set(statements.map(([, value]) => value.start.line))
        .size;
      coveredLines += new Set(
        statements
          .filter(([id]) => row.s[id] > 0)
          .map(([, value]) => value.start.line)
      ).size;
    }
    assert.equal(runRow.coveredLines, coveredLines);
    assert.equal(runRow.coverable, coverable);
    const manifest = manifestSchema.parse(
      JSON.parse(await readFile(join(store, "manifest.json"), "utf8"))
    );
    assert.deepEqual(manifest.project, {
      name: "taro-history-app",
      root: ".",
      repo: "example.invalid/fixtures/history-app",
    });
    assert.equal(manifest.files["grades/sources.jsonl"]?.schemaVersion, 1);
    const files = await checkedJsonl(
      join(store, "grades/files.jsonl"),
      testFileRowSchema
    );
    let testLines = 0;
    for (const file of files) {
      const lines = (await readFile(join(root, file.testFile), "utf8"))
        .split("\n")
        .slice(0, -1).length;
      assert.equal(file.lines, lines, file.testFile);
      testLines += lines;
      const { stdout } = await run(
        "git",
        [
          "log",
          "--no-renames",
          "--diff-filter=A",
          "--format=%aI",
          "--",
          file.testFile,
        ],
        { cwd: root }
      );
      assert.equal(file.createdAt, stdout.trim(), file.testFile);
    }
    assert.equal(runRow.testLines, testLines);
    for (const source of sources) {
      const { stdout } = await run(
        "git",
        ["log", "--since=90 days ago", "--format=%h", "--", source.path],
        { cwd: root }
      );
      assert.equal(
        source.churn90d,
        stdout.trim().split("\n").filter(Boolean).length,
        source.path
      );
    }
    assert.equal(await findAbsoluteStatePath(store, [root, directory]), null);
    await rm(sampleCoverage);
    await runCli(root, "grade", "--all");
    const noCoverage = (await checkedJsonl(runsPath, gradeRunRowSchema)).at(-1);
    assert.equal(noCoverage.coveredLines, undefined);
    assert.equal(noCoverage.coverable, undefined);
    for (const row of await checkedJsonl(sourcesPath, sourceRowSchema)) {
      assert.equal(row.coveredLines, undefined);
      assert.equal(row.coverable, undefined);
    }

    const plain = join(directory, "without-git");
    await cp(
      new URL("../tests/fixtures/history-app/", import.meta.url),
      plain,
      { recursive: true }
    );
    await runCli(plain, "grade", "--all");
    const plainStore = join(plain, ".taro");
    const plainManifest = manifestSchema.parse(
      JSON.parse(await readFile(join(plainStore, "manifest.json"), "utf8"))
    );
    assert.deepEqual(plainManifest.project, { name: "taro-history-app" });
    assert.equal(
      (
        await checkedJsonl(
          join(plainStore, "grades/runs.jsonl"),
          gradeRunRowSchema
        )
      ).at(-1).commit,
      null
    );
    assert.ok(
      (
        await checkedJsonl(
          join(plainStore, "grades/files.jsonl"),
          testFileRowSchema
        )
      ).every(({ createdAt }) => createdAt === undefined)
    );
    assert.ok(
      (
        await checkedJsonl(
          join(plainStore, "grades/sources.jsonl"),
          sourceRowSchema
        )
      ).every(({ churn90d }) => churn90d === undefined)
    );
    assert.equal(
      await findAbsoluteStatePath(plainStore, [plain, directory]),
      null
    );
    return { pass: true };
  }
);

const catalogueExampleWrapper = `import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

function ProfileForm({ onSave }: { onSave?: (profile: { name: string }) => void }) {
  const [saved, setSaved] = useState(false);
  return <form>
    <label htmlFor="name">Profile name</label>
    <input id="name" placeholder="Profile name" defaultValue="Ada" />
    <button type="button" data-testid="save" className="primary" onClick={() => {
      onSave?.({ name: "Ada" });
      setSaved(true);
    }}>Save</button>
    {saved && <p role="status">Profile saved</p>}
  </form>;
}
describe("Profile form", () => {
  it("verifies saving a profile", async () => {
    __EXAMPLE__
  });
});
`;

check(
  "UI-5",
  "Catalogue examples agree with the grader",
  async ({ directory }) => {
    const { root } = await makeHistoryFixture(directory);
    const history = (
      await checkedJsonl(
        join(root, ".taro/grades/runs.jsonl"),
        gradeRunRowSchema
      )
    ).at(-1);
    const mostCommon = Object.entries(history.reasons)
      .sort(
        ([aCode, a], [bCode, b]) =>
          b.files - a.files || aCode.localeCompare(bCode)
      )
      .slice(0, 15);
    for (const [code] of mostCommon)
      assert.ok(REASON_CATALOG[code]?.example, code);

    const examples = Object.entries(REASON_CATALOG).filter(
      ([, reason]) => reason.example
    );
    assert.ok(
      examples.length >= 15,
      `Expected at least 15 catalogue examples, saw ${examples.length}`
    );
    const exampleProject = join(directory, "examples");
    await mkdir(exampleProject);
    await writeFile(
      join(exampleProject, "package.json"),
      '{"name":"catalogue-examples","private":true}\n'
    );
    for (const [code, { example }] of examples) {
      for (const [variant, snippet] of Object.entries(example)) {
        await writeFile(
          join(exampleProject, `${code}-${variant}.test.tsx`),
          catalogueExampleWrapper.replace("__EXAMPLE__", () =>
            snippet.replaceAll("\n", "\n    ")
          )
        );
      }
    }
    const { stdout } = await runCli(
      exampleProject,
      "grade",
      "--all",
      "--no-write",
      "--format",
      "json"
    );
    const { files } = gradeResultSchema.parse(JSON.parse(stdout));
    const byName = new Map(files.map((file) => [file.testFile, file]));
    function negativeCodes(code, variant) {
      const name = `${code}-${variant}.test.tsx`;
      const file = byName.get(name);
      assert.ok(file, `The grader did not recognize ${name}`);
      return file.reasons
        .filter(({ impact }) => impact === "negative")
        .map(({ code }) => code);
    }

    assert.equal(files.length, examples.length * 2);
    for (const [code] of examples) {
      assert.ok(
        negativeCodes(code, "bad").includes(code),
        `Bad example missed ${code}`
      );
      assert.deepEqual(
        negativeCodes(code, "good"),
        [],
        `Good example for ${code} has deductions`
      );
    }
    return { pass: true };
  }
);

const rulesStart = "<!-- taro:rules:start -->";
const rulesEnd = "<!-- taro:rules:end -->";

function rulesBody(contents) {
  return contents
    .slice(
      contents.indexOf(rulesStart) + rulesStart.length,
      contents.indexOf(rulesEnd)
    )
    .trim();
}

function expectedRuleSection(code, runRow) {
  const { title, fix, example } = REASON_CATALOG[code];
  const affected = runRow.reasons[code]?.files ?? 0;
  return [
    `### ${title}`,
    `Found in ${affected} of ${runRow.files} test files (${((100 * affected) / runRow.files).toFixed(1)}%), measured on ${runRow.createdAt.slice(0, 10)}`,
    fix,
    ...(example
      ? [
          "Bad",
          "```tsx\n" + example.bad + "\n```",
          "Good",
          "```tsx\n" + example.good + "\n```",
        ]
      : []),
  ].join("\n\n");
}

check("UI-6", "Managed rules and measured effect", async ({ directory }) => {
  const { root } = await makeHistoryFixture(directory);
  const store = join(root, ".taro");
  const agents = join(root, "AGENTS.md");
  const claude = join(root, "CLAUDE.md");
  const historyPath = join(store, "grades/rules.jsonl");

  await cp(
    join(root, "src/ProfileForm.test.tsx"),
    join(root, "src/untracked.test.tsx")
  );
  await runCli(root, "grade", "--all");
  const report = await buildReportData(root);
  const initialChanges = await checkedJsonl(historyPath, ruleChangeSchema);
  const files = await checkedJsonl(
    join(store, "grades/files.jsonl"),
    testFileRowSchema
  );
  const live = new Set(report.files.map(({ fileId }) => fileId));
  const snapshots = await checkedJsonl(
    join(store, "grades/snapshots.jsonl"),
    gradeSnapshotRowSchema
  );
  const latest = new Map(snapshots.map((row) => [row.fileId, row]));
  assert.ok(report.ruleEffects.some(({ code }) => code === "fire-event-usage"));
  for (const effect of report.ruleEffects) {
    const event = initialChanges.find(
      (row) => row.code === effect.code && row.action === "add"
    );
    assert.equal(effect.at, event.at);
    const dated = files.filter(
      (file) => live.has(file.fileId) && file.createdAt
    );
    const before = dated.filter(
      ({ createdAt }) => Date.parse(createdAt) < Date.parse(event.at)
    );
    const since = dated.filter(
      ({ createdAt }) => Date.parse(createdAt) >= Date.parse(event.at)
    );
    const count = (selected) =>
      selected.filter(({ fileId }) =>
        latest
          .get(fileId)
          .reasons.some(
            (reason) =>
              reason.code === effect.code && reason.impact === "negative"
          )
      ).length;
    const cohort = (selected) => ({
      files: selected.length,
      affected: count(selected),
      share: selected.length ? count(selected) / selected.length : null,
    });
    assert.deepEqual(effect.before, cohort(before));
    assert.deepEqual(effect.since, cohort(since));
    assert.equal(effect.verdict, "too-early");
    assert.equal(effect.excludedWithoutCreationDate, 1);
  }

  const prefix = "# Keep guidance 📝\r\n\r\n";
  const suffix = "\r\n\r\nKeep this tail without a final newline.";
  await writeFile(
    claude,
    prefix + rulesStart + "\r\nold\r\n" + rulesEnd + suffix
  );
  const code = "placeholder-queries";
  const args = ["rules", "--top", "1"];
  await runCli(root, ...args, "--add", code);
  const managedAgents = await readFile(agents, "utf8");
  const managedClaude = await readFile(claude, "utf8");
  const managedHistory = await readFile(historyPath, "utf8");
  assert.ok(managedClaude.startsWith(prefix + rulesStart));
  assert.ok(managedClaude.endsWith(rulesEnd + suffix));
  assert.equal(
    rulesBody(managedAgents),
    rulesBody(managedClaude).replaceAll("\r\n", "\n")
  );
  assert.ok(managedAgents.startsWith("# Test guidance\n" + rulesStart));

  const runRow = (
    await checkedJsonl(join(store, "grades/runs.jsonl"), gradeRunRowSchema)
  ).at(-1);
  const [top] = Object.entries(runRow.reasons).sort(
    ([aCode, a], [bCode, b]) =>
      b.points - a.points || aCode.localeCompare(bCode)
  )[0];
  const originalCodes = [...new Set([top, "fire-event-usage", code])];
  const sections = originalCodes.map((selected) =>
    expectedRuleSection(selected, runRow)
  );
  assert.equal(rulesBody(managedAgents), sections.join("\n\n"));

  await runCli(root, ...args, "--add", code);
  assert.equal(await readFile(agents, "utf8"), managedAgents);
  assert.equal(await readFile(claude, "utf8"), managedClaude);
  assert.equal(await readFile(historyPath, "utf8"), managedHistory);
  assert.equal((await runCliWithStatus(root, ...args, "--check")).code, 0);

  const dry = await runCli(root, ...args, "--remove", code, "--dry-run");
  const expectedRemoved = sections.slice(0, -1).join("\n\n");
  assert.equal(rulesBody(dry.stdout), expectedRemoved);
  assert.equal(await readFile(agents, "utf8"), managedAgents);
  assert.equal(await readFile(claude, "utf8"), managedClaude);
  assert.equal(await readFile(historyPath, "utf8"), managedHistory);

  await runCli(root, ...args, "--remove", code);
  const updated = await readFile(agents, "utf8");
  assert.equal(rulesBody(updated), expectedRemoved);
  assert.equal(
    rulesBody(await readFile(claude, "utf8")).replaceAll("\r\n", "\n"),
    expectedRemoved
  );
  const updatedHistory = await checkedJsonl(historyPath, ruleChangeSchema);
  assert.deepEqual(updatedHistory.at(-1), {
    code,
    action: "remove",
    at: updatedHistory.at(-1).at,
    commit: runRow.commit,
  });
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(store, "manifest.json"), "utf8"))
  );
  assert.equal(manifest.files["grades/rules.jsonl"]?.schemaVersion, 1);
  await writeFile(
    agents,
    updated.replace(rulesEnd, "Manual change\n" + rulesEnd)
  );
  assert.equal((await runCliWithStatus(root, ...args, "--check")).code, 1);
  await rm(claude);
  await runCli(root, ...args);
  await assert.rejects(() => readFile(claude), { code: "ENOENT" });
  await runCli(root, ...args, "--create");
  assert.equal(rulesBody(await readFile(claude, "utf8")), expectedRemoved);
  return { pass: true };
});

check(
  "UI-7",
  "Evidence UI static export and browser workflows",
  async ({ directory }) => {
    const { root } = await makeHistoryFixture(directory);
    await auditEvidence(root, directory);
    return { pass: true };
  }
);

check(
  "UI-8",
  "Evidence UI machine state and validation",
  async ({ directory }) => {
    const { root } = await makeHistoryFixture(directory);
    await auditState(root, directory);
    return { pass: true };
  }
);

check("UI-9", "Evidence UI guides and package contents", async () => {
  const { stdout } = await run("pnpm", ["pack", "--json", "--dry-run"], {
    cwd: repoRoot,
  });
  const paths = new Set(JSON.parse(stdout).files.map(({ path }) => path));
  for (const path of [
    "docs/EVIDENCE-UI.md",
    "ui/README.md",
    "dist/ui/index.html",
  ]) {
    assert.ok(paths.has(path), `Package is missing ${path}`);
  }
  assert.ok(
    [...paths].some((path) => /^dist\/ui\/_next\/static\/.*\.js$/u.test(path))
  );
  assert.ok(
    ![...paths].some(
      (path) =>
        (path.startsWith("ui/") && path !== "ui/README.md") ||
        path === "dist/ui/data.json" ||
        (path.startsWith("dist/ui/") && path.endsWith(".map"))
    )
  );
  const guide = await readFile(join(repoRoot, "docs/EVIDENCE-UI.md"), "utf8");
  for (const instruction of [
    "grade --all --coverage coverage/coverage-final.json",
    "report --output taro-report",
    "vercel deploy taro-report --prod",
    "actions/upload-artifact",
    "protected deployment",
  ]) {
    assert.ok(guide.includes(instruction), `Guide is missing ${instruction}`);
  }
  return { pass: true };
});

const only = process.argv[2];
if (only && !stories.some(([id]) => id === only))
  throw new Error(`Unknown audit ID: ${only}`);
for (const [id, storyName, phase] of stories) {
  if (only && id !== only) continue;
  const entry = checks.get(id);
  if (!entry) {
    if (phase === null || phase > completedPhase) {
      console.log(`TODO ${id} ${storyName}`);
    } else {
      console.log(`FAIL ${id} ${storyName} (missing check)`);
      process.exitCode = 1;
    }
    continue;
  }

  const { pass, detail } = await runCheck(entry.verify);
  if (pass) {
    console.log(`PASS ${id} ${entry.name}`);
  } else {
    console.log(`FAIL ${id} ${entry.name} ${detail.replace(/\s+/g, " ")}`);
    process.exitCode = 1;
  }
}
