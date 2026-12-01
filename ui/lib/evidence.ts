import type { ReportData } from "../../src/report/schema";
import { negativeFindings, type ReportFile } from "./files";

export type Pattern = ReportData["patterns"][number];
export type Run = ReportData["runs"][number];

export function sortPatterns(patterns: Pattern[], by: "files" | "points") {
  const other = by === "points" ? "files" : "points";
  return [...patterns].sort(
    (a, b) =>
      b[by] - a[by] || b[other] - a[other] || a.code.localeCompare(b.code)
  );
}

export function findingScope({
  affected,
  total,
  unit,
}: ReportFile["reasons"][number]) {
  return affected === undefined || total === undefined
    ? null
    : `${affected} of ${total}${unit ? " " + unit : ""}`;
}

export function shellPath(path: string) {
  return /^[\w./-]+$/u.test(path)
    ? `./${path}`
    : `'./${path.replaceAll("'", "'\\''")}'`;
}

export function fixBrief(
  file: ReportFile,
  patterns: ReadonlyMap<string, Pattern>
) {
  const cap = file.gradeCappedBy && patterns.get(file.gradeCappedBy)?.title;
  return [
    `Taro fix brief for ${file.testFile}`,
    `Score ${file.overall}/100 · Grade ${file.grade}${cap ? ` (capped: ${cap})` : ""}`,
    ...negativeFindings(file).map((reason) => {
      const pattern = patterns.get(reason.code);
      const scope = findingScope(reason);
      return [
        `- ${pattern?.title ?? reason.code} (${reason.code})`,
        scope ? `  ${scope}` : null,
        reason.lines?.length ? `  Lines ${reason.lines.join(", ")}` : null,
        pattern?.fix ? `  ${pattern.fix}` : null,
      ]
        .filter(Boolean)
        .join("\n");
    }),
    "Keep behavior coverage and do not delete tests.",
    `Re-grade with: taro grade ${shellPath(file.testFile)}`,
  ].join("\n\n");
}

export function ruleCommand(action: "add" | "remove", code: string) {
  return /^[a-z0-9-]+$/u.test(code) ? `taro rules --${action} ${code}` : null;
}

export function trendRuns(runs: Run[], range: "30" | "90" | "all") {
  const last = runs.at(-1);
  if (!last || range === "all") return runs;
  const since = Date.parse(last.createdAt) - Number(range) * 86_400_000;
  return runs.filter(({ createdAt }) => Date.parse(createdAt) >= since);
}

export function scoreErosion(files: ReportFile[]) {
  return files
    .flatMap((file) =>
      file.baseline !== null && file.overall < file.baseline
        ? [
            {
              file,
              baseline: file.baseline,
              loss: file.baseline - file.overall,
            },
          ]
        : []
    )
    .sort(
      (a, b) =>
        b.loss - a.loss || a.file.testFile.localeCompare(b.file.testFile)
    );
}

export function coverageShare(coverage: ReportData["summary"]["coverage"]) {
  return coverage?.coverable
    ? coverage.coveredLines / coverage.coverable
    : null;
}
