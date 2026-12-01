import { expect, it } from "vitest";
import { createActor } from "xstate";

import { trendMachine } from "./trend";

it("switches between every range", () => {
  const actor = createActor(trendMachine).start();
  expect(actor.getSnapshot().matches("rangeAll")).toBe(true);
  actor.send({ type: "RANGE", range: "30" });
  expect(actor.getSnapshot().matches("range30")).toBe(true);
  actor.send({ type: "RANGE", range: "90" });
  expect(actor.getSnapshot().matches("range90")).toBe(true);
  actor.send({ type: "RANGE", range: "all" });
  expect(actor.getSnapshot().matches("rangeAll")).toBe(true);
  actor.stop();
});
