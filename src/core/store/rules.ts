import { REASON_CATALOG } from "#core/reason-catalog.ts";
import { appendJsonl, readJsonl } from "#core/store/jsonl.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  type GradeRunRow,
  type RuleChange,
  ruleChangeSchema,
} from "#core/store/schemas.ts";

export function ruleDescription(code: string): (typeof REASON_CATALOG)[string] {
  const description = Object.hasOwn(REASON_CATALOG, code)
    ? REASON_CATALOG[code]
    : undefined;
  return description?.defaultSeverity === "info" ? undefined : description;
}

export async function readRuleChanges(
  projectRoot: string
): Promise<RuleChange[]> {
  const rows = await readJsonl(storePaths(projectRoot).rules, ruleChangeSchema);
  // Git union merges can interleave events. Keep append order for equal timestamps.
  return rows.sort((left, right) => left.at.localeCompare(right.at));
}

export async function appendRuleChanges(
  projectRoot: string,
  changes: RuleChange[]
): Promise<void> {
  const rows = changes.map((change) => {
    const parsed = ruleChangeSchema.safeParse(change);
    if (!parsed.success)
      throw new Error(`Invalid rule history for ${change.code}.`);
    return parsed.data;
  });
  await appendJsonl(storePaths(projectRoot).rules, rows);
}

export function activeRules(
  changes: readonly RuleChange[]
): Map<string, string> {
  const active = new Map<string, string>();
  for (const { code, action, at } of changes) {
    if (action === "remove") active.delete(code);
    else if (!active.has(code) && ruleDescription(code)) active.set(code, at);
  }
  return active;
}

export function formatRule(code: string, run: GradeRunRow | undefined): string {
  const rule = ruleDescription(code);
  if (!rule) throw new Error(`Unknown Taro rule ${code}.`);
  const lines = [`### ${rule.title}`];
  if (run) {
    const affected = run.reasons[code]?.files ?? 0;
    const share = run.files ? (100 * affected) / run.files : 0;
    lines.push(
      `Found in ${affected} of ${run.files} test files (${share.toFixed(1)}%), measured on ${run.createdAt.slice(0, 10)}`
    );
  }
  lines.push(rule.fix);
  if (rule.example) {
    lines.push(
      `Bad\n\n\`\`\`tsx\n${rule.example.bad}\n\`\`\``,
      `Good\n\n\`\`\`tsx\n${rule.example.good}\n\`\`\``
    );
  }
  return lines.join("\n\n");
}
