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

type GitFileChange = { path: string; authorDate: string };

async function listGitFileChanges(
  directory: string,
  ...filters: string[]
): Promise<GitFileChange[]> {
  const output = await git(
    directory,
    "log",
    "--no-renames",
    "--relative",
    "--format=%x00%aI%x00",
    "--name-only",
    "-z",
    ...filters,
    "--",
    "."
  );
  const files: GitFileChange[] = [];
  const tokens = output.split("\0");
  let authorDate: string | undefined;
  let firstPath = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === "") {
      const next = tokens[i + 1];
      if (next && /^\d{4}-\d\d-\d\dT/u.test(next) && tokens[i + 2] === "") {
        authorDate = next;
        firstPath = true;
        i += 2;
      }
    } else if (authorDate !== undefined) {
      files.push({
        path: firstPath ? token.replace(/^\n/u, "") : token,
        authorDate,
      });
      firstPath = false;
    }
  }
  return files;
}

export async function gitTestCreationDates(directory: string) {
  const files = await listGitFileChanges(directory, "--diff-filter=A");
  const dates = new Map<string, string>();
  for (const { path, authorDate } of files) {
    if (!dates.has(path)) dates.set(path, authorDate);
  }
  return dates;
}

export async function gitSourceChurn(directory: string, now: number) {
  const since = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
  const files = await listGitFileChanges(directory, `--since=${since}`);
  const churn = new Map<string, number>();
  for (const { path } of files) churn.set(path, (churn.get(path) ?? 0) + 1);
  return churn;
}

export async function normalizedGitOrigin(
  directory: string
): Promise<string | undefined> {
  const origin = await git(directory, "remote", "get-url", "origin").then(
    (entry) => entry.trim(),
    () => ""
  );
  let host: string;
  let path: string;
  if (origin.includes("://")) {
    try {
      const remote = new URL(origin);
      if (
        !["https:", "http:", "ssh:", "git:"].includes(remote.protocol) ||
        !remote.host
      )
        return undefined;
      host = remote.host;
      path = remote.pathname;
    } catch {
      return undefined;
    }
  } else {
    const scp = /^(?:[^@]+@)?([a-z\d.-]+):([^\\]+)$/iu.exec(origin);
    if (!scp?.[1] || !scp[2]) return undefined;
    host = scp[1];
    path = scp[2];
  }
  path = path.replace(/^\/+|\/+$/gu, "").replace(/\.git$/u, "");
  return path ? `${host.toLowerCase()}/${path}` : undefined;
}
