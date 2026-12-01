import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

async function git(directory: string, ...args: string[]): Promise<string> {
  try {
    const { stdout } = await run("git", args, {
      cwd: directory,
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(
      stderr || (error instanceof Error ? error.message : String(error))
    );
  }
}

export async function findGitRoot(directory: string): Promise<string> {
  return (await git(directory, "rev-parse", "--show-toplevel")).trimEnd();
}

export async function shortGitCommit(
  directory: string
): Promise<string | null> {
  return git(directory, "rev-parse", "--short=7", "HEAD").then(
    (commit) => commit.trim(),
    () => null
  );
}

export async function listGitChangedPaths(
  gitRoot: string,
  baseRef: string
): Promise<string[]> {
  const base = (
    await git(
      gitRoot,
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${baseRef}^{commit}`
    )
  ).trim();
  const files = await git(
    gitRoot,
    "diff",
    "--name-only",
    "-z",
    "--diff-filter=ACMR",
    `${base}...HEAD`,
    "--"
  );
  return files
    .split("\0")
    .filter(Boolean)
    .map((file) => resolve(gitRoot, file));
}
