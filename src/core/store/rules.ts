import { REASON_CATALOG } from "#core/reason-catalog.ts";
import { appendJsonl, readJsonl } from "#core/store/jsonl.ts";
import { storePaths } from "#core/store/paths.ts";
import { type RuleChange, ruleChangeSchema } from "#core/store/schemas.ts";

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
