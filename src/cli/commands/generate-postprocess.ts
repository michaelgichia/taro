import pc from "picocolors";

import { logToStderr as log } from "#cli/commands/log.ts";
import type { MockAnalysis } from "#core/mock-intelligence.ts";
import { analyzeMocks } from "#core/mock-intelligence.ts";
import { appendGeneratedTestRecord } from "#core/state.ts";
import { verifySyntax } from "#core/verifier.ts";
import type { ScoreResult } from "#types/score.ts";
import type { ResolvedTaroPackageProfile } from "#types/state.ts";
import type { TestFileSource } from "#types/store.ts";

export async function maybeAnalyzeMocks(
  projectRoot: string,
  packageProfile: ResolvedTaroPackageProfile | null
): Promise<MockAnalysis | null> {
  try {
    return await analyzeMocks(projectRoot, { packageProfile });
  } catch {
    return null;
  }
}

export async function finalizeGeneratedOutput(params: {
  code: string;
  outputPath: string;
  projectRoot: string;
  /** @deprecated Pass source instead. */
  recordingFile?: string | null;
  source?: TestFileSource;
  scoreResult: ScoreResult;
  packageProfile: ResolvedTaroPackageProfile | null;
}): Promise<void> {
  const {
    code,
    outputPath,
    projectRoot,
    recordingFile,
    source,
    scoreResult,
    packageProfile,
  } = params;

  const verification = verifySyntax(code, outputPath);
  if (!verification.valid) {
    console.error(pc.red("[taro] Error: Post-write verification failed"));
    console.error(pc.red(`  ${verification.error}`));
    console.error(pc.red("  This is a Taro bug. Please report it."));
    process.exit(2);
  }

  log(pc.green("[taro] ✓ post-write verified"));

  try {
    await appendGeneratedTestRecord(projectRoot, {
      packagePath: packageProfile?.packagePath ?? ".",
      recordingFile,
      source,
      testFile: outputPath,
      scoreResult,
    });
    log(
      pc.dim("[taro]") +
        ` Updated .taro/state.json for package ${packageProfile?.packagePath ?? "."}.`
    );
  } catch {
    // State updates are best-effort; generation should still succeed.
  }
}
