import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const completedPhase = 0;
const sampleApp = new URL("../tests/fixtures/sample-app/", import.meta.url);
const stories = [
  ["BUG-R1", "Relative paths and portable scores", 1],
  ["BUG-R16", "CLI version matches package version", 1],
  ["1.1", "Single overall score", 3],
  ["1.2", "No Recorder penalty", 3],
  ["1.3", "Selective review flag", 3],
  ["1.4", "Rubric version in score history", 3],
  ["2.1", "Grade history separate from scan cache", 2],
  ["2.2", "Package-relative paths", 2],
  ["2.3", "Automatic state migration with backup", 2],
  ["3.1", "Grade the whole suite", 4],
  ["3.2", "Score ratchet", 4],
  ["3.3", "Exclude files from grading", 4],
  ["4.1", "Grade changed tests in CI", 5],
  ["4.2", "Sticky PR comment", 5],
  ["4.3", "Example CI workflow", 5],
  ["5.1", "Report overview", 6],
  ["5.2", "Report worklist", 6],
  ["5.3", "Report file detail", 6],
  ["5.4", "Report ungraded files", 6],
  ["6.1", "README leads with grading", 7],
  ["6.2", "Migration guide", 7],
  ["6.3", "Recorder decision recorded", null],
];
const checks = new Map();

function check(id, name, verify) {
  if (!stories.some(([storyId]) => storyId === id) || checks.has(id)) {
    throw new Error(`Unknown or duplicate audit story: ${id}`);
  }
  checks.set(id, { name, verify });
}

async function runCheck(verify) {
  const directory = await mkdtemp(join(tmpdir(), "taro-audit-v2-"));
  const projectRoot = join(directory, "sample-app");

  try {
    await cp(sampleApp, projectRoot, { recursive: true });
    return await verify({ projectRoot, directory });
  } catch (error) {
    return { pass: false, detail: String(error) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

for (const [id, storyName, phase] of stories) {
  const entry = checks.get(id);
  if (!entry) {
    if (phase === null || phase > completedPhase) {
      console.log(`TODO ${id} ${storyName}`);
    } else {
      console.log(`FAIL ${id} ${storyName} (missing check)`);
      process.exitCode = 1;
    }
    continue;
  }

  const { pass, detail } = await runCheck(entry.verify);
  if (pass) {
    console.log(`PASS ${id} ${entry.name}`);
  } else {
    console.log(`FAIL ${id} ${entry.name} ${detail.replace(/\s+/g, " ")}`);
    process.exitCode = 1;
  }
}
