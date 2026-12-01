import { cpus } from "node:os";

import { Command } from "commander";

import { parseMinScoreOption } from "#cli/commands/min-score.ts";

export type GradeSelection =
  | { kind: "paths"; paths: string[] }
  | { kind: "all" }
  | { kind: "changed"; baseRef: string };

export type GradeOptions = {
  selection: GradeSelection;
  minScore: number | null;
  ratchet: boolean;
  updateBaseline: boolean;
  force: boolean;
  format: "text" | "json" | "markdown";
  output?: string;
  coverage?: string;
  write: boolean;
  concurrency: number;
};

type GradeFlags = Omit<
  GradeOptions,
  "selection" | "minScore" | "format" | "concurrency"
> & {
  all?: boolean;
  changed?: string;
  minScore?: string;
  format: string;
  concurrency: string;
};

function parseGradeOptions(paths: string[], flags: GradeFlags): GradeOptions {
  if (
    [paths.length > 0, Boolean(flags.all), flags.changed !== undefined].filter(
      Boolean
    ).length !== 1
  ) {
    throw new Error(
      "Select exactly one of paths, --all, or --changed <base-ref>."
    );
  }
  if (flags.force && !flags.updateBaseline)
    throw new Error("--force requires --update-baseline.");
  if (!flags.write && flags.updateBaseline)
    throw new Error("--update-baseline cannot be used with --no-write.");
  const { format } = flags;
  if (format !== "text" && format !== "json" && format !== "markdown") {
    throw new Error("--format must be text, json, or markdown.");
  }
  const concurrency = Number(flags.concurrency);
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error("--concurrency must be a positive integer.");
  }
  const selection: GradeSelection = flags.all
    ? { kind: "all" }
    : flags.changed !== undefined
      ? { kind: "changed", baseRef: flags.changed }
      : { kind: "paths", paths };

  return {
    selection,
    minScore: parseMinScoreOption(flags.minScore),
    ratchet: Boolean(flags.ratchet),
    updateBaseline: Boolean(flags.updateBaseline),
    force: Boolean(flags.force),
    format,
    output: flags.output,
    coverage: flags.coverage,
    write: flags.write,
    concurrency,
  };
}

export function createPublicGradeCommand(
  execute: (options: GradeOptions) => Promise<number>
): Command {
  return new Command("grade")
    .description("Grade React Testing Library tests")
    .argument("[paths...]", "Test files or directories")
    .option(
      "--all",
      "Grade all RTL test files in the current package or workspace"
    )
    .option(
      "--changed <base-ref>",
      "Grade RTL tests changed between the base ref and HEAD"
    )
    .option("--min-score <n>", "Fail when a score is below this threshold")
    .option("--ratchet", "Fail when a score is below its saved baseline")
    .option(
      "--update-baseline",
      "Raise the saved baselines to the current scores"
    )
    .option("--force", "Allow baseline updates to lower a saved score")
    .option(
      "--format <format>",
      "Output format (text, json, or markdown)",
      "text"
    )
    .option("--output <file>", "Write the formatted result to this file")
    .option(
      "--coverage <path>",
      "Read Istanbul coverage for a writing --all run"
    )
    .option("--no-write", "Skip writing grade snapshots and run history")
    .option(
      "--concurrency <n>",
      "Maximum concurrent grading tasks",
      String(Math.max(cpus().length, 1))
    )
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .action(async (paths: string[], flags: GradeFlags) => {
      try {
        process.exitCode = await execute(parseGradeOptions(paths, flags));
      } catch (error) {
        process.stderr.write(
          `[taro] ${error instanceof Error ? error.message : String(error)}\n`
        );
        process.exitCode = 2;
      }
    });
}
