"use client";

import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Input } from "@ui-sdk/react/input";
import {
  Pagination,
  PaginationItem,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
} from "@ui-sdk/react/pagination";
import { useSelector } from "@xstate/react";
import type { ActorRefFrom } from "xstate";

import { reportGradeSchema, type ReportData } from "../../../src/report/schema";
import {
  findingScope,
  fixBrief,
  shellPath,
  type Pattern,
} from "../../lib/evidence";
import {
  negativeFindings,
  PAGE_SIZE,
  type ReportFile,
  type SortKey,
} from "../../lib/files";
import type { filesMachine } from "../../machines/files";
import { dispatch, filesEventSchema } from "../../schemas/events";
import { FilterSelect, Hint } from "../shared/controls";
import { CopyButton } from "../shared/copy-button";
import { DataTable, dateLabel, Empty, numeric } from "../shared/presentation";

export const filesTitle = "What do I fix today?";

const columns: { key: SortKey; label: string }[] = [
  { key: "path", label: "File" },
  { key: "score", label: "Score" },
  { key: "grade", label: "Grade" },
  { key: "findings", label: "Findings" },
  { key: "points", label: "Points" },
  { key: "churn", label: "Churn" },
];

function FileDetail({
  file,
  patterns,
}: {
  file: ReportFile;
  patterns: ReadonlyMap<string, Pattern>;
}) {
  const findings = negativeFindings(file);
  return (
    <section
      className="grid gap-5 p-2 md:grid-cols-2"
      aria-label="File details"
    >
      <div>
        <p className="font-medium">
          {file.overall} {file.grade}
          {file.gradeCappedBy &&
            ` (capped: ${patterns.get(file.gradeCappedBy)?.title ?? file.gradeCappedBy})`}
        </p>
        {file.requiresReview && (
          <p className="mt-1 text-was">Review required</p>
        )}
        <h3 className="eyebrow mt-3">Dimensions</h3>
        <dl className="mt-1 grid gap-1.5">
          {Object.entries(file.dimensions).map(([dimension, score]) => (
            <div
              key={dimension}
              className="flex justify-between gap-2 border-b border-line-soft py-1"
            >
              <dt className="capitalize">{dimension}</dt>
              <dd className="font-mono">{score}</dd>
            </div>
          ))}
        </dl>
        <h3 className="eyebrow mt-4">Score history</h3>
        <ul
          aria-label="Score history"
          className="mt-1 grid gap-1 font-mono text-xs text-muted"
        >
          {file.history.map((point, index) => (
            <li key={`${point.createdAt}-${index}`}>
              {dateLabel(point.createdAt)} · {point.overall} · rubric v
              {point.rubricVersion}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="eyebrow">Scoring reasons</h3>
        {findings.length ? (
          <ul className="mt-1 divide-y divide-line-soft">
            {findings.map((finding, index) => {
              const pattern = patterns.get(finding.code);
              const scope = findingScope(finding);
              return (
                <li
                  key={`${finding.code}-${index}`}
                  className="grid gap-1 py-2"
                >
                  <span className="font-medium">
                    {pattern?.title ?? finding.code}
                  </span>
                  <span className="font-mono text-xs text-muted">
                    {[
                      scope,
                      finding.lines?.length
                        ? `Lines ${finding.lines.join(", ")}`
                        : null,
                      `${numeric(finding.points)} pts`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {pattern?.fix && <span>{pattern.fix}</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-muted">This file has no negative findings.</p>
        )}
      </div>
    </section>
  );
}

export function Files({
  actor,
  data,
  patterns,
}: {
  actor: ActorRefFrom<typeof filesMachine>;
  data: ReportData;
  patterns: ReadonlyMap<string, Pattern>;
}) {
  const state = useSelector(actor, (snapshot) => snapshot);
  const { filters, rows, page, expanded } = state.context;
  const send = (event: unknown) => dispatch(actor, filesEventSchema, event);
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const top = rows[0];
  const availablePatterns = data.patterns.filter(({ files }) => files > 0);
  const ungraded = data.ungraded.filter(({ folder, testFile }) => {
    const query = filters.text.trim().toLowerCase();
    return (
      folder.toLowerCase().includes(query) ||
      testFile.toLowerCase().includes(query)
    );
  });
  const pageCount = Math.ceil(rows.length / PAGE_SIZE);
  return (
    <>
      <h2 className="text-2xl">{filesTitle}</h2>
      <div className="no-print mt-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          <span className="eyebrow">Path</span>
          <Input
            type="search"
            value={filters.text}
            maxLength={200}
            autoComplete="off"
            placeholder="Search by path"
            onChange={(event) =>
              send({ type: "SEARCH", text: event.currentTarget.value })
            }
            className="rounded-md border border-control px-3 py-2 font-mono text-sm"
          />
        </label>
        <FilterSelect
          label="Grade"
          value={filters.grade}
          options={[
            { value: "all", label: "All grades" },
            ...reportGradeSchema.options.map((grade) => ({
              value: grade,
              label: grade,
            })),
          ]}
          onChange={(grade) => send({ type: "GRADE", grade })}
        />
        <FilterSelect
          label="Pattern"
          value={filters.code ?? "*"}
          options={[
            { value: "*", label: "All patterns" },
            ...availablePatterns.map(({ code, title }) => ({
              value: code,
              label: title,
            })),
          ]}
          onChange={(code) =>
            send({ type: "FILTER", code: code === "*" ? null : code })
          }
        />
        <Button
          type="button"
          className="button"
          onClick={() => send({ type: "CLEAR" })}
        >
          Clear filters
        </Button>
        <p aria-live="polite" className="ml-auto text-sm text-muted">
          {numeric(rows.length)} of {numeric(data.summary.gradedCount)} graded
          files
        </p>
      </div>
      <div className="mt-4">
        <DataTable
          caption="Graded test files"
          headers={[
            ...columns.map(({ key, label }) => ({
              label: (
                <Button
                  type="button"
                  className="rounded-sm"
                  onClick={() => send({ type: "SORT", key })}
                >
                  {label}
                  {filters.key === key && (
                    <span aria-hidden="true">
                      {" "}
                      {filters.direction === "asc" ? "↑" : "↓"}
                    </span>
                  )}
                </Button>
              ),
              sort:
                filters.key === key
                  ? filters.direction === "asc"
                    ? ("ascending" as const)
                    : ("descending" as const)
                  : ("none" as const),
            })),
            { label: <span className="sr-only">Actions</span> },
          ]}
        >
          {visible.map((file) => {
            const capTitle =
              file.gradeCappedBy &&
              (patterns.get(file.gradeCappedBy)?.title ?? file.gradeCappedBy);
            return (
              <Collapsible
                key={file.fileId}
                render={<tbody />}
                open={expanded.has(file.fileId)}
                onOpenChange={(open) =>
                  send({ type: "EXPAND", id: file.fileId, open })
                }
              >
                <tr>
                  <th scope="row" className="min-w-48 font-normal">
                    <CollapsibleTrigger className="text-left font-mono text-xs text-taro underline-offset-2 hover:underline">
                      <span aria-hidden="true" className="mr-2">
                        {expanded.has(file.fileId) ? "▾" : "▸"}
                      </span>
                      {file.testFile}
                    </CollapsibleTrigger>
                  </th>
                  <td className="font-mono">{file.overall}</td>
                  <td>
                    {capTitle ? (
                      <div className="flex min-w-32 flex-wrap items-baseline gap-1">
                        <span className="font-mono">{file.grade}</span>
                        <Hint
                          label={`(capped: ${capTitle})`}
                          className="text-left text-xs text-was underline decoration-dotted"
                        >
                          A blocker caps this file’s grade at B.
                        </Hint>
                      </div>
                    ) : (
                      <span className="font-mono">{file.grade}</span>
                    )}
                  </td>
                  <td className="font-mono">{negativeFindings(file).length}</td>
                  <td className="font-mono">{numeric(file.points)}</td>
                  <td className="font-mono">{numeric(file.churn90d)}</td>
                  <td className="whitespace-nowrap">
                    <CopyButton
                      text={fixBrief(file, patterns)}
                      label="Copy fix brief"
                    />
                  </td>
                </tr>
                <CollapsiblePanel
                  render={<tr />}
                  keepMounted
                  className="file-detail bg-paper"
                >
                  <td colSpan={7}>
                    <FileDetail file={file} patterns={patterns} />
                  </td>
                </CollapsiblePanel>
              </Collapsible>
            );
          })}
        </DataTable>
        {state.matches("empty") && (
          <div className="mt-3">
            <Empty
              title={
                data.files.length
                  ? "No files match your filters"
                  : "No graded files"
              }
            >
              {data.files.length ? (
                "Change the path, grade, or pattern filter."
              ) : (
                <>
                  Run <code>taro grade --all</code> to grade this package.
                </>
              )}
            </Empty>
          </div>
        )}
      </div>
      {!data.meta.hasGit ? (
        <p className="mt-3 text-sm text-muted">
          No Git repository. Churn and creation dates are unavailable.
        </p>
      ) : (
        <p className="mt-3 text-sm text-muted">
          Churn counts commits to linked source files over 90 days.
        </p>
      )}
      {pageCount > 1 && (
        <Pagination
          className="no-print mt-3"
          aria-label="Graded file pages"
          page={page + 1}
          pageCount={pageCount}
          onPageChange={(value) => send({ type: "PAGE", page: value - 1 })}
        >
          <PaginationList className="flex items-center gap-3">
            <PaginationItem>
              <PaginationPrevious className="button">
                Previous
              </PaginationPrevious>
            </PaginationItem>
            <PaginationItem className="text-sm">
              Page {page + 1} of {pageCount}
            </PaginationItem>
            <PaginationItem>
              <PaginationNext className="button">Next</PaginationNext>
            </PaginationItem>
          </PaginationList>
        </Pagination>
      )}
      {top && (
        <div className="mt-5">
          <CopyButton
            text={fixBrief(top, patterns)}
            label="Copy fix brief for the top file"
            primary
          />
        </div>
      )}
      {data.ungraded.length > 0 && (
        <section className="mt-6" aria-label="Ungraded RTL files">
          <h3 className="eyebrow">Ungraded RTL files</h3>
          <p className="my-2 text-sm text-muted">
            {numeric(ungraded.length)} of {numeric(data.ungraded.length)}{" "}
            ungraded files
          </p>
          <ul className="grid gap-2">
            {ungraded.slice(0, PAGE_SIZE).map(({ testFile, folder }) => (
              <li
                key={testFile}
                className="flex flex-wrap justify-between gap-2 break-all rounded border border-line p-2 font-mono text-xs"
              >
                <span>{testFile}</span>
                <span>taro grade {shellPath(folder)}</span>
              </li>
            ))}
          </ul>
          {ungraded.length > PAGE_SIZE && (
            <p className="mt-2 text-sm text-muted">
              Search by path to narrow the list.
            </p>
          )}
        </section>
      )}
    </>
  );
}
