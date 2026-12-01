import { setup } from "xstate";
import type { z } from "zod";

import { trendEventSchema } from "../schemas/events";

export const trendMachine = setup({
  types: {} as { events: z.infer<typeof trendEventSchema> },
}).createMachine({
  initial: "rangeAll",
  states: { range30: {}, range90: {}, rangeAll: {} },
  on: {
    RANGE: [
      { target: ".range30", guard: ({ event }) => event.range === "30" },
      { target: ".range90", guard: ({ event }) => event.range === "90" },
      { target: ".rangeAll" },
    ],
  },
});
