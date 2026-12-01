"use client";

import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { useSelector } from "@xstate/react";
import type { ActorRefFrom } from "xstate";

import type { Pattern } from "../../lib/evidence";
import type { patternsMachine } from "../../machines/patterns";
import type { ruleSheetMachine } from "../../machines/rule-sheet";
import {
  dispatch,
  patternsEventSchema,
  ruleSheetEventSchema,
} from "../../schemas/events";
import { Segments } from "../shared/controls";
import { CopyButton } from "../shared/copy-button";
import { Empty, fileCount, numeric, percentage } from "../shared/presentation";

export const patternsTitle = "What costs us most?";

function RuleSheet({
  actor,
  pattern,
  lookup,
}: {
  actor: ActorRefFrom<typeof ruleSheetMachine>;
  pattern: Pattern;
  lookup: ReadonlyMap<string, Pattern>;
}) {
  const state = useSelector(actor, (snapshot) => snapshot);
  const block = lookup.get(state.context.code ?? "")?.ruleBlock;
  return (
    <Dialog
      open={state.matches("open")}
      onOpenChange={(open) =>
        dispatch(
          actor,
          ruleSheetEventSchema,
          open ? { type: "OPEN", code: pattern.code } : { type: "CLOSE" }
        )
      }
    >
      <DialogTrigger className="button button-primary no-print">
        Preview the rule
      </DialogTrigger>
      <DialogBackdrop className="no-print fixed inset-0 z-40 bg-ink/35" />
      <DialogContent className="no-print fixed inset-y-0 right-0 z-40 w-full max-w-xl overflow-y-auto border-l border-line bg-surface p-6 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle className="font-display text-2xl">
            Rule for agents
          </DialogTitle>
          <DialogClose className="button">Close</DialogClose>
        </div>
        <DialogDescription className="mt-2 text-sm text-muted">
          Preview for the managed block in AGENTS.md and CLAUDE.md.
        </DialogDescription>
        {block && (
          <>
            <pre className="code-block my-5">{block}</pre>
            <CopyButton text={block} label="Copy rule block" />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Patterns({
  actor,
  sheet,
  lookup,
  total,
  onFiles,
}: {
  actor: ActorRefFrom<typeof patternsMachine>;
  sheet: ActorRefFrom<typeof ruleSheetMachine>;
  lookup: ReadonlyMap<string, Pattern>;
  total: number;
  onFiles: (code: string) => void;
}) {
  const state = useSelector(actor, (snapshot) => snapshot);
  const { patterns, selected } = state.context;
  const pattern = selected && lookup.get(selected);
  const order = state.matches("byPoints") ? "points" : "files";
  return (
    <>
      <h2 className="text-2xl">{patternsTitle}</h2>
      {pattern ? (
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div>
            <Segments
              label="Pattern ordering"
              value={order}
              options={[
                { label: "Files", value: "files" },
                { label: "Points recoverable", value: "points" },
              ]}
              onChange={(value) =>
                dispatch(actor, patternsEventSchema, {
                  type: "ORDER",
                  order: value,
                })
              }
            />
            <Listbox
              aria-label="Ranked patterns"
              className="mt-3 grid gap-1.5"
              value={selected}
              onValueChange={(value) =>
                dispatch(actor, patternsEventSchema, {
                  type: "SELECT",
                  code: value,
                })
              }
            >
              {patterns.map((row) => (
                <ListboxItem
                  key={row.code}
                  value={row.code}
                  data-pattern={row.code}
                  className="cursor-pointer rounded-md border border-line px-3 py-2.5 text-sm hover:bg-paper data-highlighted:bg-paper data-selected:border-taro data-selected:bg-taro-soft"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-medium">{row.title}</span>
                    <span className="shrink-0 font-mono text-xs text-muted">
                      {order === "files"
                        ? fileCount(row.files)
                        : `${numeric(row.points)} points`}
                    </span>
                  </span>
                </ListboxItem>
              ))}
            </Listbox>
          </div>
          <section className="card min-w-0" aria-labelledby="pattern-title">
            <p className="eyebrow break-all">{pattern.code}</p>
            <h3 id="pattern-title" className="mt-1 font-display text-xl">
              {pattern.title}
            </h3>
            <dl className="my-4 grid grid-cols-3 gap-2 border-y border-line py-3 text-sm tabular-nums">
              <div>
                <dt className="text-muted">Files</dt>
                <dd className="font-mono">{numeric(pattern.files)}</dd>
              </div>
              <div>
                <dt className="text-muted">Share</dt>
                <dd className="font-mono">
                  {percentage(total ? pattern.files / total : 0)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Points</dt>
                <dd className="font-mono">{numeric(pattern.points)}</dd>
              </div>
            </dl>
            <p className="text-sm leading-relaxed">
              {pattern.fix ??
                "No catalogue guidance is available for this finding."}
            </p>
            {pattern.example ? (
              <div className="my-4 grid grid-cols-1 gap-3">
                <div>
                  <p className="mb-1 text-xs font-semibold text-was">Before</p>
                  <pre className="code-block">{pattern.example.bad}</pre>
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold text-taro">After</p>
                  <pre className="code-block">{pattern.example.good}</pre>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted">
                No catalogue example for this finding.
              </p>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {pattern.ruleBlock && (
                <RuleSheet actor={sheet} pattern={pattern} lookup={lookup} />
              )}
              <Button
                type="button"
                className="button no-print"
                onClick={() => onFiles(pattern.code)}
              >
                List the files
              </Button>
            </div>
          </section>
        </div>
      ) : (
        <div className="mt-4">
          <Empty title="No negative findings recorded">
            Grade your RTL files to populate the pattern ranking.
          </Empty>
        </div>
      )}
    </>
  );
}
