import { expect, it } from "vitest";
import { createActor } from "xstate";

import { ruleSheetMachine } from "./rule-sheet";

it("opens only known rules, changes the preview, and closes", () => {
  const actor = createActor(ruleSheetMachine, {
    input: new Set(["first", "second"]),
  }).start();
  const read = () => actor.getSnapshot();
  expect(read().matches("closed")).toBe(true);
  actor.send({ type: "OPEN", code: "unknown" });
  expect(read().matches("closed")).toBe(true);
  actor.send({ type: "OPEN", code: "first" });
  expect(read().matches("open")).toBe(true);
  expect(read().context.code).toBe("first");
  actor.send({ type: "OPEN", code: "second" });
  expect(read().context.code).toBe("second");
  actor.send({ type: "CLOSE" });
  expect(read().matches("closed")).toBe(true);
  actor.stop();
});
