import { basename } from "node:path";

import type { z } from "zod";

import { readStoreText, writeStoreText } from "#core/store/io.ts";

export async function readJsonl<T>(
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  warn: (message: string) => void = (message) =>
    process.stderr.write(message + "\n")
): Promise<T[]> {
  const contents = await readStoreText(path);
  const rows: T[] = [];
  const lines = (contents ?? "").split(/\r?\n/u);

  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(schema.parse(JSON.parse(line)));
    } catch {
      warn(`[taro] Skipping malformed ${basename(path)} line ${index + 1}.`);
    }
  }

  return rows;
}

function serializeRows(rows: readonly unknown[]): string {
  return rows.map((row) => JSON.stringify(row) + "\n").join("");
}

export async function appendJsonl(
  path: string,
  rows: readonly unknown[]
): Promise<void> {
  if (!rows.length) return;
  const contents = await readStoreText(path);
  const prefix =
    contents && !contents.endsWith("\n") ? contents + "\n" : (contents ?? "");
  await writeStoreText(path, prefix + serializeRows(rows));
}

export async function rewriteJsonl(
  path: string,
  rows: readonly unknown[]
): Promise<void> {
  await writeStoreText(path, serializeRows(rows));
}
