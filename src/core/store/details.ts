import type { z } from "zod";

import { readStoreJson, writeStoreJson } from "#core/store/io.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  gradeDetailsSchema,
  STORE_FILE_VERSIONS,
} from "#core/store/schemas.ts";

type GradeDetails = z.infer<typeof gradeDetailsSchema>;

export function readGradeDetails(
  projectRoot: string,
  fileId: string
): Promise<GradeDetails | null> {
  return readStoreJson(
    storePaths(projectRoot).gradeDetails(fileId),
    gradeDetailsSchema
  );
}

export async function writeGradeDetails(
  projectRoot: string,
  fileId: string,
  details: Omit<GradeDetails, "schemaVersion">
): Promise<void> {
  const value = gradeDetailsSchema.parse({
    schemaVersion: STORE_FILE_VERSIONS.details,
    ...details,
  });
  await writeStoreJson(storePaths(projectRoot).gradeDetails(fileId), value);
}
