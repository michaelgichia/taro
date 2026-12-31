import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { fixtureImports } from "#core/component-scenario-fixtures.ts";
import { inferComponentTargetPlan } from "#core/component-targeting.ts";
import { generateTestFromGroups } from "#core/generator.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});

async function makePlan(
  scenarios: unknown,
  fixtureModule?: string,
  rawJson?: string,
  source?: string
) {
  const root = await mkdtemp(join(tmpdir(), "taro-explicit-scenarios-"));
  roots.push(root);
  const componentPath = join(root, "Status.tsx");
  const file = join(root, "scenarios.json");
  await writeFile(
    componentPath,
    source ??
      'export function Status({ status }: { status: "active" | "pending" }) { return <p role="status">{status}</p> }'
  );
  await writeFile(
    join(root, "fixture.ts"),
    "export const make = () => ({ props: { status: 'active' }, controls: { complete: () => {} } })"
  );
  await writeFile(
    file,
    rawJson ?? JSON.stringify({ version: 1, scenarios, fixtureModule })
  );
  return inferComponentTargetPlan({
    projectRoot: root,
    componentPath,
    outputPath: join(root, "Status.test.tsx"),
    scenarioFile: file,
  });
}

const makeScenario = (status: string) => ({
  name: `shows ${status}`,
  props: { status },
  steps: [
    {
      action: "assert",
      query: { role: "status" },
      matcher: { kind: "text", value: status },
    },
  ],
});

describe("explicit component scenarios", () => {
  it("generates typed distinct prop values and separate assertions for the same query", async () => {
    const plan = await makePlan([
      makeScenario("active"),
      makeScenario("pending"),
    ]);
    const code = generateTestFromGroups(
      "Status",
      plan.analyzedRecording.intentGroups,
      {
        queryResults: plan.queryResults,
        scenarios: plan.scenarios,
        renderTarget: plan.renderTarget,
        renderExpression: plan.renderExpression,
        setupPropsType: plan.setupPropsType,
      }
    ).code;
    expect(
      plan.findings.some((finding) => finding.severity === "BLOCKING")
    ).toBe(false);
    expect(code).toContain("overrides: Parameters<typeof Status>[0]");
    expect(code).toContain('setup({"status":"active"})');
    expect(code).toContain('setup({"status":"pending"})');
    expect(code).toContain(
      "screen.getByRole('status')).toHaveTextContent(\"active\")"
    );
    expect(code).toContain(
      "screen.getByRole('status')).toHaveTextContent(\"pending\")"
    );
  });

  it("rejects missing prop values and ending with an unasserted interaction", async () => {
    await expect(
      makePlan([{ ...makeScenario("active"), props: {} }])
    ).rejects.toThrow("declared prop names");
    await expect(
      makePlan([
        {
          ...makeScenario("active"),
          steps: [{ action: "click", query: { role: "button" } }],
        },
      ])
    ).rejects.toThrow("final step must assert");
  });

  it("rejects duplicate scenario names and arbitrary executable matcher text", async () => {
    await expect(
      makePlan([makeScenario("active"), makeScenario("active")])
    ).rejects.toThrow("Duplicate scenario");
    await expect(
      makePlan([
        {
          ...makeScenario("active"),
          steps: [
            {
              action: "assert",
              query: { role: "status" },
              matcher: { kind: "arbitrary", value: "process.exit()" },
            },
          ],
        },
      ])
    ).rejects.toThrow();
  });

  it("generates a fresh typed fixture and awaits explicit boundary completion between observable assertions", async () => {
    const plan = await makePlan(
      [
        {
          name: "pending and resolved states",
          factory: "make",
          props: {},
          steps: [
            { action: "click", query: { role: "button", name: "Submit" } },
            {
              action: "assert",
              query: { role: "button", name: "Pending" },
              matcher: { kind: "disabled" },
              wait: true,
              afterControl: "complete",
            },
            {
              action: "assert",
              query: { role: "status" },
              matcher: { kind: "text", value: "active" },
              wait: true,
            },
          ],
        },
      ],
      "fixture.ts"
    );
    const code = generateTestFromGroups(
      "Status",
      plan.analyzedRecording.intentGroups,
      {
        queryResults: plan.queryResults,
        scenarios: plan.scenarios,
        renderTarget: plan.renderTarget,
        renderExpression: plan.renderExpression,
        setupPropsType: plan.setupPropsType,
        additionalImports: plan.additionalImports,
        preludeImports: plan.preludeImports,
      }
    ).code;
    expect(code).toContain(
      'import { make as scenarioFixture0 } from "./fixture"'
    );
    expect(code.indexOf("import { make as scenarioFixture0 }")).toBeLessThan(
      code.indexOf("import { Status }")
    );
    expect(code).toContain("const fixture = scenarioFixture0({})");
    expect(code).toContain("setup(fixture.props)");
    expect(code).toContain(
      "expect(await screen.findByRole('button', { name: 'Pending' })).toBeDisabled()"
    );
    expect(code).toContain(
      "await act(async () => { await fixture.controls.complete() })"
    );
    expect(code).toContain(
      "expect(await screen.findByRole('status')).toHaveTextContent"
    );
    expect(code).toMatch(
      /import \{[^}]*act[^}]*\} from '@testing-library\/react'/
    );
  });

  it("rejects controls without a factory, final unsettled actions, and async absence", async () => {
    const raw = makeScenario("active");
    await expect(
      makePlan([
        {
          ...raw,
          steps: [{ ...raw.steps[0], afterControl: "complete" }, raw.steps[0]],
        },
      ])
    ).rejects.toThrow("requires a scenario factory");
    await expect(
      makePlan(
        [
          {
            ...raw,
            factory: "make",
            steps: [{ ...raw.steps[0], afterControl: "complete" }],
          },
        ],
        "fixture.ts"
      )
    ).rejects.toThrow("final step must assert");
    await expect(
      makePlan([
        {
          ...raw,
          steps: [{ ...raw.steps[0], matcher: { kind: "absent" }, wait: true }],
        },
      ])
    ).rejects.toThrow("absent query");
  });

  it("rejects absolute or symlink-escaped fixture imports and invalid identifiers", async () => {
    const root = await mkdtemp(join(tmpdir(), "taro-fixture-root-"));
    const outside = await mkdtemp(join(tmpdir(), "taro-fixture-outside-"));
    roots.push(root, outside);
    const foreign = join(outside, "fixture.ts");
    await writeFile(foreign, "export const make = () => ({})");
    await symlink(foreign, join(root, "outside.ts"));
    await expect(
      fixtureImports(root, join(root, "Component.test.tsx"), foreign, ["make"])
    ).rejects.toThrow("repo-local");
    await expect(
      fixtureImports(root, join(root, "Component.test.tsx"), "outside.ts", [
        "make",
      ])
    ).rejects.toThrow("inside the owning project");
    await expect(
      makePlan(
        [{ ...makeScenario("active"), factory: "make(); process.exit()" }],
        "fixture.ts"
      )
    ).rejects.toThrow();
  });
  it("rejects a prototype-related key before parsing can silently remove it", async () => {
    const props = JSON.parse(
      '{"status":"active","__proto__":{"injected":true}}'
    );
    await expect(
      makePlan([{ ...makeScenario("active"), props }])
    ).rejects.toThrow("Prototype-related keys");
  });

  it("rejects numbers that overflow finite JSON representation", async () => {
    const raw = JSON.stringify({
      version: 1,
      scenarios: [makeScenario("active")],
    }).replace('"status":"active"', '"status":1e999');
    await expect(makePlan([], undefined, raw)).rejects.toThrow(
      "Scenario numbers must be finite"
    );
  });

  it("rejects a directory masquerading as a fixture module", async () => {
    const root = await mkdtemp(join(tmpdir(), "taro-fixture-directory-"));
    roots.push(root);
    await mkdir(join(root, "fixture.ts"));
    await expect(
      fixtureImports(root, join(root, "Component.test.tsx"), "fixture.ts", [
        "make",
      ])
    ).rejects.toThrow("inside the owning project");
  });

  it("emits package-native CommonJS fixture imports and prevents arbitrary export identifiers", async () => {
    const root = await mkdtemp(join(tmpdir(), "taro-fixture-import-"));
    roots.push(root);
    await writeFile(join(root, "fixture.ts"), "export const make = () => ({})");
    const resolved = await fixtureImports(
      root,
      join(root, "Component.test.tsx"),
      "fixture.ts",
      ["make", "make"],
      "cjs"
    );
    expect(resolved.imports).toEqual([
      'const { make: scenarioFixture0 } = require("./fixture")',
    ]);
    await expect(
      fixtureImports(root, join(root, "Component.test.tsx"), "fixture.ts", [
        "bad();",
      ])
    ).rejects.toThrow();
  });
});

const asyncStatus =
  'export async function Status({ status }: { status: "active" | "pending" }) { return <p role="status">{await Promise.resolve(status)}</p> }';
const awaitedScenarios = (scenarios: unknown) =>
  JSON.stringify({
    version: 1,
    renderMode: "await-server-component",
    scenarios,
  });

describe("explicit async Server Component scenarios", () => {
  it("awaits the real component before RTL render and before all assertions", async () => {
    const cases = [makeScenario("active"), makeScenario("pending")];
    const plan = await makePlan(
      cases,
      undefined,
      awaitedScenarios(cases),
      asyncStatus
    );
    expect(
      plan.findings.some((finding) => finding.severity === "BLOCKING")
    ).toBe(false);
    const code = generateTestFromGroups(
      "Status",
      plan.analyzedRecording.intentGroups,
      {
        queryResults: plan.queryResults,
        scenarios: plan.scenarios,
        renderTarget: plan.renderTarget,
        renderExpression: plan.renderExpression,
        setupPropsType: plan.setupPropsType,
        awaitSetup: plan.awaitSetup,
      }
    ).code;
    expect(code).toContain(
      "const setup = async (overrides: Parameters<typeof Status>[0])"
    );
    expect(code).toContain(
      "const renderResult = render(await Status(overrides))"
    );
    expect(code).toContain('await setup({"status":"active"})');
    expect(code).toContain('await setup({"status":"pending"})');
    expect(code).toContain(
      "screen.getByRole('status')).toHaveTextContent(\"active\")"
    );
    expect(code).not.toContain("<Status");
  });

  it("rejects implicit async rendering and misuse of direct invocation for a synchronous component", async () => {
    const cases = [makeScenario("active")];
    await expect(
      makePlan(cases, undefined, undefined, asyncStatus)
    ).rejects.toThrow("await-server-component");
    await expect(
      makePlan(cases, undefined, awaitedScenarios(cases))
    ).rejects.toThrow("await-server-component");
  });

  it("blocks direct invocation of an async module explicitly marked as client", async () => {
    const cases = [makeScenario("active")];
    const plan = await makePlan(
      cases,
      undefined,
      awaitedScenarios(cases),
      `"use client"; ${asyncStatus}`
    );
    expect(plan.findings).toContainEqual(
      expect.objectContaining({
        severity: "BLOCKING",
        message: expect.stringContaining("async client component"),
      })
    );
    expect(plan.awaitSetup).toBeUndefined();
  });
});

const rejected = {
  name: "rejects the restricted route",
  props: {},
  renderRejection: { message: "Route unavailable", digest: "RESTRICTED;404" },
};
const routeSource =
  'export function Status() { return <p role="status">Ready</p> }';
function routeCode(plan: Awaited<ReturnType<typeof makePlan>>) {
  return generateTestFromGroups("Status", plan.analyzedRecording.intentGroups, {
    scenarios: plan.scenarios,
    renderTarget: plan.renderTarget,
    renderExpression: plan.renderExpression,
    setupPropsType: plan.setupPropsType,
    awaitSetup: plan.awaitSetup,
    preludeImports: plan.preludeImports,
    additionalImports: plan.additionalImports,
  }).code;
}

describe("explicit render rejection and setup-only scenarios", () => {
  it("generates an exact synchronous render error assertion and excludes unused screen import", async () => {
    const raw = [
      { ...rejected, setupFactory: "make", setupData: { mode: "restricted" } },
    ];
    const plan = await makePlan(raw, "fixture.ts", undefined, routeSource);
    const code = routeCode(plan);
    expect(
      plan.findings.some((finding) => finding.severity === "BLOCKING")
    ).toBe(false);
    expect(code).toContain("import { render } from '@testing-library/react'");
    expect(code).not.toContain("screen");
    expect(code).toContain('await scenarioFixture0({"mode":"restricted"})');
    expect(code).toContain(
      'expect(() => setup()).toThrow(expect.objectContaining({"message":"Route unavailable","digest":"RESTRICTED;404"}))'
    );
    expect(code.indexOf("await scenarioFixture0(")).toBeLessThan(
      code.indexOf("expect(() => setup())")
    );
    expect(code).not.toContain("fixture.props");
  });

  it("generates awaited rejection and normal DOM render in separate cases with fresh setup-only factories", async () => {
    const cases = [
      {
        ...rejected,
        setupFactory: "make",
        setupData: { mode: "restricted" },
        renderRejection: { digest: "RESTRICTED;404" },
      },
      {
        ...makeScenario("Ready"),
        props: {},
        setupFactory: "make",
        setupData: { mode: "open" },
      },
    ];
    const plan = await makePlan(
      cases,
      "fixture.ts",
      JSON.stringify({
        version: 1,
        renderMode: "await-server-component",
        fixtureModule: "fixture.ts",
        scenarios: cases,
      }),
      routeSource.replace("export function", "export async function")
    );
    const code = routeCode(plan);
    expect(code).toContain("render(await Status())");
    expect(code).toContain(
      'await expect(setup()).rejects.toMatchObject({"digest":"RESTRICTED;404"})'
    );
    expect(code).toContain('await scenarioFixture0({"mode":"open"})');
    expect(code).toContain("await setup()");
    expect(code).toContain(
      "screen.getByRole('status')).toHaveTextContent(\"Ready\")"
    );
    expect(code).not.toContain("fixture.props");
  });

  it.each([
    [{ ...rejected, renderRejection: {} }, "exact message or digest"],
    [{ ...rejected, renderRejection: { digest: "" } }, "Invalid string"],
    [
      { ...rejected, renderRejection: { digest: 404 } },
      "expected string, received number",
    ],
    [
      { ...rejected, renderRejection: { matcher: "arbitrary()" } },
      "Unrecognized key",
    ],
    [{ ...rejected, steps: makeScenario("active").steps }, "never both"],
    [{ name: "no outcome", props: {} }, "never both"],
    [
      { ...rejected, setupData: { mode: "restricted" } },
      "requires a setup-only factory",
    ],
    [
      { ...rejected, factory: "make", setupFactory: "make" },
      "mutually exclusive",
    ],
    [{ ...rejected, setupFactory: "make(); process.exit()" }, "Invalid string"],
    [
      { ...rejected, setupFactory: "make", props: { undeclared: true } },
      "declared prop names",
    ],
  ])("rejects invalid scenario boundary %j", async (value, message) => {
    await expect(
      makePlan([value], "fixture.ts", undefined, routeSource)
    ).rejects.toThrow(message);
  });

  it("rejects fixture controls without a prop fixture and does not reinterpret a factory's props as setup data", async () => {
    const steps = [
      { ...makeScenario("Ready").steps[0], afterControl: "complete" },
      makeScenario("Ready").steps[0],
    ];
    await expect(
      makePlan(
        [{ name: "bad controls", props: {}, setupFactory: "make", steps }],
        "fixture.ts",
        undefined,
        routeSource
      )
    ).rejects.toThrow("requires a scenario factory");
    await expect(
      makePlan(
        [{ ...rejected, factory: "make" }],
        "fixture.ts",
        undefined,
        routeSource
      )
    ).rejects.toThrow("requires component props");
  });
});
