#!/usr/bin/env node

import { Command } from "commander";
import pc from "picocolors";

import type { InstallCommandOptions } from "#install/types.ts";
import { TARO_VERSION } from "#version.ts";

function publicName(
  command: Command,
  name: string,
  description: string
): Command {
  return command.name(name).description(description);
}

const loaders: Record<string, () => Promise<Command>> = {
  __generate: async () =>
    (await import("#cli/commands/generate.ts")).createGenerateCommand(),
  __grade: async () =>
    (await import("#cli/commands/grade.ts")).createGradeCommand(),
  __init: async () =>
    (await import("#cli/commands/init.ts")).createInitCommand(),
  __overrides: async () =>
    (await import("#cli/commands/overrides.ts")).createOverridesCommand(),
  __refresh: async () =>
    (await import("#cli/commands/refresh.ts")).createRefreshCommand(),
  __regrade: async () =>
    (await import("#cli/commands/regrade.ts")).createRegradeCommand(),
  __target: async () =>
    (await import("#cli/commands/target.ts")).createTargetCommand(),
  grade: async () =>
    (await import("#cli/commands/public-grade.ts")).createPublicGradeCommand(
      async (options) =>
        (await import("#cli/commands/grade-batch.ts")).executePublicGrade(
          options
        )
    ),
  init: async () =>
    publicName(
      (await import("#cli/commands/init.ts")).createInitCommand(),
      "init",
      "Initialize the Taro package profile"
    ),
  refresh: async () =>
    publicName(
      (await import("#cli/commands/refresh.ts")).createRefreshCommand(),
      "refresh",
      "Refresh the Taro package profile and scan cache"
    ),
  migrate: async () =>
    (await import("#cli/commands/migrate.ts")).createMigrateCommand(),
  rules: async () =>
    (await import("#cli/commands/rules.ts")).createRulesCommand(),
  report: async () =>
    (await import("#cli/commands/report.ts")).createReportCommand(),
  ci: async () =>
    (await import("#cli/commands/ci-comment.ts")).createCiCommand(),
  version: async () =>
    (await import("#cli/commands/version.ts")).createVersionCommand(),
};

async function runInstaller(): Promise<void> {
  const { applyInstallOptions, createInstallCommand, runInstallCommand } =
    await import("#cli/commands/install.ts");
  const program = new Command();
  applyInstallOptions(program);
  program
    .name("taro")
    .description(
      `${pc.bold("@tr-rtl/cli")} — Grade and improve your React Testing Library tests`
    )
    .version(TARO_VERSION, "-v, --version", "Output the current version")
    .helpOption("-h, --help", "Display help for command")
    .addHelpText(
      "after",
      "\nAfter install, use the runtime-native Taro help/init/overrides/generate/refresh entrypoints."
    )
    .action(async () => {
      await runInstallCommand(
        program.optsWithGlobals() as InstallCommandOptions
      );
    });

  program.addCommand(createInstallCommand());
  for (const [name, description] of [
    ["grade", "Grade React Testing Library tests"],
    ["init", "Initialize the Taro package profile"],
    ["refresh", "Refresh the Taro package profile and scan cache"],
    ["migrate", "Upgrade legacy Taro state to the split store"],
    ["report", "Write an offline HTML grading report"],
    ["rules", "Synchronize managed test rules from grading history"],
    ["ci", "Publish Taro grading results from CI"],
    ["version", "Print the Taro version"],
  ]) {
    program.addCommand(publicName(new Command(), name!, description!));
  }
  await program.parseAsync(process.argv);
}

const args = process.argv.slice(2);
const helpCommand = args[0] === "help" && args.length === 2;
const name = helpCommand ? args[1] : args[0];
try {
  if (args.length === 1 && (name === "--version" || name === "-v")) {
    process.stdout.write(TARO_VERSION + "\n");
  } else if (name && Object.hasOwn(loaders, name)) {
    const command = await loaders[name]!();
    await command.parseAsync(helpCommand ? ["--help"] : args.slice(1), {
      from: "user",
    });
  } else {
    await runInstaller();
  }
} catch (error) {
  const { TaroMigrationError } = await import("#core/store/migrate.ts");
  if (!(error instanceof TaroMigrationError)) throw error;
  process.stderr.write(error.message + "\n");
  process.exitCode = 2;
}
