import type { z } from "zod";

import type { manifestSchema } from "#core/store/schemas.ts";
import type { ScoreGradeLetter } from "#types/score.ts";
import type { TaroPackageProfile } from "#types/state.ts";

export type TaroManifest = z.infer<typeof manifestSchema>;

export type TestFileSource =
  | { kind: "recording" | "component"; path: string }
  | { kind: "none"; path: null };

export interface TestFileRow {
  schemaVersion: 1;
  fileId: string;
  packagePath: string;
  testFile: string;
  source: TestFileSource;
  firstGradedAt: string;
}

export interface GradeDimensions {
  queries: number;
  assertions: number;
  structure: number;
  boundaries: number;
}

export interface SnapshotReason {
  code: string;
  dimension: keyof GradeDimensions;
  impact: "positive" | "negative" | "neutral";
  weight: number;
  severity?: "info" | "advisory" | "blocker";
}

export interface GradeSnapshotRow {
  schemaVersion: 1;
  snapshotId: string;
  fileId: string;
  createdAt: string;
  rubricVersion: number;
  taroVersion: string;
  contentHash: string | null;
  evidence: "recording" | "code-only";
  overall: number;
  grade: ScoreGradeLetter;
  gradeCappedBy?: string;
  requiresReview: boolean;
  dimensions: GradeDimensions;
  reasons: SnapshotReason[];
}

export interface BaselineEntry {
  testFile: string;
  overall: number;
}

export interface BaselineFile {
  schemaVersion: 1;
  rubricVersion: number;
  updatedAt: string;
  entries: Record<string, BaselineEntry>;
}

export type PackageProfile = Pick<
  TaroPackageProfile,
  | "packagePath"
  | "packageName"
  | "scannedAt"
  | "testFileCount"
  | "importStyle"
  | "runner"
  | "jestDomSetup"
  | "mockPattern"
  | "folderPattern"
  | "fileExtension"
  | "renderHelpers"
  | "providerWrappers"
  | "fixtureRoots"
  | "teaching"
  | "playwrightAuth"
  | "warnings"
> & { rtlTestFileCount: number };

export interface PackageProfileFile {
  schemaVersion: 1;
  packages: Record<string, PackageProfile>;
}
