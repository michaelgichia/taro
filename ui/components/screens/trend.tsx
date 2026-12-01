"use client";

import { Button } from "@ui-sdk/react/button";
import { useSelector } from "@xstate/react";
import type { ActorRefFrom } from "xstate";

import type { ReportData } from "../../../src/report/schema";
import {
  coverageShare,
  scoreErosion,
  trendRuns,
  type Pattern,
  type Run,
} from "../../lib/evidence";
import type { trendMachine } from "../../machines/trend";
import { dispatch, trendEventSchema } from "../../schemas/events";
import { Segments } from "../shared/controls";
import {
  DataTable,
  dateLabel,
  Empty,
  numeric,
  percentage,
} from "../shared/presentation";
import { RuleTable } from "./rules";

export const trendTitle = "Is it working?";

function TrendChart({ runs }: { runs: Run[] }) {
  if (!runs.length)
    return (
      <Empty title="No suite runs yet">
        Run <code>taro grade --all</code> to start recording history.
      </Empty>
    );
  const width = 800;
  const height = 230;
  const gutter = 44;
  const x = (index: number) =>
    runs.length === 1
      ? width / 2
      : gutter + ((width - 2 * gutter) * index) / (runs.length - 1);
  const y = (value: number) => height - 36 - (value * (height - 54)) / 100;
  const labelInterval = Math.max(1, Math.ceil(runs.length / 5));
  return (
    <>
      {runs.length === 1 && (
        <Empty title="Only one suite run">
          A trend line needs two runs graded with the same rubric.
        </Empty>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="mt-2 w-full"
      >
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={gutter}
              x2={width - 14}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-line"
            />
            <text
              x={gutter - 8}
              y={y(tick) + 4}
              textAnchor="end"
              className="fill-muted font-mono text-xs"
            >
              {tick}
            </text>
          </g>
        ))}
        {runs.map((run, index) => {
          const previous = runs[index - 1];
          const change =
            previous && previous.rubricVersion !== run.rubricVersion;
          return (
            <g
              key={run.runId}
              data-run={run.runId}
              data-rubric={run.rubricVersion}
            >
              {change && (
                <line
                  data-rubric-break="true"
                  x1={(x(index - 1) + x(index)) / 2}
                  x2={(x(index - 1) + x(index)) / 2}
                  y1={y(100)}
                  y2={y(0)}
                  strokeDasharray="4 4"
                  className="stroke-was"
                />
              )}
              {previous &&
                !change &&
                previous.mean !== null &&
                run.mean !== null && (
                  <line
                    data-score-segment="true"
                    data-from-rubric={previous.rubricVersion}
                    data-to-rubric={run.rubricVersion}
                    x1={x(index - 1)}
                    x2={x(index)}
                    y1={y(previous.mean)}
                    y2={y(run.mean)}
                    className="stroke-taro"
                    strokeWidth="2"
                  />
                )}
              {run.mean !== null && (
                <circle
                  cx={x(index)}
                  cy={y(run.mean)}
                  r="4"
                  className="fill-taro"
                >
                  <title>
                    {dateLabel(run.createdAt)} · {numeric(run.mean)} ·{" "}
                    {numeric(run.files)} files · rubric v{run.rubricVersion}
                  </title>
                </circle>
              )}
              {index % labelInterval === 0 && (
                <text
                  x={x(index)}
                  y={height - 14}
                  textAnchor="middle"
                  className="fill-muted font-mono text-xs"
                >
                  {dateLabel(run.createdAt).slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <p className="text-xs text-muted">
        {numeric(runs.length)} suite {runs.length === 1 ? "run" : "runs"} ·{" "}
        {numeric(runs.at(-1)?.files)} files in the latest shown run. A dashed
        marker indicates a rubric change.
      </p>
      <DataTable
        hidden
        caption="Mean score per suite run"
        headers={[
          { label: "Date" },
          { label: "Rubric" },
          { label: "Mean" },
          { label: "Files" },
        ]}
      >
        <tbody>
          {runs.map((run) => (
            <tr key={run.runId}>
              <th scope="row">{run.createdAt}</th>
              <td>{run.rubricVersion}</td>
              <td>{numeric(run.mean)}</td>
              <td>{run.files}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </>
  );
}

export function Trend({
  actor,
  data,
  patterns,
  onRules,
}: {
  actor: ActorRefFrom<typeof trendMachine>;
  data: ReportData;
  patterns: ReadonlyMap<string, Pattern>;
  onRules: () => void;
}) {
  const range = useSelector(actor, (snapshot) =>
    snapshot.matches("range30")
      ? "30"
      : snapshot.matches("range90")
        ? "90"
        : "all"
  );
  const erosion = scoreErosion(data.files);
  const before = coverageShare(data.baselineCoverage);
  const current = coverageShare(data.summary.coverage);
  const hasBaseline = data.files.some(({ baseline }) => baseline !== null);
  return (
    <>
      <h2 className="text-2xl">{trendTitle}</h2>
      <div className="no-print mt-4">
        <Segments
          label="History range"
          value={range}
          options={[
            { label: "30 days", value: "30" },
            { label: "90 days", value: "90" },
            { label: "All", value: "all" },
          ]}
          onChange={(value) =>
            dispatch(actor, trendEventSchema, { type: "RANGE", range: value })
          }
        />
      </div>
      <section className="card mt-4">
        <h3 className="eyebrow mb-3">Mean score per run</h3>
        <TrendChart runs={trendRuns(data.runs, range)} />
      </section>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <section className="card min-w-0">
          <h3 className="eyebrow mb-3">Rule effect</h3>
          <RuleTable rules={data.ruleEffects} patterns={patterns} />
        </section>
        <section className="card min-w-0">
          <h3 className="eyebrow mb-3">Erosion since baseline</h3>
          {!hasBaseline ? (
            <Empty title="No comparable score baseline">
              Save a baseline with{" "}
              <code>taro grade --all --update-baseline</code>.
            </Empty>
          ) : erosion.length ? (
            <ul className="divide-y divide-line-soft text-sm">
              {erosion.map(({ file, baseline, loss }) => (
                <li key={file.fileId} className="break-all py-2">
                  <code>{file.testFile}</code>
                  <p className="text-was">
                    {baseline} → {file.overall} · {numeric(loss)} points lost
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">
              No graded file is below its score baseline.
            </p>
          )}
          <p className="mt-3 text-sm text-muted">
            {before !== null && current !== null ? (
              <>
                Line coverage {percentage(before)} → {percentage(current)}{" "}
                (baseline run {dateLabel(data.baselineCoverage!.createdAt)})
              </>
            ) : (
              "No comparable baseline coverage recorded."
            )}
          </p>
        </section>
      </div>
      <Button
        type="button"
        onClick={onRules}
        className="button button-primary no-print mt-6"
      >
        Review rules
      </Button>
    </>
  );
}
