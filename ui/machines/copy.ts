import { assign, fromPromise, setup } from "xstate";
import type { z } from "zod";

import { copyEventSchema } from "../schemas/events";

type Input = {
  write: (text: string) => Promise<void>;
  notify: (message: string, type: "success" | "error") => void;
};

export const copyMachine = setup({
  types: {} as {
    context: Input & { text: string };
    input: Input;
    events: z.infer<typeof copyEventSchema>;
  },
  actors: {
    write: fromPromise<void, Input & { text: string }>(({ input }) =>
      input.write(input.text)
    ),
  },
  delays: { confirmation: 2400 },
  actions: {
    success: ({ context }) => context.notify("Copied to clipboard", "success"),
    failure: ({ context }) =>
      context.notify("Could not copy to clipboard", "error"),
  },
}).createMachine({
  context: ({ input }) => ({ ...input, text: "" }),
  initial: "idle",
  states: {
    idle: {
      on: {
        COPY: {
          target: "copying",
          actions: assign({ text: ({ event }) => event.text }),
        },
      },
    },
    copying: {
      invoke: {
        src: "write",
        input: ({ context }) => context,
        onDone: { target: "copied", actions: "success" },
        onError: { target: "failed", actions: "failure" },
      },
    },
    copied: { after: { confirmation: "idle" } },
    failed: { after: { confirmation: "idle" } },
  },
});
