"use client";

import { Button } from "@ui-sdk/react/button";

import type { ReportData } from "../../../src/report/schema";
import { coverageShare } from "../../lib/evidence";
import { GradeBar } from "../shared/grade-bar";
import { Empty, numeric, percentage, StatCard } from "../shared/presentation";

export const overviewTitle = "Where are we?";

export function Overview({
  data,
  onPatterns,
  onGrade,
}: {
  data: ReportData;
  onPatterns: () => void;
  onGrade: (grade: ReportData["files"][number]["grade"]) => void;
}) {
  const { summary, runs } = data;
  const { coverage } = summary;
  const sizes = [
    ["Test lines", summary.testLines],
    ["Source lines", summary.sourceLines],
    ["Source files", summary.sourceFiles],
    ["Source files without a linked test", summary.sourceFilesWithoutTest],
  ] as const;
  return (
    <>
      <h2 className="text-2xl">{overviewTitle}</h2>
      <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="Tests graded"
          value={numeric(summary.gradedCount)}
          detail={`of ${numeric(summary.rtlTestCount)} RTL files`}
        />
        <StatCard label="Mean score" value={numeric(summary.mean)} />
        <StatCard label="Median score" value={numeric(summary.median)} />
        <StatCard label="Files at A" value={numeric(summary.gradeCounts.A)} />
        <StatCard
          label="Clean files"
          value={numeric(summary.cleanCount)}
          detail="No negative findings"
        />
      </dl>
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <section className="card">
          <h3 className="eyebrow">Grade distribution</h3>
          <GradeBar
            counts={summary.gradeCounts}
            total={summary.gradedCount}
            onGrade={onGrade}
          />
        </section>
        <section className="card">
          <h3 className="eyebrow">Lines and coverage</h3>
          <div className="mt-3 grid gap-3">
            {sizes.some(([, value]) => value !== undefined) && (
              <dl>
                {sizes.map(
                  ([label, value]) =>
                    value !== undefined && (
                      <div
                        key={label}
                        className="flex justify-between gap-2 border-b border-line-soft py-1.5 text-sm"
                      >
                        <dt>{label}</dt>
                        <dd className="font-mono">{numeric(value)}</dd>
                      </div>
                    )
                )}
              </dl>
            )}
            {coverage ? (
              <p className="text-sm">
                <strong>{percentage(coverageShare(coverage))}</strong> line
                coverage · {numeric(coverage.coveredLines)} of{" "}
                {numeric(coverage.coverable)} coverable lines
              </p>
            ) : (
              <Empty title="No coverage file recorded">
                Run{" "}
                <code>
                  taro grade --all --coverage coverage/coverage-final.json
                </code>{" "}
                with an Istanbul report.
              </Empty>
            )}
          </div>
        </section>
      </div>
      {!runs.length && (
        <div className="mt-5">
          <Empty title="No suite runs yet">
            Run <code>taro grade --all</code> to start recording history.
          </Empty>
        </div>
      )}
      <Button
        type="button"
        className="button button-primary no-print mt-6"
        onClick={onPatterns}
      >
        Show what to fix first
      </Button>
    </>
  );
}
