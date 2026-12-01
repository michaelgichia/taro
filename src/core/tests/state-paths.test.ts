import { describe, expect, it } from "vitest";

import {
  normalizeGeneratedTestHistoryPath,
  normalizeRepoRelativePath,
  toRepoPath,
} from "#core/state-paths.ts";

describe("state-paths", () => {
  it.each([
    ["/tmp/taro-project/src/Test.tsx", "src/Test.tsx"],
    ["/tmp/another-project/src/Test.tsx", null],
    ["C:\\Users\\someone\\src\\Test.tsx", null],
    ["src\\Test.tsx", "src/Test.tsx"],
    ["./src/Test.tsx", "src/Test.tsx"],
    ["../another-project/src/Test.tsx", null],
    ["src/../../outside.tsx", null],
    ["", null],
    [null, null],
    [undefined, null],
  ])("normalizes a package path %s", (input, expected) => {
    expect(toRepoPath("/tmp/taro-project", input)).toBe(expected);
  });

  it("rejects an outside test file", () => {
    expect(() =>
      normalizeGeneratedTestHistoryPath(
        "/tmp/taro-project",
        "../other.test.tsx"
      )
    ).toThrow("Test file is outside the project root: ../other.test.tsx");
  });

  it("normalizes repo-relative files against the project root", () => {
    const projectRoot = "/tmp/taro-project";

    expect(
      normalizeRepoRelativePath(projectRoot, "src/tests/example.test.tsx")
    ).toBe("src/tests/example.test.tsx");
  });

  it("normalizes generated test history paths consistently for absolute and relative inputs", () => {
    const projectRoot = "/tmp/taro-project";
    const relativePath = "src/tests/example.test.tsx";
    const absolutePath = "/tmp/taro-project/src/tests/example.test.tsx";

    expect(normalizeGeneratedTestHistoryPath(projectRoot, relativePath)).toBe(
      "src/tests/example.test.tsx"
    );
    expect(normalizeGeneratedTestHistoryPath(projectRoot, absolutePath)).toBe(
      "src/tests/example.test.tsx"
    );
  });
});
