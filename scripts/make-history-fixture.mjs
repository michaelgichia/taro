import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const fixture = new URL("../tests/fixtures/history-app/", import.meta.url);
const cases = [
  [
    "ProfileForm",
    "class-assertions",
    "dom-traversal",
    "fire-event",
    "save-profile",
    "regex-matchers",
  ],
  ["stacked-weak-assertions", "exact-text-presence"],
  ["mock-call-only", "no-assertions"],
  ["realistic-mixed", "multi-issue"],
];

export async function makeHistoryFixture(parent = tmpdir()) {
  const directory = await mkdtemp(join(parent, "taro-history-"));
  const root = join(directory, "history-app");
  const clock = join(directory, "clock.cjs");
  try {
    await cp(fixture, root, {
      recursive: true,
      filter: (path) => !basename(path).endsWith(".test.tsx"),
    });
    await writeFile(
      clock,
      `
const NativeDate = Date;
const now = NativeDate.parse(process.env.TARO_FIXTURE_DATE);
globalThis.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};
`
    );
    await run("git", ["init", "-q", root]);
    const runs = [];
    const today = new Date();
    today.setUTCHours(12, 0, 0, 0);
    for (const [index, tests] of cases.entries()) {
      const date = new Date(today);
      date.setUTCDate(date.getUTCDate() - (cases.length - index) * 7);
      const at = date.toISOString();
      const env = {
        ...process.env,
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_DATE: at,
        TARO_FIXTURE_DATE: at,
      };
      for (const test of tests) {
        const path = `src/${test}.test.tsx`;
        await cp(new URL(path, fixture), join(root, path));
      }
      if (index === 1) {
        await writeFile(join(root, "AGENTS.md"), "# Test guidance\n");
      }
      const tracked = ["src", "package.json", "coverage"];
      if (index > 0) tracked.push("AGENTS.md");
      await run("git", ["add", "-f", ...tracked], { cwd: root, env });
      await run(
        "git",
        [
          "-c",
          "user.name=Taro Fixtures",
          "-c",
          "user.email=fixtures@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "core.hooksPath=/dev/null",
          "commit",
          "-qm",
          `Fixture week ${index + 1}`,
        ],
        { cwd: root, env }
      );
      const { stdout } = await run(
        process.execPath,
        ["--require", clock, cli, "grade", "--all", "--format", "json"],
        { cwd: root, env }
      );
      runs.push({ at, result: JSON.parse(stdout) });
      if (index === 1) {
        const ruleDate = new Date(
          date.getTime() + 60 * 60 * 1000
        ).toISOString();
        await run(
          process.execPath,
          [
            "--require",
            clock,
            cli,
            "rules",
            "--top",
            "1",
            "--add",
            "fire-event-usage",
          ],
          { cwd: root, env: { ...env, TARO_FIXTURE_DATE: ruleDate } }
        );
      }
    }
    return { root, runs };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const parent = process.argv[2] ? resolve(process.argv[2]) : tmpdir();
  await mkdir(parent, { recursive: true });
  const { root, runs } = await makeHistoryFixture(parent);
  await writeFile(
    join(dirname(root), "runs.json"),
    JSON.stringify(runs, null, 2) + "\n"
  );
  console.log(root);
}
