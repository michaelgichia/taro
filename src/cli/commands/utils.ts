import { logToStderr } from "#cli/commands/log.ts";
import { TaroMigrationError } from "#core/store/migrate.ts";

export function reportStateCommandError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const migrationFailed = error instanceof TaroMigrationError;
  logToStderr(migrationFailed ? message : `Error: ${message}`);
  process.exitCode = migrationFailed ? 2 : 1;
}
