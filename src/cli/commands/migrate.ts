import { cwd } from "node:process";

import { Command } from "commander";

import { resolveTaroPackageRoot } from "#core/package-root.ts";
import {
  formatMigrationResult,
  migrateLegacyState,
} from "#core/store/migrate.ts";

export function createMigrateCommand(): Command {
  return new Command("migrate")
    .description("Upgrade legacy Taro state to the split store")
    .option("--dry-run", "Count the changes without writing files")
    .action(async ({ dryRun }: { dryRun?: boolean }) => {
      try {
        const result = await migrateLegacyState(
          await resolveTaroPackageRoot(cwd()),
          { dryRun }
        );
        if (!result) console.log("No legacy Taro state to migrate.");
        else
          console.log(
            `[taro] ${dryRun ? "Would migrate" : "Migrated"}: ${formatMigrationResult(result)}`
          );
      } catch (error) {
        process.stderr.write(
          `${error instanceof Error ? error.message : String(error)}\n`
        );
        process.exitCode = 2;
      }
    });
}
