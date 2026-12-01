import { expect, it } from "vitest";
import { createActor } from "xstate";

import { report } from "./fixture";
import { patternsMachine } from "./patterns";

it("retains the selected pattern when changing order and rejects unknown codes", () => {
  const actor = createActor(patternsMachine, {
    input: report.patterns,
  }).start();
  const read = () => actor.getSnapshot();
  expect(read().matches("byPoints")).toBe(true);
  expect(read().context.selected).toBe("fire-event-usage");
  actor.send({ type: "ORDER", order: "files" });
  expect(read().matches("byFiles")).toBe(true);
  expect(read().context.patterns[0]?.code).toBe("test-id-queries");
  expect(read().context.selected).toBe("fire-event-usage");
  actor.send({ type: "SELECT", code: "test-id-queries" });
  actor.send({ type: "SELECT", code: "unknown" });
  expect(read().context.selected).toBe("test-id-queries");
  actor.send({ type: "ORDER", order: "points" });
  expect(read().matches("byPoints")).toBe(true);
  expect(read().context.patterns[0]?.code).toBe("fire-event-usage");
  actor.stop();
});
