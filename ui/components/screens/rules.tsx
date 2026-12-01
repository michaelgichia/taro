"use client";

import type { ReportData } from "../../../src/report/schema";
import { ruleCommand, sortPatterns, type Pattern } from "../../lib/evidence";
import { CopyButton } from "../shared/copy-button";
import {
  DataTable,
  Empty,
  fileCount,
  numeric,
  percentage,
} from "../shared/presentation";

export const rulesTitle = "What stops it coming back?";
const verdicts = {
  "too-early": "Too early",
  working: "Working",
  "not-working": "Not working",
};
type Rule = ReportData["ruleEffects"][number];

function Cohort({ cohort }: { cohort: Rule["before"] }) {
  return (
    <>
      {percentage(cohort.share)}{" "}
      <span className="whitespace-nowrap text-muted">
        ({numeric(cohort.affected)} of {numeric(cohort.files)})
      </span>
    </>
  );
}

export function RuleTable({
  rules,
  patterns,
  actions,
}: {
  rules: Rule[];
  patterns: ReadonlyMap<string, Pattern>;
  actions?: boolean;
}) {
  if (!rules.length)
    return (
      <Empty title="No rules in force">
        Run <code>taro rules</code> to write guidance to your agent instruction
        files.
      </Empty>
    );
  const excluded = Math.max(
    ...rules.map((rule) => rule.excludedWithoutCreationDate)
  );
  return (
    <>
      <DataTable
        caption="Rule cohorts and verdicts"
        headers={[
          { label: "Pattern" },
          { label: "Before" },
          { label: "Since" },
          { label: "Verdict" },
          ...(actions
            ? [{ label: <span className="sr-only">Actions</span> }]
            : []),
        ]}
      >
        <tbody>
          {rules.map((rule) => {
            const command = ruleCommand("remove", rule.code);
            return (
              <tr key={rule.code}>
                <th scope="row">
                  {patterns.get(rule.code)?.title ?? rule.code}
                </th>
                <td>
                  <Cohort cohort={rule.before} />
                </td>
                <td>
                  <Cohort cohort={rule.since} />
                </td>
                <td
                  className={
                    rule.verdict === "working"
                      ? "text-taro"
                      : rule.verdict === "not-working"
                        ? "text-was"
                        : "text-muted"
                  }
                >
                  {verdicts[rule.verdict]}
                </td>
                {actions && (
                  <td className="whitespace-nowrap">
                    {command && (
                      <CopyButton text={command} label="Copy remove command" />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      {excluded > 0 && (
        <p className="mt-2 text-xs text-muted">
          {numeric(excluded)} files excluded because no Git creation date was
          recorded.
        </p>
      )}
    </>
  );
}

export function Rules({
  data,
  patterns,
}: {
  data: ReportData;
  patterns: ReadonlyMap<string, Pattern>;
}) {
  const ruled = new Set(data.ruleEffects.map(({ code }) => code));
  const gaps = sortPatterns(data.patterns, "points").flatMap((pattern) => {
    const command = pattern.ruleBlock && ruleCommand("add", pattern.code);
    return pattern.files && !ruled.has(pattern.code) && command
      ? [{ pattern, command }]
      : [];
  });
  return (
    <>
      <h2 className="text-2xl">{rulesTitle}</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        Run a copied command from your package to update the managed rule block.
      </p>
      <section className="card mt-4">
        <h3 className="eyebrow mb-3">Rules in force</h3>
        <RuleTable rules={data.ruleEffects} patterns={patterns} actions />
      </section>
      <section className="card mt-5">
        <h3 className="eyebrow mb-3">Costly patterns with no rule yet</h3>
        {gaps.length ? (
          <ul className="divide-y divide-line-soft">
            {gaps.map(({ pattern, command }) => (
              <li
                key={pattern.code}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div>
                  <p className="text-sm font-medium">{pattern.title}</p>
                  <p className="font-mono text-xs text-muted">
                    {numeric(pattern.points)} pts · {numeric(pattern.files)}{" "}
                    files
                  </p>
                </div>
                <CopyButton text={command} label="Copy add command" />
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No unruled patterns with catalogue guidance" />
        )}
      </section>
      <div className="mt-5">
        <CopyButton text="taro rules" label="Copy taro rules command" primary />
      </div>
    </>
  );
}
