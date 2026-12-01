import type { GradeDimensions } from "#types/store.ts";

type ReasonExample = { bad: string; good: string };

interface ReasonDescription {
  title: string;
  dimension: keyof GradeDimensions;
  defaultSeverity: "info" | "advisory" | "blocker";
  fix: string;
  example?: ReasonExample;
}

function entry(
  title: string,
  dimension: ReasonDescription["dimension"],
  defaultSeverity: ReasonDescription["defaultSeverity"],
  fix: string,
  example?: ReasonExample
): ReasonDescription {
  return {
    title,
    dimension,
    defaultSeverity,
    fix,
    ...(example && { example }),
  };
}

const button = 'screen.getByRole("button", { name: "Save" })';
const input = 'screen.getByRole("textbox", { name: "Profile name" })';
const user = "const user = userEvent.setup();";
const render = "render(<ProfileForm />);";
const click = `await user.click(${button});`;
const status =
  'expect(screen.getByRole("status")).toHaveTextContent("Profile saved");';
const save = [user, render, click, status].join("\n");
const onSave =
  "const onSave = vi.fn();\nrender(<ProfileForm onSave={onSave} />);";
const publish = [user, onSave, click].join("\n");
const payload = 'expect(onSave).toHaveBeenCalledWith({ name: "Ada" });';
const examples = {
  "fire-event-usage": {
    bad: [render, `fireEvent.click(${button});`, status].join("\n"),
    good: save,
  },
  "layout-coupled-selectors": {
    bad: [
      user,
      "const { container } = render(<ProfileForm />);",
      'await user.click(container.querySelector(".primary")!);',
      status,
    ].join("\n"),
    good: save,
  },
  "implementation-detail-assertions": {
    bad: [
      user,
      render,
      click,
      `expect(${button}).toHaveClass("primary");`,
    ].join("\n"),
    good: save,
  },
  "regex-text-matcher": {
    bad: [
      user,
      render,
      click,
      'expect(screen.getByText(/profile saved/i)).toHaveTextContent("Profile saved");',
    ].join("\n"),
    good: [
      user,
      render,
      click,
      'expect(screen.getByText("Profile saved")).toHaveTextContent("Profile saved");',
    ].join("\n"),
  },
  "loose-payload": {
    bad:
      publish +
      "\nexpect(onSave).toHaveBeenCalledWith({ name: expect.any(String) });",
    good: publish + "\n" + payload,
  },
  "generic-mock-call-assertions": {
    bad: publish + "\nexpect(onSave).toHaveBeenCalledTimes(1);",
    good: publish + "\n" + payload,
  },
  "no-assertions": { bad: [user, render, click].join("\n"), good: save },
  "unverified-scenario": { bad: [user, render, click].join("\n"), good: save },
  "weak-assertions-only": {
    bad: render + '\nexpect(screen.getByRole("button")).toBeInTheDocument();',
    good: save,
  },
  "presence-only-assertions": {
    bad: render + '\nexpect(screen.getByRole("button")).toBeInTheDocument();',
    good: save,
  },
  "visibility-assertions-only": {
    bad: render + '\nexpect(screen.getByRole("button")).toBeVisible();',
    good: save,
  },
  "static-render-assertions": {
    bad: render + `\nexpect(${button}).toBeVisible();`,
    good: save,
  },
  "test-id-queries": {
    bad: [
      user,
      render,
      'await user.click(screen.getByTestId("save"));',
      status,
    ].join("\n"),
    good: save,
  },
  "placeholder-queries": {
    bad:
      render +
      '\nexpect(screen.getByPlaceholderText("Profile name")).toHaveValue("Ada");',
    good: render + `\nexpect(${input}).toHaveValue("Ada");`,
  },
  "query-to-be-defined": {
    bad: render + `\nexpect(${input}).toBeDefined();`,
    good: render + `\nexpect(${input}).toHaveValue("Ada");`,
  },
};

export const REASON_CATALOG: Readonly<
  Partial<Record<string, ReasonDescription>>
> = {
  "implementation-detail-assertions": entry(
    "Class or style assertion",
    "assertions",
    "advisory",
    "Assert a user-observable result that survives a restyle and use a real browser to verify layout because jsdom does not compute it.",
    examples["implementation-detail-assertions"]
  ),
  "module-mock-replaces-exports": entry(
    "Package mock replaces exports",
    "boundaries",
    "advisory",
    "Preserve the original module exports and override only the collaborator needed by the test."
  ),
  "overlong-scenario": entry(
    "Overlong scenario",
    "structure",
    "advisory",
    "Move shared setup into a helper and split independently verifiable scenarios."
  ),
  "recorded-query-stability": entry(
    "Less stable recorded queries",
    "queries",
    "advisory",
    "Replace fragile recorded queries with accessible roles and names where the UI provides them."
  ),
  "unverified-scenario": entry(
    "Scenario has no assertion Taro recognizes",
    "structure",
    "advisory",
    "Add a recognized assertion for the visible result or collaborator contract in each affected scenario.",
    examples["unverified-scenario"]
  ),
  "leaf-render-boundary": entry(
    "Leaf render misses the container flow",
    "boundaries",
    "advisory",
    "Render the nearest module or page that owns the trigger and dialog lifecycle."
  ),
  "inline-hook-mock": entry(
    "Internal query or mutation hook mocked inline",
    "boundaries",
    "advisory",
    "Use a shared mock fixture or render the boundary that owns the hook."
  ),
  "protected-ui-boundary-mock": entry(
    "Repository UI wrapper replaced by a mock",
    "boundaries",
    "advisory",
    "Keep the repository UI wrapper real and address portal, animation, or cleanup problems in the test environment."
  ),
  "boundary-warnings": entry(
    "Unresolved boundary warnings",
    "structure",
    "blocker",
    "Resolve the render or mock boundary warnings shown with the test."
  ),
  "branch-coverage-signal": entry(
    "Partial branch coverage",
    "structure",
    "advisory",
    "Add a focused test for an uncovered, user-observable branch or event handler."
  ),
  "clean-mock-reset": entry(
    "Isolated mock setup",
    "structure",
    "info",
    "Keep mock resets and each scenario’s implementation in the owning test lifecycle."
  ),
  "code-only-query-scoring": entry(
    "Queries scored from code",
    "queries",
    "info",
    "Review query quality using the test’s semantic roles, labels, and exact text."
  ),
  "component-mock-reimplementation": entry(
    "Mock reimplements a component",
    "boundaries",
    "blocker",
    "Use a minimal mock and verify the contract passed to the component."
  ),
  "duplicate-const-source": entry(
    "Duplicate test constants",
    "structure",
    "blocker",
    "Give shared IDs, labels, and roles a single source in the test."
  ),
  "dynamic-prop-shape-dispatcher": entry(
    "Dynamic mock guesses the component",
    "boundaries",
    "blocker",
    "Choose a mock by module identity and verify the actual props it receives."
  ),
  "exact-payload-assertions": entry(
    "Exact payload assertions",
    "assertions",
    "info",
    "Keep exact expectations for typed values passed to collaborators."
  ),
  "fire-event-usage": entry(
    "Uses fireEvent",
    "structure",
    "advisory",
    "Replace fireEvent with a userEvent interaction that matches what a person does.",
    examples["fire-event-usage"]
  ),
  "generic-component-contract": entry(
    "Overly broad test behavior",
    "structure",
    "advisory",
    "Split broad component tests into named, focused behaviors."
  ),
  "generic-mock-call-assertions": entry(
    "Generic mock call assertion",
    "assertions",
    "advisory",
    "Assert the exact payload as well as the call count.",
    examples["generic-mock-call-assertions"]
  ),
  "static-render-assertions": entry(
    "Render-only checks",
    "assertions",
    "advisory",
    "Assert the result of a user action or a state change, not only what is present on first render.",
    examples["static-render-assertions"]
  ),
  "hardcoded-fixture": entry(
    "Repeated render fixtures",
    "structure",
    "advisory",
    "Reuse a base fixture and override the values that matter to each test."
  ),
  "helper-assertion": entry(
    "Assertions in a setup helper",
    "structure",
    "advisory",
    "Move assertions into the tests that own those behaviors."
  ),
  "incomplete-asset-mock": entry(
    "Asset mock hides the rendered branch",
    "boundaries",
    "advisory",
    "Expose a stable identity and forward props from the asset mock."
  ),
  "large-suite": entry(
    "Large test suite",
    "structure",
    "advisory",
    "Group related cases and extract repeated setup to make each behavior easy to find."
  ),
  "layout-coupled-selectors": entry(
    "Layout-coupled DOM traversal",
    "queries",
    "blocker",
    "Replace direct DOM traversal with queries by accessible role, name, or label.",
    examples["layout-coupled-selectors"]
  ),
  "loose-payload": entry(
    "Loose payload assertion",
    "assertions",
    "advisory",
    "Assert the actual known values passed to the mocked collaborator.",
    examples["loose-payload"]
  ),
  "manual-dom-repair": entry(
    "Manual DOM cleanup",
    "boundaries",
    "blocker",
    "Fix the leak at the component or portal boundary and rely on normal RTL cleanup."
  ),
  "marker-placement-conflicts": entry(
    "Conflicting assertion markers",
    "boundaries",
    "blocker",
    "Put each Recorder assertion marker next to the interaction that establishes its outcome."
  ),
  "marker-placement-corrections": entry(
    "Assertion marker placement corrected",
    "boundaries",
    "advisory",
    "Verify that each generated assertion follows the interaction it is intended to check."
  ),
  "marker-quality-gate-fail": entry(
    "Recorder assertions missing",
    "assertions",
    "blocker",
    "Convert the unresolved Recorder assertion markers into explicit RTL expectations."
  ),
  "marker-quality-gate-pass": entry(
    "Recorder assertions converted",
    "assertions",
    "info",
    "Preserve the converted assertions as the interaction flow changes."
  ),
  "marker-quality-gate-pass-no-markers": entry(
    "No Recorder markers detected",
    "assertions",
    "info",
    "Use explicit RTL expectations for the outcomes you want to protect."
  ),
  "missing-asset-mock": entry(
    "Unresolved asset mock",
    "boundaries",
    "blocker",
    "Use the repository’s asset handling convention for the rendered import."
  ),
  "missing-dynamic-mock": entry(
    "Unresolved dynamic import mock",
    "boundaries",
    "blocker",
    "Scope a mock to the dynamically imported module when it forms a test boundary."
  ),
  "missing-framework-mock": entry(
    "Unresolved framework mock",
    "boundaries",
    "blocker",
    "Use a real framework wrapper or the repository’s framework mock for that dependency."
  ),
  "missing-helper-mock": entry(
    "Unresolved helper mock",
    "boundaries",
    "advisory",
    "Use a real helper or provide the smallest mock that preserves its contract."
  ),
  "missing-hook-mock": entry(
    "Unresolved hook mock",
    "boundaries",
    "advisory",
    "Configure the hook’s provider or mock its return shape for the scenario."
  ),
  "missing-visible-outcome": entry(
    "User-visible outcome missing",
    "assertions",
    "advisory",
    "Add an assertion for the result the user sees after the action."
  ),
  "mixed-reset-boundary": entry(
    "Multiple mock reset mechanisms",
    "boundaries",
    "advisory",
    "Choose one complete mock reset strategy for the suite."
  ),
  "multiple-tests": entry(
    "Behaviors tested separately",
    "structure",
    "info",
    "Keep each test focused on a single observable behavior."
  ),
  "no-assertions": entry(
    "No outcome assertions",
    "assertions",
    "blocker",
    "Add an assertion that would fail when the expected behavior breaks.",
    examples["no-assertions"]
  ),
  "overloaded-hoisted-state": entry(
    "Hoisted mock state has too many roles",
    "boundaries",
    "advisory",
    "Keep hoisted spies, constants, and per-test state in separate declarations."
  ),
  "passthrough-module-mock": entry(
    "Mock preserves module exports",
    "boundaries",
    "info",
    "Keep the real module exports and override only the collaborator under test."
  ),
  "placeholder-queries": entry(
    "Placeholder-based queries",
    "queries",
    "advisory",
    "Query form controls by their associated labels or accessible names.",
    examples["placeholder-queries"]
  ),
  "placeholder-render-target": entry(
    "Placeholder render target",
    "structure",
    "blocker",
    "Render the actual component or module that owns the behavior."
  ),
  "positional-role-query": entry(
    "Positional role query",
    "queries",
    "blocker",
    "Select the element by role and accessible name instead of indexing into a list."
  ),
  "presence-only-assertions": entry(
    "Presence-only assertions",
    "assertions",
    "advisory",
    "Assert an exact text, value, state, or payload that proves the outcome.",
    examples["presence-only-assertions"]
  ),
  "query-checkpoints": entry(
    "Unresolved query checkpoints",
    "queries",
    "blocker",
    "Replace each checkpoint with a stable query supported by the rendered UI."
  ),
  "query-to-be-defined": entry(
    "Redundant query assertion",
    "assertions",
    "advisory",
    "Use the throwing query directly or assert a meaningful property of its result.",
    examples["query-to-be-defined"]
  ),
  "regex-text-matcher": entry(
    "Regex used for exact text",
    "queries",
    "advisory",
    "Use the exact text string unless the pattern is part of the behavior.",
    examples["regex-text-matcher"]
  ),
  "role-queries": entry(
    "Accessible role queries",
    "queries",
    "info",
    "Keep role queries tied to the accessible names that users see or hear."
  ),
  "shared-fixtures": entry(
    "Shared setup fixtures",
    "structure",
    "info",
    "Keep the common fixture and override only the values relevant to a case."
  ),
  "shared-mock-support": entry(
    "Shared mock support",
    "boundaries",
    "info",
    "Reuse the repository’s shared mock factory and configure the scenario locally."
  ),
  "shared-mutable-mock-state": entry(
    "Shared mutable mock state",
    "boundaries",
    "advisory",
    "Configure mock state per test through stable hoisted spies."
  ),
  "source-branch-family-gap": entry(
    "Important component branch uncovered",
    "structure",
    "blocker",
    "Add a focused test for the missing branch listed in the score details."
  ),
  "split-async-mock-assertions": entry(
    "Related async assertions split apart",
    "assertions",
    "advisory",
    "Keep call count and payload checks in the same waitFor callback."
  ),
  "strong-assertions": entry(
    "Specific assertions",
    "assertions",
    "info",
    "Keep exact expectations for important visible and collaborator outcomes."
  ),
  "test-id-queries": entry(
    "Uses test ID queries",
    "queries",
    "advisory",
    "Prefer an accessible role, label, or name for the element.",
    examples["test-id-queries"]
  ),
  "untested-exports": entry(
    "Exported utilities lack focused tests",
    "structure",
    "advisory",
    "Add a focused case for each exported utility named in the score."
  ),
  "visibility-assertions-only": entry(
    "Visibility-only assertions",
    "assertions",
    "advisory",
    "Check the text, value, or state that changes as part of the behavior.",
    examples["visibility-assertions-only"]
  ),
  "weak-assertions-only": entry(
    "Weak outcome assertions",
    "assertions",
    "advisory",
    "Use a specific matcher that proves the user-visible outcome.",
    examples["weak-assertions-only"]
  ),
};
