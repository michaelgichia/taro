import { execFile, spawn } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const BENCHMARK_FILES = 2_000;
export const BENCHMARK_BUDGET_SECONDS = 14;
const executable = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const rubric = new URL("../tests/fixtures/rubric/", import.meta.url);
const execute = promisify(execFile);

export async function prepareGradeBenchmark(root) {
  const tests = join(root, "tests");
  await mkdir(tests, { recursive: true });
  await writeFile(
    join(root, "package.json"),
    '{"name":"taro-grade-bench","private":true}\n'
  );
  const names = (await readdir(rubric)).filter((name) =>
    name.endsWith(".test.tsx")
  );
  const fixtures = await Promise.all(
    names.map((name) => readFile(new URL(name, rubric)))
  );
  for (let start = 0; start < BENCHMARK_FILES; start += 100) {
    await Promise.all(
      Array.from(
        { length: Math.min(100, BENCHMARK_FILES - start) },
        (_, offset) => {
          const index = start + offset;
          return writeFile(
            join(tests, `case-${String(index).padStart(4, "0")}.test.tsx`),
            fixtures[index % fixtures.length]
          );
        }
      )
    );
  }
}

export async function measureGradeBenchmark(directory) {
  await prepareGradeBenchmark(directory);
  const start = performance.now();
  const { stdout } = await execute(
    process.execPath,
    [executable, "grade", "--all", "--no-write"],
    {
      cwd: directory,
      maxBuffer: 8 * 1024 * 1024,
      timeout: BENCHMARK_BUDGET_SECONDS * 1_000,
    }
  );
  const seconds = (performance.now() - start) / 1000;
  if (!stdout.includes(`${BENCHMARK_FILES} files graded, 0 unchanged`)) {
    throw new Error("The benchmark did not grade every fixture.");
  }
  return { files: BENCHMARK_FILES, seconds };
}

export async function interruptGradeDuringBenchmark(directory) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [executable, "grade", "--all"], {
      cwd: directory,
      stdio: ["ignore", "ignore", "pipe"],
    });
    const timeout = setTimeout(
      () => child.kill("SIGKILL"),
      BENCHMARK_BUDGET_SECONDS * 1_000
    );
    child.once("error", reject);
    let stderr = "";
    let interrupted = false;
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
      if (!interrupted && /graded 100\/\d+\n/u.test(stderr)) {
        interrupted = child.kill("SIGINT");
      }
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      if (interrupted && (signal === "SIGINT" || code === 130))
        resolvePromise();
      else
        reject(
          new Error(
            `Benchmark did not interrupt after the first batch: ${code ?? signal}, ${stderr}`
          )
        );
    });
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = await mkdtemp(join(tmpdir(), "taro-grade-bench-"));
  try {
    const result = await measureGradeBenchmark(root);
    console.log(
      `Graded ${result.files} files in ${result.seconds.toFixed(2)} seconds`
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
