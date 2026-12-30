import { z } from "zod";

import { findingScopeSchema } from "#core/finding-scope.ts";
import {
  packageProfileSchema,
  taroStateSchema,
} from "#core/state.validation.ts";

export const STORE_SCHEMA_VERSION = 3;
export const STORE_FILE_VERSIONS = {
  testFiles: 1,
  snapshots: 1,
  runs: 1,
  rules: 1,
  sources: 1,
  baseline: 1,
  profile: 1,
  scanCache: 1,
  details: 1,
} as const;

export const packageRelativePathSchema = z
  .string()
  .refine(
    (value) =>
      value === "." ||
      (!/^(?:\/|[A-Za-z]:)/u.test(value) &&
        !value.includes("\\") &&
        value
          .split("/")
          .every((segment) => segment && segment !== "." && segment !== "..")),
    "Expected a POSIX package-relative path."
  );

const fileId = z.string().regex(/^[a-f0-9]{12}$/u);
const snapshotId = z.string().regex(/^[a-f0-9]{16}$/u);
const rubricVersion = z.number().int().positive();
const score = z.number().min(0).max(100);
const testPath = packageRelativePathSchema.refine((value) => value !== ".");
const source = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("recording"), path: testPath }),
  z.object({ kind: z.literal("component"), path: testPath }),
  z.object({ kind: z.literal("none"), path: z.null() }),
]);

const count = z.number().int().nonnegative();

export const projectIdentitySchema = z.object({
  name: z.string().min(1),
  repo: z
    .string()
    .regex(/^[^/\s]+\/[^\s]+$/u)
    .optional(),
  root: packageRelativePathSchema.optional(),
});

export const manifestSchema = z.object({
  project: projectIdentitySchema.optional(),
  schemaVersion: z.literal(STORE_SCHEMA_VERSION),
  taroVersion: z.string(),
  rubricVersion,
  createdAt: z.string(),
  updatedAt: z.string(),
  files: z.object({
    "grades/files.jsonl": z.object({
      schemaVersion: z.literal(STORE_FILE_VERSIONS.testFiles),
    }),
    "grades/snapshots.jsonl": z.object({
      schemaVersion: z.literal(STORE_FILE_VERSIONS.snapshots),
    }),
    "grades/rules.jsonl": z
      .object({ schemaVersion: z.literal(STORE_FILE_VERSIONS.rules) })
      .optional(),
    "grades/runs.jsonl": z
      .object({ schemaVersion: z.literal(STORE_FILE_VERSIONS.runs) })
      .optional(),
    "grades/sources.jsonl": z
      .object({ schemaVersion: z.literal(STORE_FILE_VERSIONS.sources) })
      .optional(),
    "grades/baseline.json": z.object({
      schemaVersion: z.literal(STORE_FILE_VERSIONS.baseline),
    }),
    "profile/packages.json": z.object({
      schemaVersion: z.literal(STORE_FILE_VERSIONS.profile),
    }),
  }),
});

export const testFileRowSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.testFiles),
  fileId,
  packagePath: packageRelativePathSchema,
  testFile: testPath,
  source,
  firstGradedAt: z.string(),
  lines: count.optional(),
  createdAt: z.string().datetime({ offset: true }).optional(),
});

export const gradeDimensionsSchema = z.object({
  queries: score,
  assertions: score,
  structure: score,
  boundaries: score,
});

export const snapshotReasonSchema = z.object({
  ...findingScopeSchema.partial().shape,
  code: z.string(),
  dimension: gradeDimensionsSchema.keyof(),
  impact: z.enum(["positive", "negative", "neutral"]),
  weight: z.number().nonnegative(),
  severity: z.enum(["info", "advisory", "blocker"]).optional(),
});

export const gradeSnapshotRowSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.snapshots),
  snapshotId,
  fileId,
  createdAt: z.string(),
  rubricVersion,
  taroVersion: z.string(),
  contentHash: z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/u)
    .nullable(),
  evidence: z.enum(["recording", "code-only"]),
  overall: score,
  grade: z.enum(["A", "B", "C", "D", "F"]),
  gradeCappedBy: snapshotReasonSchema.shape.code.optional(),
  requiresReview: z.boolean(),
  dimensions: gradeDimensionsSchema,
  reasons: z.array(snapshotReasonSchema),
});

export const runSizeSchema = z.object({
  sourceLines: count.optional(),
  testLines: count.optional(),
  coveredLines: count.optional(),
  coverable: count.optional(),
  sourceFiles: count.optional(),
  sourceFilesWithoutTest: count.optional(),
});

export const sourceRowSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.sources),
  path: testPath,
  lines: count,
  coveredLines: count.optional(),
  coverable: count.optional(),
  testFileIds: z.array(fileId),
  link: z.enum(["declared", "name"]).optional(),
  churn90d: count.optional(),
});
export type SourceRow = z.infer<typeof sourceRowSchema>;

const shortCommit = z
  .string()
  .regex(/^[a-f0-9]{7,64}$/u)
  .nullable();
export const ruleChangeSchema = z.object({
  code: z.string().min(1),
  action: z.enum(["add", "remove"]),
  at: z.string().datetime(),
  commit: shortCommit,
  automatic: z.literal(true).optional(),
});
export type RuleChange = z.infer<typeof ruleChangeSchema>;

export const gradeRunRowSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.runs),
  runId: z.string().uuid(),
  createdAt: z.string().datetime(),
  taroVersion: z.string(),
  rubricVersion,
  commit: shortCommit,
  scope: z.enum(["all", "changed", "paths"]),
  ...runSizeSchema.shape,
  files: count,
  mean: score.nullable(),
  median: score.nullable(),
  grades: z.object({ A: count, B: count, C: count, D: count, F: count }),
  cleanFiles: count,
  cappedFiles: count,
  reasons: z.record(
    z.string(),
    z.object({ files: count, points: z.number().finite().nonnegative() })
  ),
});

export type GradeRunRow = z.infer<typeof gradeRunRowSchema>;

export const baselineSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.baseline),
  rubricVersion,
  updatedAt: z.string(),
  entries: z.record(fileId, z.object({ testFile: testPath, overall: score })),
});

export const packageProfileFileSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.profile),
  packages: z.record(
    packageRelativePathSchema,
    packageProfileSchema
      .pick({
        packagePath: true,
        packageName: true,
        scannedAt: true,
        testFileCount: true,
        importStyle: true,
        runner: true,
        jestDomSetup: true,
        mockPattern: true,
        folderPattern: true,
        fileExtension: true,
        renderHelpers: true,
        providerWrappers: true,
        fixtureRoots: true,
        teaching: true,
        playwrightAuth: true,
        warnings: true,
      })
      .extend({
        packagePath: packageRelativePathSchema,
        rtlTestFileCount: z.number().int().nonnegative(),
      })
  ),
});

const cacheVersion = z.literal(STORE_FILE_VERSIONS.scanCache);
export const scanCacheSchemas = {
  conventions: packageProfileSchema
    .pick({ conventions: true, exemplars: true })
    .extend({ schemaVersion: cacheVersion }),
  renderTargets: packageProfileSchema
    .pick({ renderTargets: true })
    .extend({ schemaVersion: cacheVersion }),
  boundaryProfiles: packageProfileSchema
    .pick({ boundaryProfiles: true })
    .extend({ schemaVersion: cacheVersion }),
  boundaryExemplars: packageProfileSchema
    .pick({ boundaryExemplars: true })
    .extend({ schemaVersion: cacheVersion }),
  interactionContracts: packageProfileSchema
    .pick({ interactionContracts: true })
    .extend({ schemaVersion: cacheVersion }),
  mutationLifecycles: packageProfileSchema
    .pick({ mutationLifecycles: true })
    .extend({ schemaVersion: cacheVersion }),
  mockTargets: packageProfileSchema
    .pick({
      repeatedMockTargets: true,
      sharedMockFactories: true,
      inlineSafeMockTargets: true,
    })
    .extend({
      schemaVersion: cacheVersion,
      mockStore: taroStateSchema.shape.mockStore.optional(),
    }),
  mockRecommendations: packageProfileSchema
    .pick({ mockRecommendations: true })
    .extend({ schemaVersion: cacheVersion }),
  instabilityWarnings: packageProfileSchema
    .pick({ instabilityWarnings: true })
    .extend({ schemaVersion: cacheVersion }),
};

export const gradeDetailsSchema = z.object({
  schemaVersion: z.literal(STORE_FILE_VERSIONS.details),
  snapshotId,
  quality: taroStateSchema.shape.generatedTests.element.shape.quality,
});
