import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { cwd, platform } from "node:process";
import { promisify } from "node:util";

import { Command } from "commander";

import { findGitRoot } from "#core/git-paths.ts";
import { resolveTaroPackageRoot } from "#core/package-root.ts";
import { writeStoreText } from "#core/store/io.ts";
import { migrateStateIfNeeded } from "#core/store/migrate.ts";
import { checkGradeStorePaths } from "#core/store/paths.ts";
import { buildReportData } from "#report/build-data.ts";
import { renderReport } from "#report/template.ts";

export const DEFAULT_REPORT_NAME = "taro-report.html";
const run = promisify(execFile);

async function openReport(path: string): Promise<void> {
  if (platform === "darwin") await run("open", [path]);
  else if (platform === "win32")
    await run("rundll32.exe", ["url.dll,FileProtocolHandler", path]);
  else await run("xdg-open", [path]);
}

export function createReportCommand(): Command {
  return new Command("report")
    .description("Write an offline HTML grading report")
    .option("--output <file>", `Output path (default: ${DEFAULT_REPORT_NAME})`)
    .option("--open", "Open the report in your default browser")
    .action(async ({ output, open }: { output?: string; open?: boolean }) => {
      try {
        const directory = cwd();
        const projectRoot = await resolveTaroPackageRoot(directory);
        const path = output
          ? resolve(directory, output)
          : resolve(
              await findGitRoot(projectRoot).catch(() => projectRoot),
              DEFAULT_REPORT_NAME
            );
        const outputDirectory = await realpath(dirname(path));
        if (
          outputDirectory
            .split(sep)
            .some((segment) => segment.toLowerCase() === ".taro")
        ) {
          throw new Error(
            "Write the HTML report outside the .taro state directory."
          );
        }
        await checkGradeStorePaths(projectRoot);
        await migrateStateIfNeeded(projectRoot);
        const report = renderReport(await buildReportData(projectRoot));
        await writeStoreText(join(outputDirectory, basename(path)), report);
        console.log(`[taro] Wrote ${path}`);
        if (open) await openReport(path);
      } catch (error) {
        process.stderr.write(
          `[taro] ${error instanceof Error ? error.message : String(error)}\n`
        );
        process.exitCode = 2;
      }
    });
}
