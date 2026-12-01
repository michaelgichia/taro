import { assign, setup } from "xstate";
import type { z } from "zod";

import type { ReportData } from "../../src/report/schema";
import {
  filterFiles,
  PAGE_SIZE,
  sortFiles,
  type FileFilters,
} from "../lib/files";
import { filesEventSchema, patternCodeSchema } from "../schemas/events";

type Event = z.infer<typeof filesEventSchema>;
type Context = {
  files: ReportData["files"];
  codes: ReadonlySet<string>;
  filters: FileFilters;
  rows: ReportData["files"];
  page: number;
  expanded: ReadonlySet<string>;
};

const defaults: FileFilters = {
  text: "",
  grade: "all",
  code: null,
  key: "points",
  direction: "desc",
};

function update(context: Context, filters: FileFilters) {
  return {
    filters,
    rows: sortFiles(filterFiles(context.files, filters), filters),
    page: 0,
  };
}

export const filesMachine = setup({
  types: {} as { context: Context; input: ReportData; events: Event },
  guards: {
    noRows: ({ context }) => !context.rows.length,
    hasRows: ({ context }) => context.rows.length > 0,
    knownPattern: ({ context, event }) =>
      (event.type === "FILTER" || event.type === "SHOW_PATTERN") &&
      (event.code === null ||
        patternCodeSchema(context.codes).safeParse(event.code).success),
  },
}).createMachine({
  context: ({ input }) => ({
    files: input.files,
    codes: new Set(input.patterns.map(({ code }) => code)),
    filters: defaults,
    rows: sortFiles(input.files, defaults),
    page: 0,
    expanded: new Set(),
  }),
  initial: "idle",
  states: {
    idle: { always: { guard: "noRows", target: "empty" } },
    empty: { always: { guard: "hasRows", target: "idle" } },
  },
  on: {
    SEARCH: {
      actions: assign(({ context, event }) =>
        update(context, { ...context.filters, text: event.text })
      ),
    },
    GRADE: {
      actions: assign(({ context, event }) =>
        update(context, { ...context.filters, grade: event.grade })
      ),
    },
    SHOW_GRADE: {
      actions: assign(({ context, event }) =>
        update(context, { ...defaults, grade: event.grade })
      ),
    },
    FILTER: {
      guard: "knownPattern",
      actions: assign(({ context, event }) =>
        update(context, { ...context.filters, code: event.code })
      ),
    },
    SHOW_PATTERN: {
      guard: "knownPattern",
      actions: assign(({ context, event }) =>
        update(context, { ...defaults, code: event.code })
      ),
    },
    SORT: {
      actions: assign(({ context, event }) => {
        const { key, direction } = context.filters;
        const nextDirection =
          event.direction ??
          (key === event.key && direction === "desc" ? "asc" : "desc");
        return update(context, {
          ...context.filters,
          key: event.key,
          direction: nextDirection,
        });
      }),
    },
    EXPAND: {
      actions: assign(({ context, event }) => {
        const expanded = new Set(context.expanded);
        if (event.open) expanded.add(event.id);
        else expanded.delete(event.id);
        return { expanded };
      }),
    },
    PAGE: {
      actions: assign({
        page: ({ context, event }) =>
          Math.min(
            event.page,
            Math.max(0, Math.ceil(context.rows.length / PAGE_SIZE) - 1)
          ),
      }),
    },
    CLEAR: { actions: assign(({ context }) => update(context, defaults)) },
  },
});
