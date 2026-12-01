import { assign, setup } from "xstate";
import type { z } from "zod";

import { patternCodeSchema, ruleSheetEventSchema } from "../schemas/events";

type Event = z.infer<typeof ruleSheetEventSchema>;

export const ruleSheetMachine = setup({
  types: {} as {
    context: { code: string | null; codes: ReadonlySet<string> };
    input: ReadonlySet<string>;
    events: Event;
  },
}).createMachine({
  context: ({ input }) => ({ code: null, codes: input }),
  initial: "closed",
  states: { closed: {}, open: { on: { CLOSE: { target: "closed" } } } },
  on: {
    OPEN: {
      guard: ({ context, event }) =>
        patternCodeSchema(context.codes).safeParse(event.code).success,
      target: ".open",
      actions: assign({ code: ({ event }) => event.code }),
    },
  },
});
