"use client";

import { Button } from "@ui-sdk/react/button";

import { reportGradeSchema, type ReportData } from "../../../src/report/schema";
import { Hint } from "./controls";
import { DataTable, fileCount, numeric, percentage } from "./presentation";

type Counts = ReportData["summary"]["gradeCounts"];
type Grade = keyof Counts;
const colors: Record<Grade, string> = {
  A: "fill-grade-a",
  B: "fill-grade-b",
  C: "fill-grade-c",
  D: "fill-grade-d",
  F: "fill-grade-f",
};

export function GradeBar({
  counts,
  total,
  onGrade,
}: {
  counts: Counts;
  total: number;
  onGrade: (grade: Grade) => void;
}) {
  const max = Math.max(1, ...Object.values(counts));
  const rows = reportGradeSchema.options.map((grade) => ({
    grade,
    count: counts[grade],
    share: total ? counts[grade] / total : 0,
  }));

  return (
    <>
      <ul className="mt-3 grid gap-2">
        {rows.map(({ grade, count, share }) => (
          <li
            key={grade}
            className="grid grid-cols-[2rem_1fr_4rem_3.5rem] items-center gap-3 text-sm tabular-nums"
          >
            <span className="relative">
              <Hint
                label={grade}
                className="w-7 rounded border border-line bg-paper font-mono"
              >{`${fileCount(count)} · ${percentage(share)}`}</Hint>
            </span>
            <Button
              type="button"
              onClick={() => onGrade(grade)}
              aria-label={`Show grade ${grade} files`}
              className="rounded bg-paper"
            >
              <svg
                aria-hidden="true"
                width="100%"
                height="12"
                viewBox="0 0 100 12"
                preserveAspectRatio="none"
              >
                <rect
                  x="0"
                  y="0"
                  height="12"
                  width={(100 * count) / max}
                  className={`${colors[grade]} ${count ? "stroke-control" : ""}`}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            </Button>
            <span className="text-right font-mono">{numeric(count)}</span>
            <span className="text-right text-muted">{percentage(share)}</span>
          </li>
        ))}
      </ul>
      <DataTable
        hidden
        caption="Grade distribution"
        headers={[{ label: "Grade" }, { label: "Files" }, { label: "Share" }]}
      >
        <tbody>
          {rows.map(({ grade, count, share }) => (
            <tr key={grade}>
              <th scope="row">{grade}</th>
              <td>{count}</td>
              <td>{percentage(share)}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </>
  );
}
