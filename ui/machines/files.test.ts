import { expect, it } from "vitest";
import { createActor } from "xstate";

import { PAGE_SIZE } from "../lib/files";
import { dispatch, filesEventSchema } from "../schemas/events";
import { filesMachine } from "./files";
import { report } from "./fixture";

it("filters, sorts, expands, pages and resets from either state", () => {
  const actor = createActor(filesMachine, { input: report }).start();
  const read = () => actor.getSnapshot();
  expect(read().matches("idle")).toBe(true);
  expect(read().context.rows).toEqual(report.files);
  dispatch(actor, filesEventSchema, { type: "SEARCH", text: "  greeting " });
  expect(read().context.rows).toEqual([report.files[0]]);
  actor.send({ type: "GRADE", grade: "A" });
  expect(read().matches("empty")).toBe(true);
  actor.send({ type: "CLEAR" });
  expect(read().matches("idle")).toBe(true);
  for (const code of ["unknown", "constructor"])
    actor.send({ type: "FILTER", code });
  expect(read().context.filters.code).toBeNull();
  expect(read().context.rows).toEqual(report.files);
  actor.send({ type: "FILTER", code: "fire-event-usage" });
  expect(read().context.rows).toEqual([report.files[0]]);
  actor.send({ type: "FILTER", code: null });
  actor.send({ type: "SORT", key: "score" });
  expect(read().context.rows[0]).toEqual(report.files[1]);
  actor.send({ type: "SORT", key: "score" });
  expect(read().context.rows[0]).toEqual(report.files[0]);
  actor.send({ type: "SORT", key: "path", direction: "asc" });
  expect(read().context.rows[0]).toEqual(report.files[1]);
  actor.send({ type: "SHOW_PATTERN", code: "fire-event-usage" });
  expect(read().context.rows).toEqual([report.files[0]]);
  actor.send({ type: "SHOW_GRADE", grade: "A" });
  expect(read().context.rows).toEqual([report.files[1]]);
  const id = report.files[1]!.fileId;
  actor.send({ type: "EXPAND", id, open: true });
  expect(read().context.expanded.has(id)).toBe(true);
  actor.send({ type: "EXPAND", id, open: false });
  expect(read().context.expanded.has(id)).toBe(false);
  actor.stop();

  const many = createActor(filesMachine, {
    input: {
      ...report,
      files: Array.from({ length: PAGE_SIZE + 1 }, () => report.files[0]!),
    },
  }).start();
  many.send({ type: "PAGE", page: 3 });
  expect(many.getSnapshot().context.page).toBe(1);
  many.send({ type: "SEARCH", text: "not-found" });
  expect(many.getSnapshot().context.page).toBe(0);
  expect(many.getSnapshot().matches("empty")).toBe(true);
  many.stop();
});
