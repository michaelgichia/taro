import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTargetCommand } from "#cli/commands/target.ts";
import { TARGET_OUTPUT_SCORE_GATE } from "#core/state.constants.ts";
import { appendGeneratedTestRecord } from "#core/state.ts";
import { makeHybridScoreResult } from "#tests/score-fixtures.ts";

const { maybeAnalyzeMocksMock } = vi.hoisted(() => ({
  maybeAnalyzeMocksMock: vi.fn(async () => null),
}));

vi.mock("#cli/commands/generate-postprocess.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#cli/commands/generate-postprocess.ts")
    >();

  return { ...actual, maybeAnalyzeMocks: maybeAnalyzeMocksMock };
});

const sandboxes: string[] = [];

beforeEach(() => {
  maybeAnalyzeMocksMock.mockReset();
  maybeAnalyzeMocksMock.mockResolvedValue(null);
});

afterEach(async () => {
  await Promise.all(
    sandboxes
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true }))
  );
});

class ProcessExitSignal {
  constructor(public readonly code: number) {}
}

async function createSandbox(label: string) {
  const root = await mkdtemp(join(tmpdir(), `taro-target-${label}-`));
  sandboxes.push(root);
  await mkdir(root, { recursive: true });
  return root;
}

async function readDirectoryTracker(logs: string) {
  const trackerPathMatch = logs.match(/Directory loop tracker: (.+)/u);
  if (!trackerPathMatch) {
    throw new Error(`Could not find tracker path in logs:\n${logs}`);
  }

  return readFile(trackerPathMatch[1].trim(), "utf-8");
}

async function runTarget(
  args: string[],
  cwdPath: string,
  context?: Parameters<typeof createTargetCommand>[0]
) {
  const effectiveContext = {
    ...context,
    runDirectoryLoopComponent:
      context?.runDirectoryLoopComponent ??
      (async ({ componentPath }: { componentPath: string }) => {
        try {
          await createTargetCommand({
            input: context?.input,
            output: context?.output,
          }).parseAsync([componentPath], { from: "user" });
          return { exitCode: 0 };
        } catch (error) {
          if (error instanceof ProcessExitSignal) {
            return { exitCode: error.code };
          }

          throw error;
        }
      }),
  };
  const command = createTargetCommand(effectiveContext);
  const stderrChunks: string[] = [];
  const stdoutChunks: string[] = [];
  const stderrSpy = vi
    .spyOn(process.stderr, "write")
    .mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });
  const stdoutSpy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
  const exitSpy = vi
    .spyOn(process, "exit")
    .mockImplementation((code?: number) => {
      throw new ProcessExitSignal(code ?? 0);
    });
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const errorSpy = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  const originalCwd = process.cwd();
  let thrown: unknown;
  let exitCode: number | undefined;
  let errors: string;

  process.chdir(cwdPath);

  try {
    await command.parseAsync(args, { from: "user" });
  } catch (error) {
    if (error instanceof ProcessExitSignal) {
      exitCode = error.code;
    } else {
      thrown = error;
    }
  } finally {
    errors = stripVTControlCharacters(errorSpy.mock.calls.flat().join("\n"));
    process.chdir(originalCwd);
    stderrSpy.mockRestore();
    stdoutSpy.mockRestore();
    exitSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  }

  return {
    errors,
    exitCode,
    logs: stripVTControlCharacters(stderrChunks.join("")),
    stdout: stripVTControlCharacters(stdoutChunks.join("")),
    thrown,
    warnings: stripVTControlCharacters(warnSpy.mock.calls.flat().join("\n")),
  };
}

function makeScoreResult(overrides: Record<string, unknown> = {}) {
  const typedOverrides = overrides as {
    blockers?: string[];
    dimensions?: Record<string, number>;
    grade?: "A" | "B" | "C" | "D" | "F";
    markerCoverage?: Record<string, number>;
    markerDiagnostics?: Record<string, number>;
    markerQualityGate?: Record<string, unknown>;
    reasons?: unknown[];
    requiresReview?: boolean;
    signals?: Record<string, unknown>;
    total?: number;
  };
  const total = typedOverrides.total ?? TARGET_OUTPUT_SCORE_GATE * 100;

  return makeHybridScoreResult({
    overall: total,
    grade: typedOverrides.grade,
    blockers: typedOverrides.blockers,
    dimensions: typedOverrides.dimensions as any,
    reasons: typedOverrides.reasons as any,
    requiresReview: typedOverrides.requiresReview ?? false,
    signals: typedOverrides.signals as any,
    generation: {
      total,
      markerCoverage: typedOverrides.markerCoverage as any,
      markerDiagnostics: typedOverrides.markerDiagnostics as any,
      markerQualityGate: typedOverrides.markerQualityGate as any,
    },
    grading: { total },
  });
}

async function seedGeneratedTestRecord(
  root: string,
  outputPath: string,
  overrides: Partial<ScoreResult> = {}
) {
  await appendGeneratedTestRecord(root, {
    packagePath: ".",
    recordingFile: outputPath,
    testFile: outputPath,
    scoreResult: makeScoreResult(overrides),
  });
}

async function writeGeneratedOutput(
  root: string,
  outputPath: string,
  componentName: string,
  overrides: Partial<ScoreResult> = {}
) {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(
    outputPath,
    `describe('${componentName}', () => {})\n`,
    "utf-8"
  );
  await seedGeneratedTestRecord(root, outputPath, overrides);
}

describe("createTargetCommand", () => {
  it("generates a test under tests from a default-export component file", async () => {
    const root = await createSandbox("component-only");
    const componentPath = join(root, "src", "CheckoutForm.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        "export default function CheckoutForm() {",
        "  return (",
        "    <form>",
        "      <h1>Checkout</h1>",
        "      <label htmlFor='email'>Email</label>",
        "      <input id='email' type='email' />",
        "      <button type='submit'>Submit order</button>",
        "    </form>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "70"], root);
    const outputPath = join(root, "src", "tests", "CheckoutForm.test.tsx");
    const written = await readFile(outputPath, "utf-8");

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(0);
    expect(written).toContain("import CheckoutForm from '../CheckoutForm'");
    expect(written).toContain("render(<CheckoutForm />)");
    expect(written).toContain(
      "expect(screen.getByRole('heading', { name: 'Checkout' }))"
    );
    expect(written).toContain("expect(screen.getByLabelText('Email'))");
    expect(written).toContain(
      "expect(screen.getByRole('button', { name: 'Submit order' }))"
    );
  });

  it("generates awaited explicit Server Component scenarios at the unchanged target gate", async () => {
    const root = await createSandbox("async-scenarios");
    const componentPath = join(root, "src", "BookPanel.tsx");
    const scenarioPath = join(root, "scenarios.json");
    const output = join(root, "src", "tests", "BookPanel.test.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      'export async function BookPanel({name}: {name: string}) {return <section aria-label="Book"><h2>{await Promise.resolve(name)}</h2><p role="status">Ready</p></section>}'
    );
    await writeFile(
      scenarioPath,
      JSON.stringify({
        version: 1,
        renderMode: "await-server-component",
        scenarios: ["Fictional book A", "Fictional book B"].map((name) => ({
          name: `shows ${name}`,
          props: { name },
          steps: [
            {
              action: "assert",
              query: { role: "heading", name },
              matcher: { kind: "text", value: name },
            },
            {
              action: "assert",
              query: { role: "status" },
              matcher: { kind: "text", value: "Ready" },
            },
          ],
        })),
      })
    );
    const implicit = await runTarget([componentPath], root);
    expect(implicit.exitCode).toBe(1);
    expect(implicit.stdout).toContain("[BLOCKING] async-render");
    await expect(readFile(output, "utf8")).rejects.toThrow();
    const explicit = await runTarget(
      [componentPath, "--scenarios", scenarioPath],
      root
    );
    expect(explicit.exitCode).toBe(0);
    expect(explicit.logs).toContain("Score: 100/100 (A)");
    const generated = await readFile(output, "utf8");
    expect(generated).toContain("render(await BookPanel(overrides))");
    expect(generated).toContain('await setup({"name":"Fictional book A"})');
    expect(generated).toContain('await setup({"name":"Fictional book B"})');
    const incompatible = generated.replace(
      "render(await BookPanel(overrides))",
      "render(<BookPanel {...overrides} />)"
    );
    await writeFile(output, incompatible);
    const blocked = await runTarget(
      [componentPath, "--scenarios", scenarioPath],
      root
    );
    expect(blocked.exitCode).toBe(1);
    expect(blocked.stdout).toContain(
      "Existing output renders the async target as JSX"
    );
    expect(await readFile(output, "utf8")).toBe(incompatible);
  });

  it("generates explicit render rejection and does not retain a stronger-looking output that omits it", async () => {
    const root = await createSandbox("render-rejection");
    const componentPath = join(root, "src", "BookPanel.tsx");
    const scenarioPath = join(root, "scenarios.json");
    const output = join(root, "src", "tests", "BookPanel.test.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      'export async function BookPanel() { if (process.env.MODE === "restricted") throw Object.assign(new Error("Restricted"), {digest:"RESTRICTED;404"}); return <p role="status">Ready</p> }'
    );
    await writeFile(
      join(root, "fixture.ts"),
      "export const mode = ({ mode }: { mode: string }) => { process.env.MODE = mode }"
    );
    await writeFile(
      scenarioPath,
      JSON.stringify({
        version: 1,
        renderMode: "await-server-component",
        fixtureModule: "fixture.ts",
        scenarios: [
          {
            name: "restricted",
            props: {},
            setupFactory: "mode",
            setupData: { mode: "restricted" },
            renderRejection: { digest: "RESTRICTED;404" },
          },
          {
            name: "open",
            props: {},
            setupFactory: "mode",
            setupData: { mode: "open" },
            steps: [
              {
                action: "assert",
                query: { role: "status" },
                matcher: { kind: "text", value: "Ready" },
              },
            ],
          },
        ],
      })
    );
    const explicit = await runTarget(
      [componentPath, "--scenarios", scenarioPath],
      root
    );
    const generated = await readFile(output, "utf8");
    expect(explicit.thrown).toBeUndefined();
    expect(generated).toContain(
      'await expect(setup()).rejects.toMatchObject({"digest":"RESTRICTED;404"})'
    );
    expect(generated).toContain(
      'await scenarioFixture0({"mode":"restricted"})'
    );
    expect(generated).toContain('await scenarioFixture0({"mode":"open"})');
    expect(generated).toContain(
      "screen.getByRole('status')).toHaveTextContent(\"Ready\")"
    );
    const incompatible = generated.replace(
      'await expect(setup()).rejects.toMatchObject({"digest":"RESTRICTED;404"})',
      "await setup()"
    );
    await writeFile(output, incompatible);
    const blocked = await runTarget(
      [componentPath, "--scenarios", scenarioPath],
      root
    );
    expect(blocked.exitCode).toBe(1);
    expect(blocked.stdout).toContain(
      "Existing output differs from explicit render-rejection scenarios"
    );
    expect(await readFile(output, "utf8")).toBe(incompatible);
  });

  it("prefers a sibling tests directory when local test evidence exists", async () => {
    const root = await createSandbox("local-tests-folder");
    const componentPath = join(root, "src", "widgets", "Button.tsx");
    const testsDir = join(root, "src", "widgets", "tests");
    await mkdir(testsDir, { recursive: true });
    await writeFile(
      componentPath,
      [
        "export default function Button() {",
        "  return <button>Click me</button>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(testsDir, "Existing.test.tsx"),
      "describe('existing', () => {})\n",
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "70"], root);
    const outputPath = join(testsDir, "Button.test.tsx");
    const written = await readFile(outputPath, "utf-8");

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(0);
    expect(written).toContain("import Button from '../Button'");
    expect(written).toContain("render(<Button />)");
  });

  it("prefers a sibling __tests__ directory when local test evidence exists", async () => {
    const root = await createSandbox("local-underscore-tests-folder");
    const componentPath = join(root, "src", "widgets", "Button.tsx");
    const testsDir = join(root, "src", "widgets", "__tests__");
    await mkdir(testsDir, { recursive: true });
    await writeFile(
      componentPath,
      [
        "export default function Button() {",
        "  return <button>Click me</button>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(testsDir, "Existing.test.tsx"),
      "describe('existing', () => {})\n",
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "70"], root);
    const outputPath = join(testsDir, "Button.test.tsx");
    const written = await readFile(outputPath, "utf-8");

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(0);
    expect(written).toContain("import Button from '../Button'");
    expect(written).toContain("render(<Button />)");
  });

  it("generates prop-backed scenarios for component-only target inference", async () => {
    const root = await createSandbox("prop-backed-target");
    const componentPath = join(root, "src", "ProfileCard.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        "import Link from 'next/link'",
        "import { OrganisationType } from '@repo/data-layer'",
        "",
        "export default function ProfileCard({ id, displayName, organisationType, businessCount }) {",
        "  return (",
        "    <Link href={`/profiles/${id}`}>",
        "      <div>",
        "        <p>{displayName}</p>",
        "        <p>{organisationType === OrganisationType.Individual ? 'Personal' : 'Business'}</p>",
        "        <p>{businessCount ?? 0}</p>",
        "      </div>",
        "    </Link>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "60"], root);
    const outputPath = join(root, "src", "tests", "ProfileCard.test.tsx");
    const written = await readFile(outputPath, "utf-8");

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(1);
    expect(written).not.toContain(
      "import { OrganisationType } from '@repo/data-layer'"
    );
    expect(written).toContain("UNRESOLVED_COMPONENT_PROPS");
    expect(written).toContain(
      "replace this placeholder with explicit repo-local props or a recording-backed render path"
    );
    expect(written).toContain(
      "render(<ProfileCard {...UNRESOLVED_COMPONENT_PROPS} />)"
    );
    expect(written).not.toContain("const BASE_PROPS = {");
    expect(written).not.toContain(
      "setup({ organisationType: OrganisationType.Individual })"
    );
    expect(result.logs + result.stdout).toContain(
      "could not find explicit repo-local defaults or fixtures to reuse"
    );
  });

  it("accepts an existing output for prop-backed targets when the current test already clears the quality gate", async () => {
    const root = await createSandbox("prop-backed-existing-output");
    const componentPath = join(root, "src", "ProfileCard.tsx");
    const outputPath = join(root, "src", "ProfileCard.test.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        'import { Status } from "@repo/data-layer"',
        'import { formatLabel } from "@/helpers"',
        "",
        "export default function ProfileCard({ active, name }) {",
        "  const formattedName = formatLabel(name)",
        "",
        "  return (",
        "    <section aria-label={formattedName}>",
        "      <h1>{formattedName}</h1>",
        "      <p>{active ? Status.Active : Status.Inactive}</p>",
        "    </section>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      outputPath,
      [
        "import '@testing-library/jest-dom/vitest'",
        "",
        'import { Status } from "@repo/data-layer"',
        'import { formatLabel } from "@/helpers"',
        "",
        "import { render, screen } from '@testing-library/react'",
        "import { beforeEach, describe, expect, it, vi } from 'vitest'",
        "",
        "import ProfileCard from './ProfileCard'",
        "",
        'vi.mock("@repo/data-layer", () => ({',
        "  Status: {",
        '    Active: "Active",',
        '    Inactive: "Inactive",',
        "  },",
        "}))",
        "",
        'vi.mock("@/helpers", () => ({',
        "  formatLabel: vi.fn(),",
        "}))",
        "",
        "const BASE_PROPS = {",
        "  active: true,",
        '  name: "Ada Lovelace",',
        "}",
        "",
        "beforeEach(() => {",
        "  vi.mocked(formatLabel).mockReset()",
        "  vi.mocked(formatLabel).mockImplementation(",
        "    (value: string) => `formatted:${value}`",
        "  )",
        "})",
        "",
        "function renderProfileCard(overrides: Partial<typeof BASE_PROPS> = {}) {",
        "  return render(<ProfileCard {...BASE_PROPS} {...overrides} />)",
        "}",
        "",
        "describe('ProfileCard', () => {",
        "  it('formats and renders the active profile name', () => {",
        "    renderProfileCard()",
        "    const heading = screen.getByRole('heading', { name: 'formatted:Ada Lovelace' })",
        "    const status = screen.getByText(Status.Active)",
        "",
        "    expect(heading).toHaveTextContent('formatted:Ada Lovelace')",
        "    expect(status).toHaveTextContent(Status.Active)",
        "    expect(formatLabel).toHaveBeenCalledWith('Ada Lovelace')",
        "  })",
        "",
        "  it('renders the inactive status when active is false', () => {",
        "    renderProfileCard({ active: false, name: 'Grace Hopper' })",
        "    const heading = screen.getByRole('heading', { name: 'formatted:Grace Hopper' })",
        "    const status = screen.getByText(Status.Inactive)",
        "",
        "    expect(heading).toHaveTextContent('formatted:Grace Hopper')",
        "    expect(status).toHaveTextContent(Status.Inactive)",
        "    expect(formatLabel).toHaveBeenCalledWith('Grace Hopper')",
        "  })",
        "",
        "  it('keeps the status copy inside the profile section', () => {",
        "    renderProfileCard()",
        "    const section = screen.getByRole('region', { name: 'formatted:Ada Lovelace' })",
        "",
        "    expect(section).toHaveTextContent('formatted:Ada Lovelace')",
        "    expect(section).toHaveTextContent(Status.Active)",
        "  })",
        "})",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "85"], root);

    expect(result.exitCode).toBe(0);
    expect(result.logs).toContain(
      "Reusing existing target output because component inference is blocked"
    );
    expect(result.stdout).not.toContain("[BLOCKING] component-target");
    expect(result.stdout).not.toContain("[BLOCKING] quality");
    expect(result.stdout).not.toContain("[BLOCKING] follow-up");
    await expect(
      readFile(join(root, "src", "tests", "ProfileCard.test.tsx"), "utf-8")
    ).rejects.toThrow();
  });

  it("runs post-write health commands and blocks when one fails", async () => {
    const root = await createSandbox("health-gate");
    const componentPath = join(root, "src", "CheckoutForm.tsx");
    const failCommand = `${JSON.stringify(process.execPath)} -e "process.exit(1)"`;
    await mkdir(join(root, ".taro"), { recursive: true });
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      join(root, ".taro", "overrides.json"),
      JSON.stringify({ healthCommands: [failCommand] }, null, 2) + "\n",
      "utf-8"
    );
    await writeFile(
      componentPath,
      [
        "export default function CheckoutForm() {",
        "  return (",
        "    <form>",
        "      <label htmlFor='email'>Email</label>",
        "      <input id='email' type='email' />",
        "      <button type='submit'>Submit order</button>",
        "    </form>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "85"], root);
    const outputPath = join(root, "src", "tests", "CheckoutForm.test.tsx");
    const written = await readFile(outputPath, "utf-8");

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(1);
    expect(written).toContain("render(<CheckoutForm />)");
    expect(result.logs).toContain("Running health checks...");
    expect(result.logs).toContain(`[taro:health] $ ${failCommand}`);
    expect(result.logs).toContain(`'${failCommand}' exited with code 1`);
    expect(result.stdout).toContain("[BLOCKING] health");
  });

  it("keeps existing low-confidence output blocked on rerun", async () => {
    const root = await createSandbox("rerun-low-confidence");
    const componentPath = join(root, "src", "CheckoutForm.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        "import { LayoutShell } from './LayoutShell'",
        "",
        "export default function CheckoutForm() {",
        "  return <LayoutShell />",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(root, "src", "LayoutShell.tsx"),
      "export function LayoutShell() { return <button>Submit order</button> }\n",
      "utf-8"
    );

    const outputPath = join(root, "src", "tests", "CheckoutForm.test.tsx");
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(
      outputPath,
      [
        "import { render, screen } from '@testing-library/react'",
        "import { expect, it } from 'vitest'",
        "import CheckoutForm from '../CheckoutForm'",
        "",
        "it('renders the checkout form', () => {",
        "  render(<CheckoutForm />)",
        "  expect(screen.getByRole('button')).toBeInTheDocument()",
        "})",
        "",
      ].join("\n"),
      "utf-8"
    );

    const firstRun = await runTarget([componentPath], root);
    const secondRun = await runTarget([componentPath], root);

    expect(firstRun.exitCode).toBe(1);
    expect(secondRun.exitCode).toBe(1);
    expect(secondRun.stdout).toContain("[BLOCKING] quality");
    expect(secondRun.stdout).not.toContain("[BLOCKING] follow-up");
  });

  it("uses the provided component path as the output target even when a recording is supplied", async () => {
    const root = await createSandbox("recording-backed");
    const componentPath = join(root, "src", "CheckoutForm.tsx");
    const recordingPath = join(root, "checkout-flow.js");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        "export function CheckoutForm() {",
        "  return <h1>Checkout</h1>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      recordingPath,
      [
        "const { screen } = require('@testing-library/dom')",
        "const { default: userEvent } = require('@testing-library/user-event')",
        "",
        "test('Checkout flow', async () => {",
        "  await userEvent.click(screen.getByText('Continue'))",
        "  expect(screen.getByText('Review order')).toBeInTheDocument()",
        "})",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget(
      [componentPath, "--recording", recordingPath],
      root
    );
    const outputPath = join(root, "src", "tests", "CheckoutForm.test.tsx");
    const written = await readFile(outputPath, "utf-8");

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(1);
    expect(written).toContain("import { CheckoutForm } from '../CheckoutForm'");
    expect(written).toContain("render(<CheckoutForm />)");
    expect(written).toContain("await user.click(screen.getByText('Continue'))");
    expect(written).not.toContain("render(<App />)");
  });

  it("emits blocking findings when the component surface is too opaque to infer safely", async () => {
    const root = await createSandbox("opaque-component");
    const componentPath = join(root, "src", "DashboardShell.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        'import { LayoutShell } from "./LayoutShell"',
        "",
        "export default function DashboardShell() {",
        "  return <LayoutShell />",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "85"], root);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("=== taro:findings:start ===");
    expect(result.stdout).toContain("[BLOCKING] component-target");
    expect(result.stdout).toContain("opaque child components");
  });

  it("emits stable mock-review findings for single-file target output", async () => {
    const root = await createSandbox("target-mock-review");
    const componentPath = join(root, "src", "CheckoutMutation.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        "export default function CheckoutMutation() {",
        "  return (",
        "    <form>",
        "      <button type='submit'>Save order</button>",
        "    </form>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    maybeAnalyzeMocksMock.mockResolvedValueOnce({
      source: "package-profile",
      packagePath: ".",
      conventions: null,
      recommendations: [],
      repeatedTargets: [],
      mutationLifecycles: [
        {
          file: "src/tests/CheckoutMutation.test.tsx",
          stages: ["loading", "success"],
          evidence: [],
        },
      ],
      interactionContracts: [
        {
          file: "src/tests/CheckoutMutation.test.tsx",
          kind: "mutation-form",
          states: ["loading", "success"],
          supportTargets: [],
          overrideStyle: "stable-handles",
          confidence: "high",
          evidence: [],
        },
      ],
      instabilityWarnings: [],
      sharedMockFactories: [],
      boundaryProfiles: [],
      inlineSafeMockTargets: [],
      preferredSharedMocks: {},
      forbidMocks: [],
      preferredBoundaryImplementations: {},
      forbidBoundaryTargets: [],
      queryHookPolicy: "avoid",
      companionPolicy: "heuristic",
      enabledContractFamilies: ["mutation-form"],
    });

    const result = await runTarget([componentPath, "--min-score", "85"], root);

    expect(result.thrown).toBeUndefined();
    expect(result.stdout).toContain("=== taro:findings:start ===");
    expect(result.stdout).toContain("[ADVISORY] mock-lifecycle");
    expect(result.stdout).toContain(
      "may need loading or failure companion coverage before final acceptance"
    );
  });

  it("accepts an existing output when component inference is blocked but the current test already clears a custom merged gate", async () => {
    const root = await createSandbox("opaque-component-existing-output");
    const componentPath = join(root, "src", "DashboardShell.tsx");
    const outputPath = join(root, "src", "tests", "DashboardShell.test.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        'import { LayoutShell } from "./LayoutShell"',
        "",
        "export default function DashboardShell() {",
        "  return <LayoutShell />",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(root, "src", "LayoutShell.tsx"),
      [
        "export function LayoutShell() {",
        "  return (",
        "    <main aria-label='Dashboard layout'>",
        "      <h1>Operations dashboard</h1>",
        "      <p>Layout shell</p>",
        "    </main>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      outputPath,
      [
        "import '@testing-library/jest-dom/vitest'",
        "",
        "import { render, screen } from '@testing-library/react'",
        "import { describe, expect, it } from 'vitest'",
        "",
        "import DashboardShell from '../DashboardShell'",
        "",
        "describe('DashboardShell', () => {",
        "  it('renders the dashboard layout shell heading and copy', () => {",
        "    render(<DashboardShell />)",
        "    const layout = screen.getByRole('main', { name: 'Dashboard layout' })",
        "",
        "    expect(layout).toHaveAttribute('aria-label', 'Dashboard layout')",
        "    expect(layout).toBeInTheDocument()",
        "    expect(layout).toHaveTextContent('Layout shell')",
        "    expect(screen.getByRole('heading', { name: 'Operations dashboard' })).toBeInTheDocument()",
        "    expect(screen.getByRole('heading', { name: 'Operations dashboard' })).toHaveTextContent('Operations dashboard')",
        "    expect(layout).toHaveTextContent('Operations dashboard')",
        "    expect(layout).toHaveTextContent('Layout shell')",
        "  })",
        "",
        "  it('exposes the layout as the dashboard main landmark', () => {",
        "    render(<DashboardShell />)",
        "",
        "    expect(screen.getByRole('main', { name: 'Dashboard layout' })).toBeInTheDocument()",
        "    expect(screen.getByText('Layout shell')).toBeInTheDocument()",
        "  })",
        "",
        "  it('keeps the dashboard heading inside the named layout landmark', () => {",
        "    render(<DashboardShell />)",
        "    const layout = screen.getByRole('main', { name: 'Dashboard layout' })",
        "    const heading = screen.getByRole('heading', { name: 'Operations dashboard' })",
        "",
        "    expect(layout).toContainElement(heading)",
        "    expect(heading).toHaveTextContent('Operations dashboard')",
        "  })",
        "})",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "60"], root);

    expect(result.exitCode).toBe(0);
    expect(result.logs).toContain(
      "Reusing existing target output because component inference is blocked"
    );
    expect(result.stdout).not.toContain("[BLOCKING] component-target");
  });

  it("blocks single-file targets that do not export a JSX component", async () => {
    const root = await createSandbox("non-component-file");
    const modulePath = join(root, "src", "reviewTotals.ts");
    await mkdir(dirname(modulePath), { recursive: true });
    await writeFile(
      modulePath,
      [
        "export function reviewTotals(values: number[]) {",
        "  return values.reduce((total, value) => total + value, 0)",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([modulePath], root);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("[BLOCKING] component-target");
    expect(result.stdout).toContain(
      "could not resolve an exported JSX component"
    );
  });

  it("rejects test files as target inputs", async () => {
    const root = await createSandbox("reject-test-file");
    const componentPath = join(root, "src", "CheckoutForm.test.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      "export default function CheckoutFormTest() { return null }\n",
      "utf-8"
    );

    const result = await runTarget([componentPath], root);

    expect(result.exitCode).toBe(2);
    expect(result.errors).toBe("");
    expect(result.logs.match(/^Error: .+$/gmu)).toEqual([
      expect.stringContaining("Target component must be a source module"),
    ]);
  });

  it("generates tests for all component files when a directory is passed", async () => {
    const root = await createSandbox("dir-multi");
    const srcDir = join(root, "src");
    await mkdir(srcDir, { recursive: true });

    await writeFile(
      join(srcDir, "Header.tsx"),
      [
        "export default function Header() {",
        "  return <h1>Site Header</h1>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Footer.tsx"),
      [
        "export default function Footer() {",
        "  return <p>Site Footer</p>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        const componentName = componentPath
          .replace(/^src\//u, "")
          .replace(/\.tsx$/u, "");
        const outputPath = join(srcDir, "tests", `${componentName}.test.tsx`);
        await writeGeneratedOutput(root, outputPath, componentName);
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(0);
    expect(result.logs).toContain("Directory loop mode enabled");
    expect(result.logs).toContain("Directory loop tracker:");
    expect(tracker).toContain(
      "| Status | Path | Output | Current score | Updated score | Follow-up | Kind |"
    );
    expect(tracker).toContain(
      `| completed | src/Footer.tsx | src/tests/Footer.test.tsx | - | ${TARGET_OUTPUT_SCORE_GATE * 100}% | No follow-up required. | target |`
    );
    expect(tracker).toContain("| completed | src/Footer.tsx |");
    expect(tracker).toContain("| completed | src/Header.tsx |");

    const headerTest = await readFile(
      join(srcDir, "tests", "Header.test.tsx"),
      "utf-8"
    );
    expect(headerTest).toContain("describe('Header'");

    const footerTest = await readFile(
      join(srcDir, "tests", "Footer.test.tsx"),
      "utf-8"
    );
    expect(footerTest).toContain("describe('Footer'");
  });

  it("skips test files when scanning a directory", async () => {
    const root = await createSandbox("dir-skip-tests");
    const srcDir = join(root, "src");
    await mkdir(srcDir, { recursive: true });

    await writeFile(
      join(srcDir, "Button.tsx"),
      [
        "export default function Button() {",
        "  return <button>Click me</button>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Existing.test.tsx"),
      "import { render } from '@testing-library/react'\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async () => {
        const outputPath = join(srcDir, "tests", "Button.test.tsx");
        await writeGeneratedOutput(root, outputPath, "Button");
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.thrown).toBeUndefined();
    expect(result.exitCode).toBe(0);
    expect(result.logs).toContain("Moved 1 existing test file into");
    expect(result.logs).toContain("Processing 1 pending component file");
    expect(tracker).toContain(
      "| completed | src/Button.tsx | src/tests/Button.test.tsx |"
    );
    const movedTest = await readFile(
      join(srcDir, "tests", "Existing.test.tsx"),
      "utf-8"
    );
    expect(movedTest).toContain(
      "import { render } from '@testing-library/react'"
    );
  });

  it("moves colocated directory-loop tests into tests and rewrites relative imports", async () => {
    const root = await createSandbox("dir-move-tests");
    const srcDir = join(root, "src");
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Button.tsx"),
      "export default function Button() { return <button>Click me</button> }\n",
      "utf-8"
    );
    await writeFile(join(srcDir, "helper.ts"), "export const label = 'x'\n");
    await writeFile(join(srcDir, "api.ts"), "export const api = {}\n");
    await writeFile(join(srcDir, "setup.ts"), "export {}\n");
    await writeFile(
      join(srcDir, "Button.test.tsx"),
      [
        "import './setup'",
        "import Button from './Button'",
        "import { label } from './helper'",
        "import { describe, vi } from 'vitest'",
        "",
        "vi.mock('./api', () => ({ api: {} }))",
        "const helper = require('./helper')",
        "",
        "describe('Button', () => {})",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async () => {
        await seedGeneratedTestRecord(
          root,
          join(srcDir, "tests", "Button.test.tsx")
        );
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);
    const movedTest = await readFile(
      join(srcDir, "tests", "Button.test.tsx"),
      "utf-8"
    );

    expect(result.exitCode).toBe(0);
    expect(result.logs).toContain("Moved 1 existing test file into");
    await expect(
      readFile(join(srcDir, "Button.test.tsx"), "utf-8")
    ).rejects.toThrow();
    expect(movedTest).toContain("import '../setup'");
    expect(movedTest).toContain("import Button from '../Button'");
    expect(movedTest).toContain("import { label } from '../helper'");
    expect(movedTest).toContain("vi.mock('../api'");
    expect(movedTest).toContain("require('../helper')");
    expect(tracker).toContain(
      "| completed | src/Button.tsx | src/tests/Button.test.tsx |"
    );
  });

  it("skips non-component source files when scanning a directory", async () => {
    const root = await createSandbox("dir-skip-non-components");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Button.tsx"),
      [
        "export default function Button() {",
        "  return <button>Click me</button>",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );
    await writeFile(
      join(srcDir, "constants.ts"),
      "export const TAX_RATE = 0.05\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        calls.push(componentPath);
        const outputPath = join(srcDir, "tests", "Button.test.tsx");
        await writeGeneratedOutput(root, outputPath, "Button");
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(["src/Button.tsx"]);
    expect(result.logs).toContain("Skipping 1 non-component source file");
    expect(tracker).toContain(
      "| completed | src/Button.tsx | src/tests/Button.test.tsx |"
    );
    expect(tracker).not.toContain("constants.ts");
  });

  it("skips already-cleared components when building the directory loop tracker", async () => {
    const root = await createSandbox("dir-existing-test");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Header.tsx"),
      "export default function Header() { return <h1>Site Header</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Header.test.tsx"),
      "describe('Header', () => {})\n",
      "utf-8"
    );
    await seedGeneratedTestRecord(root, join(srcDir, "Header.test.tsx"));
    await writeFile(
      join(srcDir, "Footer.tsx"),
      "export default function Footer() { return <p>Site Footer</p> }\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        calls.push(componentPath);
        const componentName = componentPath
          .replace(/^src\//u, "")
          .replace(/\.tsx$/u, "");
        const outputPath = join(srcDir, "tests", `${componentName}.test.tsx`);
        await writeGeneratedOutput(root, outputPath, componentName);
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(["src/Footer.tsx", "src/Header.tsx"]);
    expect(result.logs).toContain("Moved 1 existing test file into");
    expect(result.logs).toContain("Processing 2 pending component files");
    expect(tracker).toContain(
      "| completed | src/Header.tsx | src/tests/Header.test.tsx |"
    );
    expect(tracker).toContain(
      "| completed | src/Footer.tsx | src/tests/Footer.test.tsx |"
    );
  });

  it("requeues existing outputs when their latest stored score is below the target gate", async () => {
    const root = await createSandbox("dir-existing-low-score");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Alpha.test.tsx"),
      "describe('Alpha', () => {})\n",
      "utf-8"
    );
    await seedGeneratedTestRecord(root, join(srcDir, "Alpha.test.tsx"), {
      total: TARGET_OUTPUT_SCORE_GATE * 100 - 1,
    });
    await writeFile(
      join(srcDir, "Beta.tsx"),
      "export default function Beta() { return <h1>Beta</h1> }\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        calls.push(componentPath);
        const componentName = componentPath
          .replace(/^src\//u, "")
          .replace(/\.tsx$/u, "");
        const outputPath = join(srcDir, "tests", `${componentName}.test.tsx`);
        await writeGeneratedOutput(root, outputPath, componentName);
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.exitCode).toBe(0);
    expect(calls[0]).toBe("src/Alpha.tsx");
    expect(result.logs).toContain("Moved 1 existing test file into");
    expect(tracker).toContain(
      "| completed | src/Alpha.tsx | src/tests/Alpha.test.tsx |"
    );
    expect(tracker).toContain(
      "| completed | src/Beta.tsx | src/tests/Beta.test.tsx |"
    );
  });

  it("marks missing outputs as failed and continues through the remaining pending components", async () => {
    const root = await createSandbox("dir-loop-stop");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Beta.tsx"),
      "export default function Beta() { return <h1>Beta</h1> }\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        calls.push(componentPath);
        if (componentPath === "src/Beta.tsx") {
          const outputPath = join(srcDir, "tests", "Beta.test.tsx");
          await writeGeneratedOutput(root, outputPath, "Beta");
          return { exitCode: 0 };
        }

        return { exitCode: 1 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.exitCode).toBe(1);
    expect(calls).toEqual(["src/Alpha.tsx", "src/Beta.tsx"]);
    expect(result.logs).toContain(
      "Directory loop completed with 1 failed component file."
    );
    expect(result.logs).toContain("Failed: src/Alpha.tsx");
    expect(tracker).toContain(
      "| failed | src/Alpha.tsx | src/tests/Alpha.test.tsx | - | - | No generated test output was produced.<br>Per-file target run exited with code 1. | target |"
    );
    expect(tracker).toContain(
      `| completed | src/Beta.tsx | src/tests/Beta.test.tsx | - | ${TARGET_OUTPUT_SCORE_GATE * 100}% | No follow-up required. | target |`
    );
  });

  it("marks low-quality outputs as failed, continues, and requeues failed entries on rerun", async () => {
    const root = await createSandbox("dir-loop-retry-gated");
    const srcDir = join(root, "src");
    const firstRunCalls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Beta.tsx"),
      "export default function Beta() { return <h1>Beta</h1> }\n",
      "utf-8"
    );

    const firstRun = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        firstRunCalls.push(componentPath);

        if (componentPath === "src/Alpha.tsx") {
          const outputPath = join(srcDir, "tests", "Alpha.test.tsx");
          await writeGeneratedOutput(root, outputPath, "Alpha", {
            requiresReview: true,
            total: 64,
          });
          return { exitCode: 1 };
        }

        const outputPath = join(srcDir, "tests", "Beta.test.tsx");
        await writeGeneratedOutput(root, outputPath, "Beta");
        return { exitCode: 0 };
      },
    });
    const firstTracker = await readDirectoryTracker(firstRun.logs);

    expect(firstRun.exitCode).toBe(1);
    expect(firstRunCalls).toEqual(["src/Alpha.tsx", "src/Beta.tsx"]);
    expect(firstTracker).toContain(
      "| failed | src/Alpha.tsx | src/tests/Alpha.test.tsx | - | 64% | Generated output did not clear the target gate (64/100, D).<br>Manual review required (64/100, D).<br>Per-file target run exited with code 1. | target |"
    );
    expect(firstTracker).toContain(
      `| completed | src/Beta.tsx | src/tests/Beta.test.tsx | - | ${TARGET_OUTPUT_SCORE_GATE * 100}% | No follow-up required. | target |`
    );

    const secondRunCalls: string[] = [];

    const secondRun = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        secondRunCalls.push(componentPath);
        const outputPath = join(srcDir, "tests", "Alpha.test.tsx");
        await writeGeneratedOutput(root, outputPath, "Alpha");
        return { exitCode: 0 };
      },
    });
    const secondTracker = await readDirectoryTracker(secondRun.logs);

    expect(secondRun.exitCode).toBe(0);
    expect(secondRunCalls).toEqual(["src/Alpha.tsx"]);
    expect(secondTracker).toContain(
      `| completed | src/Alpha.tsx | src/tests/Alpha.test.tsx | 64% | ${TARGET_OUTPUT_SCORE_GATE * 100}% | No follow-up required. | target |`
    );
    expect(secondTracker).toContain("| completed | src/Beta.tsx |");
  });

  it("resumes directory-loop work from existing completed outputs", async () => {
    const root = await createSandbox("dir-loop-resume");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Alpha.test.tsx"),
      "describe('Alpha', () => {})\n",
      "utf-8"
    );
    await seedGeneratedTestRecord(root, join(srcDir, "Alpha.test.tsx"));
    await writeFile(
      join(srcDir, "Beta.tsx"),
      "export default function Beta() { return <h1>Beta</h1> }\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root, {
      runDirectoryLoopComponent: async ({ componentPath }) => {
        calls.push(componentPath);
        const componentName = componentPath
          .replace(/^src\//u, "")
          .replace(/\.tsx$/u, "");
        const outputPath = join(srcDir, "tests", `${componentName}.test.tsx`);
        await writeGeneratedOutput(root, outputPath, componentName);
        return { exitCode: 0 };
      },
    });
    const tracker = await readDirectoryTracker(result.logs);

    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(["src/Alpha.tsx", "src/Beta.tsx"]);
    expect(result.logs).toContain("Moved 1 existing test file into");
    expect(tracker).toContain(
      "| completed | src/Alpha.tsx | src/tests/Alpha.test.tsx |"
    );
    expect(tracker).toContain(
      "| completed | src/Beta.tsx | src/tests/Beta.test.tsx |"
    );
  });

  it("reports no files found when the directory has no component source files", async () => {
    const root = await createSandbox("dir-empty");
    const srcDir = join(root, "src");
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "styles.css"),
      ".foo { color: red; }\n",
      "utf-8"
    );

    const result = await runTarget([srcDir, "--directory-loop"], root);

    expect(result.exitCode).toBe(0);
    expect(result.logs).toContain("No JSX component source files found");
  });

  it("rejects directory input unless --directory-loop is passed", async () => {
    const root = await createSandbox("dir-requires-flag");
    const srcDir = join(root, "src");
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Header.tsx"),
      "export default function Header() { return <h1>Site Header</h1> }\n",
      "utf-8"
    );

    const result = await runTarget([srcDir], root);

    expect(result.exitCode).toBe(2);
    expect(result.logs).toContain("Directory input requires --directory-loop");
  });

  it("rejects --recording when a directory is passed", async () => {
    const root = await createSandbox("dir-recording-incompatible");
    const srcDir = join(root, "src");
    const recordingPath = join(root, "recording.js");
    await mkdir(srcDir, { recursive: true });
    await writeFile(recordingPath, "test('foo', () => {})\n", "utf-8");

    const result = await runTarget(
      [srcDir, "--directory-loop", "--recording", recordingPath],
      root
    );

    expect(result.exitCode).toBe(2);
    expect(result.logs).toContain(
      "--recording is not compatible with directory input"
    );
  });

  it("rejects --directory-loop when the target is a single file", async () => {
    const root = await createSandbox("file-rejects-dir-flag");
    const componentPath = join(root, "src", "Button.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      "export default function Button() { return <button>Click me</button> }\n",
      "utf-8"
    );

    const result = await runTarget([componentPath, "--directory-loop"], root);

    expect(result.exitCode).toBe(2);
    expect(result.logs).toContain(
      "--directory-loop is only valid when the target path is a directory"
    );
  });

  it("rejects invalid --min-score values", async () => {
    const root = await createSandbox("invalid-min-score");
    const componentPath = join(root, "src", "Button.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      "export default function Button() { return <button>Click me</button> }\n",
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "101"], root);

    expect(result.exitCode).toBe(2);
    expect(result.logs).toContain("Invalid --min-score value");
  });

  it("emits a blocking quality finding when --min-score is not met", async () => {
    const root = await createSandbox("custom-min-score-blocking");
    const componentPath = join(root, "src", "CheckoutForm.tsx");
    await mkdir(dirname(componentPath), { recursive: true });
    await writeFile(
      componentPath,
      [
        "export default function CheckoutForm() {",
        "  return (",
        "    <form>",
        "      <label htmlFor='email'>Email</label>",
        "      <input id='email' type='email' />",
        "      <button type='submit'>Submit order</button>",
        "    </form>",
        "  )",
        "}",
        "",
      ].join("\n"),
      "utf-8"
    );

    const result = await runTarget([componentPath, "--min-score", "100"], root);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("[BLOCKING] quality");
    expect(result.stdout).toContain("--min-score 100/100");
  });

  it("forwards --min-score through directory-loop subprocess parameters", async () => {
    const root = await createSandbox("dir-loop-forward-min-score");
    const srcDir = join(root, "src");
    const seenMinScores: Array<number | undefined> = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );

    const result = await runTarget(
      [srcDir, "--directory-loop", "--min-score", "88"],
      root,
      {
        runDirectoryLoopComponent: async ({ commandOptions }) => {
          seenMinScores.push(commandOptions.minScore);
          const outputPath = join(srcDir, "tests", "Alpha.test.tsx");
          await writeGeneratedOutput(root, outputPath, "Alpha", {
            total: 90,
            requiresReview: false,
          });
          return { exitCode: 0 };
        },
      }
    );

    expect(result.exitCode).toBe(0);
    expect(seenMinScores).toEqual([88]);
  });

  it("marks existing outputs as completed when they meet a custom --min-score even if requiresReview is true", async () => {
    const root = await createSandbox("dir-loop-custom-min-score-complete");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Alpha.test.tsx"),
      "describe('Alpha', () => {})\n",
      "utf-8"
    );
    await seedGeneratedTestRecord(root, join(srcDir, "Alpha.test.tsx"), {
      total: 90,
      requiresReview: true,
    });

    const result = await runTarget(
      [srcDir, "--directory-loop", "--min-score", "85"],
      root,
      {
        runDirectoryLoopComponent: async ({ componentPath }) => {
          calls.push(componentPath);
          await writeGeneratedOutput(
            root,
            join(srcDir, "tests", "Alpha.test.tsx"),
            "Alpha",
            { total: 90, requiresReview: true }
          );
          return { exitCode: 0 };
        },
      }
    );

    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(["src/Alpha.tsx"]);
    expect(result.logs).toContain("Moved 1 existing test file into");
    expect(result.logs).toContain(
      "Directory loop tracker is complete; no pending component source files remain."
    );
  });

  it("requeues existing outputs when they fall below a custom --min-score", async () => {
    const root = await createSandbox("dir-loop-custom-min-score-requeue");
    const srcDir = join(root, "src");
    const calls: string[] = [];
    await mkdir(srcDir, { recursive: true });
    await writeFile(
      join(srcDir, "Alpha.tsx"),
      "export default function Alpha() { return <h1>Alpha</h1> }\n",
      "utf-8"
    );
    await writeFile(
      join(srcDir, "Alpha.test.tsx"),
      "describe('Alpha', () => {})\n",
      "utf-8"
    );
    await seedGeneratedTestRecord(root, join(srcDir, "Alpha.test.tsx"), {
      total: 85,
      requiresReview: false,
    });

    const result = await runTarget(
      [srcDir, "--directory-loop", "--min-score", "90"],
      root,
      {
        runDirectoryLoopComponent: async ({ componentPath }) => {
          calls.push(componentPath);
          const outputPath = join(srcDir, "tests", "Alpha.test.tsx");
          await writeGeneratedOutput(root, outputPath, "Alpha", {
            total: 92,
            requiresReview: false,
          });
          return { exitCode: 0 };
        },
      }
    );

    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(["src/Alpha.tsx"]);
  });
});
