import { execFile } from "node:child_process";
import { copyFile, lstat, mkdir, realpath } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { cwd, platform } from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Command } from "commander";
import { z } from "zod";

import { resolveTaroPackageRoot } from "#core/package-root.ts";
import { writeStoreText } from "#core/store/io.ts";
import { migrateStateIfNeeded } from "#core/store/migrate.ts";
import { buildReportData } from "#report/build-data.ts";
import { reportAssets, serveReport } from "#report/server.ts";

export const DEFAULT_REPORT_NAME = "taro-report";
const run = promisify(execFile);
const bundledReport = fileURLToPath(new URL("../../ui/", import.meta.url));
const reportOptions = z.object({
  output: z.string().min(1).optional(),
  open: z.boolean().optional(),
  port: z
    .string()
    .regex(/^\d+$/u)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .optional(),
});

async function openReport(url: string): Promise<void> {
  if (platform === "darwin") await run("open", [url]);
  else if (platform === "win32")
    await run("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
  else await run("xdg-open", [url]);
}

function checkOutputPath(path: string) {
  if (path.split(sep).some((part) => part.toLowerCase() === ".taro")) {
    throw new Error("Write the report outside the .taro state directory.");
  }
}

async function resolveFuturePath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return resolve(await resolveFuturePath(dirname(path)), basename(path));
  }
}

async function resolveOutput(root: string, output: string | undefined) {
  const requested =
    output === undefined ? resolve(root, DEFAULT_REPORT_NAME) : resolve(output);
  if (/\.html?$/iu.test(requested)) {
    throw new Error(
      "taro report now writes a folder. Pass --output <dir> instead of an HTML file."
    );
  }
  checkOutputPath(requested);
  const target = await resolveFuturePath(requested);
  checkOutputPath(target);
  if (output === undefined && relative(root, target) !== DEFAULT_REPORT_NAME) {
    throw new Error(
      "The default report output must be inside the package at taro-report/."
    );
  }
  return target;
}

async function writeReport(root: string, target: string) {
  const assets = await reportAssets(bundledReport);
  const data = await buildReportData(root);
  const checked = new Set<string>();
  for (const path of [...assets, "data.json"]) {
    const parts = path.split("/");
    let cursor = target;
    for (const part of parts) {
      cursor = resolve(cursor, part);
      if (checked.has(cursor)) continue;
      checked.add(cursor);
      const entry = await lstat(cursor).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        }
      );
      if (entry?.isSymbolicLink()) {
        throw new Error(`Report output contains a symbolic link at ${cursor}.`);
      }
    }
  }
  await Promise.all(
    assets.map(async (path) => {
      const targetFile = resolve(target, path);
      await mkdir(dirname(targetFile), { recursive: true });
      await copyFile(resolve(bundledReport, path), targetFile);
    })
  );
  await writeStoreText(
    resolve(target, "data.json"),
    JSON.stringify(data) + "\n"
  );
  return [...assets, "data.json"];
}

export function createReportCommand(): Command {
  return new Command("report")
    .description("Write the static Evidence UI for this package")
    .option(
      "--output <dir>",
      `Output folder (default: ${DEFAULT_REPORT_NAME}/)`
    )
    .option("--open", "Serve the report locally and open your browser")
    .option("--port <n>", "Local port for --open (default: choose a free port)")
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .action(async (raw: unknown) => {
      try {
        const parsed = reportOptions.safeParse(raw);
        if (!parsed.success) {
          const field = parsed.error.issues[0]?.path[0];
          throw new Error(
            field === "port"
              ? "--port must be an integer from 1 to 65535."
              : "--output requires a nonempty folder path."
          );
        }
        const { output, open, port } = parsed.data;
        if (port !== undefined && !open)
          throw new Error("--port requires --open.");
        const projectRoot = await resolveTaroPackageRoot(cwd());
        const target = await resolveOutput(projectRoot, output);
        await migrateStateIfNeeded(projectRoot);
        const assets = await writeReport(projectRoot, target);
        console.log(`[taro] Wrote ${target}`);
        if (open) {
          const { server, url } = await serveReport(target, assets, port ?? 0);
          console.log(`[taro] Serving ${url} (Ctrl+C to stop)`);
          try {
            await openReport(url);
          } catch (error) {
            server.close();
            throw error;
          }
        }
      } catch (error) {
        process.stderr.write(
          `[taro] ${error instanceof Error ? error.message : String(error)}\n`
        );
        process.exitCode = 2;
      }
    });
}
