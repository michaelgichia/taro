import {
  assign,
  fromCallback,
  fromPromise,
  sendTo,
  setup,
  type ActorRefFrom,
} from "xstate";
import type { z } from "zod";

import { type ReportData, validateReportData } from "../../src/report/schema";
import {
  appEventSchema,
  patternCodeSchema,
  readHash,
  type Screen,
} from "../schemas/events";
import { filesMachine } from "./files";
import { patternsMachine } from "./patterns";
import { ruleSheetMachine } from "./rule-sheet";
import { trendMachine } from "./trend";

type Event = z.infer<typeof appEventSchema>;
type Navigation = {
  read: () => string;
  write: (screen: Screen) => void;
  subscribe: (listen: () => void) => () => void;
};
type Input = { navigation: Navigation; fetchData: typeof fetch };
type Ready = {
  data: ReportData;
  codes: ReadonlySet<string>;
  files: ActorRefFrom<typeof filesMachine>;
  patterns: ActorRefFrom<typeof patternsMachine>;
  ruleSheet: ActorRefFrom<typeof ruleSheetMachine>;
  trend: ActorRefFrom<typeof trendMachine>;
};
type Context = Input & {
  screen: Screen;
  ready: Ready | null;
  error: string | null;
  focusPanel: boolean;
};

export const appMachine = setup({
  types: {} as { context: Context; input: Input; events: Event },
  actors: {
    data: fromPromise<ReportData, typeof fetch>(async ({ input, signal }) => {
      const response = await input("./data.json", { signal }).catch(() => {
        throw new Error(
          "Could not reach data.json. Serve the report folder over HTTP."
        );
      });
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? "data.json is missing. Run taro report to export the folder again."
            : `Could not load data.json (HTTP ${response.status}).`
        );
      const body: unknown = await response.json().catch(() => {
        throw new Error("data.json is not valid JSON.");
      });
      return validateReportData(body);
    }),
    hash: fromCallback<Event, Navigation>(({ input, sendBack }) =>
      input.subscribe(() =>
        sendBack({ type: "HASH_CHANGED", screen: readHash(input.read()) })
      )
    ),
    files: filesMachine,
    patterns: patternsMachine,
    ruleSheet: ruleSheetMachine,
    trend: trendMachine,
  },
  actions: {
    openPatterns: assign(({ context }) => {
      context.navigation.write("patterns");
      return { screen: "patterns" as const, focusPanel: true };
    }),
    openFiles: assign(({ context }) => {
      context.navigation.write("files");
      return { screen: "files" as const, focusPanel: true };
    }),
  },
}).createMachine({
  context: ({ input }) => ({
    ...input,
    screen: "overview",
    ready: null,
    error: null,
    focusPanel: false,
  }),
  initial: "loading",
  states: {
    loading: {
      invoke: {
        src: "data",
        input: ({ context }: { context: Context }) => context.fetchData,
        onDone: {
          target: "ready",
          actions: assign(({ context, event, spawn }) => {
            const data = event.output;
            const codes = new Set(data.patterns.map(({ code }) => code));
            return {
              screen: readHash(context.navigation.read()),
              ready: {
                data,
                codes,
                files: spawn("files", { input: data }),
                patterns: spawn("patterns", { input: data.patterns }),
                ruleSheet: spawn("ruleSheet", {
                  input: new Set(
                    data.patterns
                      .filter(({ ruleBlock }) => ruleBlock)
                      .map(({ code }) => code)
                  ),
                }),
                trend: spawn("trend"),
              },
            };
          }),
        },
        onError: {
          target: "failed",
          actions: assign({
            error: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : "Could not load data.json.",
          }),
        },
      },
    },
    ready: {
      invoke: { src: "hash", input: ({ context }) => context.navigation },
      on: {
        NAVIGATE: {
          actions: [
            sendTo(({ context }) => context.ready!.ruleSheet, {
              type: "CLOSE",
            }),
            assign(({ context, event }) => {
              context.navigation.write(event.screen);
              return { screen: event.screen, focusPanel: event.focus ?? false };
            }),
          ],
        },
        HASH_CHANGED: {
          guard: ({ context, event }) => context.screen !== event.screen,
          actions: [
            sendTo(({ context }) => context.ready!.ruleSheet, {
              type: "CLOSE",
            }),
            assign({ screen: ({ event }) => event.screen, focusPanel: false }),
          ],
        },
        OPEN_PATTERNS: {
          actions: [
            sendTo(({ context }) => context.ready!.patterns, {
              type: "ORDER",
              order: "points",
            }),
            "openPatterns",
          ],
        },
        SHOW_FILES: {
          guard: ({ context, event }) =>
            patternCodeSchema(context.ready!.codes).safeParse(event.code)
              .success,
          actions: [
            sendTo(
              ({ context }) => context.ready!.files,
              ({ event }) => ({ type: "SHOW_PATTERN", code: event.code })
            ),
            "openFiles",
          ],
        },
        SHOW_GRADE: {
          actions: [
            sendTo(
              ({ context }) => context.ready!.files,
              ({ event }) => ({ type: "SHOW_GRADE", grade: event.grade })
            ),
            "openFiles",
          ],
        },
        FOCUS_PANEL: {
          guard: ({ context }) => context.focusPanel,
          actions: [
            ({ event }) => event.element.focus(),
            assign({ focusPanel: false }),
          ],
        },
      },
    },
    failed: {},
  },
});
