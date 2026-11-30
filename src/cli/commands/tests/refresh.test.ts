import { describe, expect, it, vi } from "vitest";

const { cwdMock, refreshTaroStateMock, formatStateSummaryMock, logMock } =
  vi.hoisted(() => ({
    cwdMock: vi.fn(() => "/repo"),
    refreshTaroStateMock: vi.fn(),
    formatStateSummaryMock: vi.fn(),
    logMock: vi.fn(),
  }));

vi.mock("node:process", () => ({ cwd: cwdMock }));

vi.mock("#core/state.ts", () => ({
  refreshTaroState: refreshTaroStateMock,
  formatStateSummary: formatStateSummaryMock,
}));

import { createRefreshCommand } from "#cli/commands/refresh.ts";

describe("createRefreshCommand", () => {
  it("refreshes state for the current working directory and prints the summary", async () => {
    refreshTaroStateMock.mockResolvedValue({ summary: { packageCount: 1 } });
    formatStateSummaryMock.mockReturnValue(["refresh line"]);

    const logSpy = vi.spyOn(console, "log").mockImplementation(logMock);

    try {
      const command = createRefreshCommand();
      await command.parseAsync([], { from: "user" });

      expect(command.name()).toBe("__refresh");
      expect(cwdMock).toHaveBeenCalled();
      expect(refreshTaroStateMock).toHaveBeenCalledWith("/repo");
      expect(formatStateSummaryMock).toHaveBeenCalledWith(
        { packageCount: 1 },
        "refresh"
      );
      expect(logMock).toHaveBeenCalledWith("refresh line");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("prints one error line if refreshing the scan cache fails", async () => {
    refreshTaroStateMock.mockRejectedValueOnce(
      new Error("Unable to refresh the scan cache.")
    );
    const exitCode = process.exitCode;
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      await createRefreshCommand().parseAsync([], { from: "user" });
      expect(stderr.mock.calls).toEqual([
        ["Error: Unable to refresh the scan cache.\n"],
      ]);
      expect(consoleError).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    } finally {
      consoleError.mockRestore();
      stderr.mockRestore();
      process.exitCode = exitCode;
    }
  });
});
