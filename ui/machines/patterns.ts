import { assign, setup } from "xstate";
import type { z } from "zod";

import { sortPatterns, type Pattern } from "../lib/evidence";
import { patternCodeSchema, patternsEventSchema } from "../schemas/events";

type Event = z.infer<typeof patternsEventSchema>;

export const patternsMachine = setup({
  types: {} as {
    context: {
      patterns: Pattern[];
      selected: string | undefined;
      codes: ReadonlySet<string>;
    };
    input: Pattern[];
    events: Event;
  },
  guards: {
    byPoints: ({ event }) => event.type === "ORDER" && event.order === "points",
  },
}).createMachine({
  context: ({ input }) => {
    const patterns = sortPatterns(
      input.filter(({ files }) => files > 0),
      "points"
    );
    return {
      patterns,
      selected: patterns[0]?.code,
      codes: new Set(patterns.map(({ code }) => code)),
    };
  },
  initial: "byPoints",
  states: { byPoints: {}, byFiles: {} },
  on: {
    ORDER: [
      {
        guard: "byPoints",
        target: ".byPoints",
        actions: assign({
          patterns: ({ context }) => sortPatterns(context.patterns, "points"),
        }),
      },
      {
        target: ".byFiles",
        actions: assign({
          patterns: ({ context }) => sortPatterns(context.patterns, "files"),
        }),
      },
    ],
    SELECT: {
      guard: ({ context, event }) =>
        patternCodeSchema(context.codes).safeParse(event.code).success,
      actions: assign({ selected: ({ event }) => event.code }),
    },
  },
});
