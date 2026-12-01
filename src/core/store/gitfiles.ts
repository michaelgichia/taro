import { resolveOwnedPath } from "#core/package-root.ts";
import { readStoreText, writeStoreText } from "#core/store/io.ts";
import { storePaths } from "#core/store/paths.ts";

async function ensureLines(path: string, required: string[]): Promise<void> {
  const original = (await readStoreText(path)) ?? "";
  const lines = new Set(original.split(/\r?\n/u));
  const missing = required.filter((line) => !lines.has(line));
  if (missing.length) {
    const prefix =
      original && !original.endsWith("\n") ? original + "\n" : original;
    await writeStoreText(path, prefix + missing.join("\n") + "\n");
  }
}

export async function resolveStoreGitFiles(projectRoot: string) {
  const { root, gitignore, gitattributes } = storePaths(projectRoot);
  await Promise.all(
    [root, gitignore, gitattributes].map((path) =>
      resolveOwnedPath(projectRoot, path)
    )
  );
  return { gitignore, gitattributes };
}

export async function ensureStoreGitFiles(projectRoot: string): Promise<void> {
  const paths = await resolveStoreGitFiles(projectRoot);
  await Promise.all([
    ensureLines(paths.gitignore, [
      "cache/",
      "backup/",
      "directory-loop/",
      "summary.md",
      "playwright/",
      "visual/",
      "*.tmp",
      ".store-write.lock",
    ]),
    ensureLines(paths.gitattributes, ["grades/*.jsonl merge=union"]),
  ]);
}
