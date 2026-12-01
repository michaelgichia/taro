import { readdir, readFile } from "node:fs/promises";

import { expect, it } from "vitest";

import { REASON_CATALOG } from "#core/reason-catalog.ts";
import { detectRepoContractIssues } from "#core/repo-contracts.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";

it("assigns a unique catalogue title to each reason code", () => {
  const titles = Object.values(REASON_CATALOG).map((reason) => reason?.title);
  expect(titles).toEqual([...new Set(titles)]);
});

it("catalogues reason codes from scorer source and rubric fixtures", async () => {
  const fixtures = new URL("../../../tests/fixtures/rubric/", import.meta.url);
  const [generator, grader, fixtureNames] = await Promise.all([
    readFile(new URL("../scorer.ts", import.meta.url), "utf8"),
    readFile(new URL("../existing-test-grader.ts", import.meta.url), "utf8"),
    readdir(fixtures),
  ]);
  const expected = new Set([
    ...[...generator.matchAll(/\bcreateReason\(\s*"([^"]+)"/gu)].map(
      ([, code]) => code
    ),
    ...[...(generator + grader).matchAll(/\bcode: "([^"]+)"/gu)].map(
      ([, code]) => code
    ),
    ...[...grader.matchAll(/^ {2}"([^"]+)": \{/gmu)].map(([, code]) => code),
  ]);
  for (const fixture of fixtureNames.filter((name) =>
    name.endsWith(".test.tsx")
  )) {
    const code = await readFile(new URL(fixture, fixtures), "utf8");
    const score = scoreTestQuality(code, { queryEvidencePolicy: "code-only" });
    for (const reason of [
      ...score.families.generation.reasons,
      ...score.families.grading.reasons,
      ...detectRepoContractIssues(code),
    ]) {
      expected.add(reason.code);
    }
  }
  expect([...expected].filter((code) => !REASON_CATALOG[code])).toEqual([]);
  expect([...expected].filter((code) => /-\d+$/u.test(code))).toEqual([]);
});
