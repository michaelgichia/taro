import { z } from "zod";

import { reportGradeSchema } from "../../src/report/schema";

export const screenSchema = z.enum([
  "overview",
  "patterns",
  "files",
  "rules",
  "trend",
]);
export type Screen = z.infer<typeof screenSchema>;
export const gradeFilterSchema = z.union([z.literal("all"), reportGradeSchema]);
export const searchSchema = z.string().max(200);
export const sortKeySchema = z.enum([
  "path",
  "score",
  "grade",
  "findings",
  "points",
  "churn",
]);
export const directionSchema = z.enum(["asc", "desc"]);
export const patternOrderSchema = z.enum(["points", "files"]);
export const trendRangeSchema = z.enum(["30", "90", "all"]);
export const clipboardPayloadSchema = z.string().min(1);
const code = z.string().min(1);
const id = z.string().regex(/^[a-f0-9]{12}$/u);
const element = z.custom<HTMLElement>(
  (value) => typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);

export function readHash(hash: string): Screen {
  const screen = screenSchema.safeParse(/^#screen-([a-z]+)$/u.exec(hash)?.[1]);
  return screen.success ? screen.data : "overview";
}

export function patternCodeSchema(codes: ReadonlySet<string>) {
  return code.refine((value) => codes.has(value), "Unknown pattern code");
}

const event = <T extends string>(type: T) =>
  z.object({ type: z.literal(type) });

export const appEventSchema = z.discriminatedUnion("type", [
  event("NAVIGATE").extend({
    screen: screenSchema,
    focus: z.boolean().optional(),
  }),
  event("HASH_CHANGED").extend({ screen: screenSchema }),
  event("SHOW_FILES").extend({ code }),
  event("SHOW_GRADE").extend({ grade: reportGradeSchema }),
  event("OPEN_PATTERNS"),
  event("FOCUS_PANEL").extend({ element }),
]);
export const filesEventSchema = z.discriminatedUnion("type", [
  event("SEARCH").extend({ text: searchSchema }),
  event("GRADE").extend({ grade: gradeFilterSchema }),
  event("SHOW_GRADE").extend({ grade: reportGradeSchema }),
  event("FILTER").extend({ code: code.nullable() }),
  event("SHOW_PATTERN").extend({ code }),
  event("SORT").extend({
    key: sortKeySchema,
    direction: directionSchema.optional(),
  }),
  event("EXPAND").extend({ id, open: z.boolean() }),
  event("PAGE").extend({ page: z.number().int().nonnegative() }),
  event("CLEAR"),
]);
export const patternsEventSchema = z.discriminatedUnion("type", [
  event("ORDER").extend({ order: patternOrderSchema }),
  event("SELECT").extend({ code }),
]);
export const ruleSheetEventSchema = z.discriminatedUnion("type", [
  event("OPEN").extend({ code }),
  event("CLOSE"),
]);
export const trendEventSchema = z.discriminatedUnion("type", [
  event("RANGE").extend({ range: trendRangeSchema }),
]);
export const copyEventSchema = z.discriminatedUnion("type", [
  event("COPY").extend({ text: clipboardPayloadSchema }),
]);

export function dispatch<Event>(
  actor: { send: (event: Event) => void },
  schema: z.ZodType<Event>,
  raw: unknown
) {
  const result = schema.safeParse(raw);
  if (result.success) actor.send(result.data);
}
