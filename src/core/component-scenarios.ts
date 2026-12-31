/** Explicit, data-only scenario input for component-target generation. */
import { readFile } from "node:fs/promises";

import { z } from "zod";

import {
  fixtureIdentifier,
  fixtureImports,
} from "#core/component-scenario-fixtures.ts";
import type { ComponentTargetPlan } from "#core/component-targeting.types.ts";
import { escapeSingleQuote } from "#core/string-utils.ts";
import type {
  ItGroup,
  JsScenarioPlan,
  NormalizedStep,
  QueryDescriptor,
  QueryResult,
} from "#types/recording.ts";

const singleLine = z.string().regex(/^[^\r\n]+$/u);
const query = z
  .object({
    role: singleLine.regex(/^[a-z][a-z0-9-]*$/u),
    name: singleLine.optional(),
  })
  .strict();
const matcher = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), value: singleLine }).strict(),
  z
    .object({
      kind: z.literal("value"),
      value: z.union([z.string(), z.number(), z.null()]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("attribute"),
      name: singleLine,
      value: z.string(),
    })
    .strict(),
  z.object({ kind: z.literal("absent") }).strict(),
  z.object({ kind: z.literal("disabled") }).strict(),
  z.object({ kind: z.literal("enabled") }).strict(),
]);
const steps = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("assert"),
      query,
      matcher,
      wait: z.boolean().optional(),
      afterControl: fixtureIdentifier.optional(),
    })
    .strict(),
  z.object({ action: z.literal("click"), query }).strict(),
  z.object({ action: z.literal("fill"), query, value: singleLine }).strict(),
  z.object({ action: z.literal("select"), query, value: singleLine }).strict(),
]);
const renderRejection = z
  .object({ message: singleLine.optional(), digest: singleLine.optional() })
  .strict()
  .refine(
    (value) => Boolean(value.message || value.digest),
    "Render rejection requires an exact message or digest"
  );
const scenario = z
  .object({
    name: singleLine,
    props: z.record(z.string(), z.unknown()),
    factory: fixtureIdentifier.optional(),
    setupFactory: fixtureIdentifier.optional(),
    setupData: z.record(z.string(), z.unknown()).optional(),
    renderRejection: renderRejection.optional(),
    steps: z
      .array(steps)
      .min(1)
      .refine((entries) => {
        const last = entries.at(-1);
        return last?.action === "assert" && !last.afterControl;
      }, "The final step must assert an observable outcome")
      .optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.steps) !== Boolean(value.renderRejection),
    "Supply either DOM steps or an exact render rejection, never both"
  )
  .refine(
    (value) => !(value.factory && value.setupFactory),
    "Prop and setup-only factories are mutually exclusive"
  )
  .refine(
    (value) => !value.setupData || Boolean(value.setupFactory),
    "Setup data requires a setup-only factory"
  );
const scenarioFile = z
  .object({
    version: z.literal(1),
    renderMode: z.literal("await-server-component").optional(),
    fixtureModule: singleLine.optional(),
    scenarios: z.array(scenario).min(1),
  })
  .strict();

type ScenarioStep = z.infer<typeof steps>;

function assertionMatcher(
  step: Extract<ScenarioStep, { action: "assert" }>
): string {
  const m = step.matcher;
  switch (m.kind) {
    case "text":
      return `.toHaveTextContent(${JSON.stringify(m.value)})`;
    case "value":
      return `.toHaveValue(${JSON.stringify(m.value)})`;
    case "attribute":
      return `.toHaveAttribute(${JSON.stringify(m.name)}, ${JSON.stringify(m.value)})`;
    case "absent":
      return ".not.toBeInTheDocument()";
    case "disabled":
      return ".toBeDisabled()";
    case "enabled":
      return ".toBeEnabled()";
  }
}

function normalizeStep(
  step: ScenarioStep,
  id: string
): { step: NormalizedStep; result: QueryResult } {
  const method =
    step.action === "assert" && step.matcher.kind === "absent"
      ? "queryByRole"
      : step.action === "assert" && step.wait
        ? "findByRole"
        : "getByRole";
  const { role, name } = step.query;
  const raw = `screen.${method}('${escapeSingleQuote(role)}'${name ? `, { name: '${escapeSingleQuote(name)}' }` : ""})`;
  const descriptor: QueryDescriptor = {
    stepId: id,
    method,
    role,
    name,
    queryRoot: "screen",
    target: name ?? role,
    raw,
  };
  const expected =
    step.action === "assert" ? assertionMatcher(step) : undefined;
  return {
    step: {
      id,
      action: step.action,
      source: "js",
      originalType: method,
      target: name ?? role,
      value: "value" in step ? step.value : undefined,
      metadata: {
        query: descriptor,
        ...(expected ? { assertionMatcher: expected } : {}),
        ...(step.action === "assert" && step.afterControl
          ? { explicitFixtureControl: step.afterControl }
          : {}),
      },
    },
    result: { query: raw, method, quality: "excellent", matcher: expected },
  };
}

function serializeProps(props: Record<string, unknown>): string {
  // JSON only; preserve ordinary object-literal semantics and reject prototype keys.
  return JSON.stringify(props, (key, value: unknown) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new Error(
        "Prototype-related keys are not permitted in scenario props"
      );
    }
    return value;
  });
}

export async function applyExplicitComponentScenarios(
  plan: ComponentTargetPlan,
  file: string,
  declaredProps: string[],
  projectRoot: string,
  outputPath: string,
  importStyle: "esm" | "cjs" = "esm"
): Promise<ComponentTargetPlan> {
  const input = scenarioFile.parse(
    JSON.parse(await readFile(file, "utf8"), (key, value: unknown) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new Error(
          "Prototype-related keys are not permitted in scenarios"
        );
      }
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new Error("Scenario numbers must be finite");
      }
      return value;
    })
  );
  const awaitSetup = input.renderMode === "await-server-component";
  if (Boolean(plan.asyncComponent) !== awaitSetup) {
    throw new Error(
      "Explicit await-server-component render mode is required only for an async Server Component"
    );
  }
  const fixtures = await fixtureImports(
    projectRoot,
    outputPath,
    input.fixtureModule,
    input.scenarios.flatMap((entry) => {
      const factory = entry.factory ?? entry.setupFactory;
      return factory ? [factory] : [];
    }),
    importStyle
  );
  const names = new Set<string>();
  const groups: ItGroup[] = [];
  const scenarios: JsScenarioPlan[] = [];
  const queryResults: QueryResult[] = [];
  let index = 0;
  for (const entry of input.scenarios) {
    if (names.has(entry.name)) throw new Error("Duplicate scenario name");
    names.add(entry.name);
    if (
      !entry.factory &&
      (Object.keys(entry.props).some((key) => !declaredProps.includes(key)) ||
        declaredProps.some((key) => !Object.hasOwn(entry.props, key)))
    ) {
      throw new Error(
        "Scenario props must match the component's declared prop names"
      );
    }
    const steps = entry.steps ?? [];
    if (
      steps.some(
        (step) =>
          step.action === "assert" &&
          step.wait &&
          step.matcher.kind === "absent"
      )
    ) {
      throw new Error("An absent query cannot use findByRole");
    }
    if (
      !entry.factory &&
      steps.some((step) => step.action === "assert" && step.afterControl)
    ) {
      throw new Error("A fixture control requires a scenario factory");
    }
    if (entry.factory && !declaredProps.length)
      throw new Error("Fixture factory requires component props");
    const normalized = steps.map((step) =>
      normalizeStep(step, `explicit-step-${++index}`)
    );
    const group = {
      name: entry.name,
      steps: normalized.map((value) => value.step),
    };
    groups.push(group);
    queryResults.push(...normalized.map((value) => value.result));
    scenarios.push({
      ...group,
      goal: "flow",
      helperRefs: [],
      requiresFreshRender: true,
      markerAssertions: [],
      unresolvedMarkerAssertions: [],
      renderOverrides: declaredProps.length
        ? entry.factory
          ? "fixture.props"
          : serializeProps(entry.props)
        : undefined,
      fixtureSetup: entry.factory
        ? `const fixture = ${fixtures.names.get(entry.factory)}(${serializeProps(entry.props)})`
        : entry.setupFactory
          ? `await ${fixtures.names.get(entry.setupFactory)}(${serializeProps(entry.setupData ?? {})})`
          : undefined,
      renderRejection: entry.renderRejection,
    });
  }
  const allSteps = groups.flatMap((g) => g.steps);
  return {
    ...plan,
    // A data-only, validated fixture replaces only the unresolved *props* finding.
    // Preserve all other boundary, scoring, syntax and review gates.
    findings: plan.findings.filter(
      (finding) =>
        !(
          finding.category === "component-target" &&
          (finding.message.endsWith(
            "Keep this target as a draft until the prop setup is supplied directly."
          ) ||
            finding.message.startsWith(
              "Verified call sites do not supply concrete values for:"
            ) ||
            finding.message.startsWith(
              "Taro inferred prop defaults from verified production call site"
            ) ||
            finding.message.startsWith(
              "Taro could not infer stable user-visible assertions from this component"
            ))
        )
    ),
    analyzedRecording: {
      ...plan.analyzedRecording,
      steps: allSteps,
      rawStepCount: allSteps.length,
      intentGroups: groups,
      diagnostics: {
        ...plan.analyzedRecording.diagnostics,
        rawStepCount: allSteps.length,
        filteredStepCount: allSteps.length,
        intentGroupCount: groups.length,
      },
    },
    additionalImports: [],
    preludeImports: fixtures.imports,
    moduleStatements: [],
    awaitSetup,
    enableSetupOverrides: declaredProps.length > 0,
    setupPropsType:
      declaredProps.length && /\.[cm]?tsx?$/u.test(outputPath)
        ? `Parameters<typeof ${plan.renderTarget.symbol}>[0]`
        : undefined,
    renderExpression: awaitSetup
      ? `await ${plan.renderTarget.symbol}(${declaredProps.length ? "overrides" : ""})`
      : declaredProps.length
        ? `<${plan.renderTarget.symbol} {...overrides} />`
        : `<${plan.renderTarget.symbol} />`,
    scenarios,
    queryResults,
  };
}
