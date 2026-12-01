import { join } from "node:path";

import { Command } from "commander";
import { z } from "zod";

import { shortGitCommit } from "#core/git-paths.ts";
import {
  resolveOwnedPath,
  resolveTaroPackageRoot,
} from "#core/package-root.ts";
import { ensureStoreGitFiles } from "#core/store/gitfiles.ts";
import { readStoreText, writeStoreText } from "#core/store/io.ts";
import { touchManifest } from "#core/store/manifest.ts";
import { checkGradeStorePaths } from "#core/store/paths.ts";
import {
  activeRules,
  appendRuleChanges,
  readRuleChanges,
  ruleDescription,
} from "#core/store/rules.ts";
import { readGradeRuns } from "#core/store/runs.ts";
import type { GradeRunRow, RuleChange } from "#core/store/schemas.ts";
import { serializeStoreWrite } from "#core/store/state-compatibility.ts";

const startMarker = "<!-- taro:rules:start -->";
const endMarker = "<!-- taro:rules:end -->";
const codeSchema = z
  .string()
  .refine(
    (code) => Boolean(ruleDescription(code)),
    "Expected a negative reason code from the catalogue."
  );
const rulesOptionsSchema = z
  .object({
    top: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    add: codeSchema.optional(),
    remove: codeSchema.optional(),
    check: z.boolean().default(false),
    dryRun: z.boolean().default(false),
    create: z.boolean().default(false),
  })
  .refine(
    (options) => options.add === undefined || options.add !== options.remove,
    { message: "--add and --remove require different codes." }
  )
  .refine((options) => !(options.check && options.dryRun), {
    message: "Choose either --check or --dry-run.",
  });
type RulesOptions = z.infer<typeof rulesOptionsSchema>;

function formatRule(code: string, run: GradeRunRow | undefined): string {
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

function replaceManagedBlock(contents: string, body: string): string {
  const eol = contents.match(/\r?\n/u)?.[0] ?? "\n";
  const starts = [...contents.matchAll(/^<!-- taro:rules:start -->\r?$/gmu)];
  const ends = [...contents.matchAll(/^<!-- taro:rules:end -->\r?$/gmu)];
  const block = [startMarker, ...(body ? [body] : []), endMarker]
    .join("\n")
    .replaceAll("\n", eol);
  if (!contents.includes(startMarker) && !contents.includes(endMarker)) {
    const separator = contents && !contents.endsWith("\n") ? eol : "";
    return contents + separator + block + eol;
  }
  if (
    starts.length !== 1 ||
    ends.length !== 1 ||
    starts[0]!.index >= ends[0]!.index
  ) {
    throw new Error(
      "Expected one ordered pair of Taro rule markers on their own lines."
    );
  }
  return (
    contents.slice(0, starts[0]!.index) +
    block +
    contents.slice(ends[0]!.index + endMarker.length)
  );
}

async function updateRules(
  projectRoot: string,
  options: RulesOptions
): Promise<number> {
  await checkGradeStorePaths(projectRoot);
  const [runs, history] = await Promise.all([
    readGradeRuns(projectRoot),
    readRuleChanges(projectRoot),
  ]);
  const latest = runs
    .filter((run) => run.scope === "all")
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .at(-1);
  const explicit = new Map(
    history
      .filter(({ automatic }) => !automatic)
      .map(({ code, action }) => [code, action])
  );
  const at = new Date().toISOString();
  const commit =
    options.check || options.dryRun ? null : await shortGitCommit(projectRoot);
  const changes: RuleChange[] = [];
  for (const [action, code] of [
    ["add", options.add],
    ["remove", options.remove],
  ] as const) {
    if (code && explicit.get(code) !== action) {
      explicit.set(code, action);
      changes.push({ code, action, at, commit });
    }
  }
  const selected = new Set(
    Object.entries(latest?.reasons ?? {})
      .filter(([code]) => ruleDescription(code))
      .sort(
        ([leftCode, left], [rightCode, right]) =>
          right.points - left.points || leftCode.localeCompare(rightCode)
      )
      .slice(0, options.top)
      .map(([code]) => code)
  );
  for (const [code, action] of explicit) {
    if (action === "add") selected.add(code);
    else selected.delete(code);
  }
  const body = [...selected]
    .map((code) => formatRule(code, latest))
    .join("\n\n");
  if (options.dryRun) {
    process.stdout.write(replaceManagedBlock("", body));
    return 0;
  }

  const documents = [];
  let targets = 0;
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    const path = join(projectRoot, name);
    await resolveOwnedPath(projectRoot, path);
    const contents = await readStoreText(path);
    if (contents === null && !options.create) continue;
    targets += 1;
    let next;
    try {
      next = replaceManagedBlock(contents ?? "", body);
    } catch (error) {
      throw new Error(
        `${name}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (contents !== next) documents.push({ path, next });
  }
  if (options.check) {
    if (documents.length)
      process.stderr.write(
        "[taro] Managed rules are out of date. Run taro rules.\n"
      );
    return Number(documents.length > 0);
  }

  if (!targets) {
    process.stderr.write(
      "[taro] No agent instruction files found. Run taro rules --create.\n"
    );
    return 0;
  }
  const current = activeRules([...history, ...changes]);
  for (const code of current.keys()) {
    if (!selected.has(code))
      changes.push({ code, action: "remove", at, commit, automatic: true });
  }
  for (const code of selected) {
    if (!current.has(code))
      changes.push({ code, action: "add", at, commit, automatic: true });
  }
  for (const { path, next } of documents) await writeStoreText(path, next);
  if (changes.length) {
    await ensureStoreGitFiles(projectRoot);
    await appendRuleChanges(projectRoot, changes);
    await touchManifest(projectRoot, at);
  }
  return 0;
}

export function createRulesCommand(): Command {
  return new Command("rules")
    .description("Synchronize managed test rules from grading history")
    .option("--top <n>", "Number of highest-cost patterns to include", "5")
    .option("--add <code>", "Pin a reason in the managed block")
    .option("--remove <code>", "Remove a reason from the managed block")
    .option("--check", "Exit 1 when an existing managed block is out of date")
    .option("--dry-run", "Print the managed block without writing")
    .option("--create", "Create missing agent instruction files")
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .action(async (raw: unknown) => {
      const parsed = rulesOptionsSchema.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const option = issue?.path[0] ? `--${String(issue.path[0])}: ` : "";
        process.stderr.write(
          `[taro] ${option}${issue?.message ?? "Invalid rules options."}\n`
        );
        process.exitCode = 2;
        return;
      }
      try {
        const root = await resolveTaroPackageRoot(process.cwd());
        process.exitCode = await serializeStoreWrite(root, () =>
          updateRules(root, parsed.data)
        );
      } catch (error) {
        process.stderr.write(
          `[taro] ${error instanceof Error ? error.message : String(error)}\n`
        );
        process.exitCode = 2;
      }
    });
}
