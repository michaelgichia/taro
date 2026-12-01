import { describe, expect, it, vi } from "vitest";
import { createActor, waitFor } from "xstate";

import type { Screen } from "../schemas/events";
import { appMachine } from "./app";
import { report } from "./fixture";

function start(response: Response, initial = "#screen-files") {
  let current = initial;
  let onChange = () => {};
  const unsubscribe = vi.fn();
  const write = vi.fn((screen: Screen) => {
    current = "#screen-" + screen;
  });
  const fetchData = vi.fn(async () => response);
  const actor = createActor(appMachine, {
    input: {
      fetchData,
      navigation: {
        read: () => current,
        write,
        subscribe: (listen) => {
          onChange = listen;
          return unsubscribe;
        },
      },
    },
  });
  expect(actor.getSnapshot().matches("loading")).toBe(true);
  actor.start();
  return {
    actor,
    write,
    fetchData,
    unsubscribe,
    changeHash(hash: string) {
      current = hash;
      onChange();
    },
  };
}

describe("app", () => {
  it("loads once, restores the hash, coordinates screens, and cleans up its listener", async () => {
    const { actor, fetchData, write, changeHash, unsubscribe } = start(
      Response.json(report)
    );
    const ready = await waitFor(actor, (state) => state.matches("ready"));
    expect(fetchData).toHaveBeenCalledWith("./data.json", expect.anything());
    expect(ready.context.screen).toBe("files");
    expect(write).not.toHaveBeenCalled();
    ready.context.ready!.ruleSheet.send({
      type: "OPEN",
      code: "fire-event-usage",
    });
    changeHash("#screen-rules");
    expect(ready.context.ready!.ruleSheet.getSnapshot().matches("closed")).toBe(
      true
    );
    expect(actor.getSnapshot().context.screen).toBe("rules");
    changeHash("#unknown");
    expect(actor.getSnapshot().context.screen).toBe("overview");
    expect(write).not.toHaveBeenCalled();
    actor.send({ type: "NAVIGATE", screen: "trend" });
    expect(write).toHaveBeenLastCalledWith("trend");
    expect(actor.getSnapshot().context.screen).toBe("trend");
    ready.context.ready!.patterns.send({ type: "ORDER", order: "files" });
    actor.send({ type: "OPEN_PATTERNS" });
    expect(actor.getSnapshot().context.screen).toBe("patterns");
    expect(
      ready.context.ready!.patterns.getSnapshot().matches("byPoints")
    ).toBe(true);
    actor.send({ type: "SHOW_FILES", code: "unknown" });
    expect(actor.getSnapshot().context.screen).toBe("patterns");
    actor.send({ type: "SHOW_FILES", code: "fire-event-usage" });
    expect(actor.getSnapshot().context.screen).toBe("files");
    expect(ready.context.ready!.files.getSnapshot().context.rows).toEqual([
      report.files[0],
    ]);
    actor.send({ type: "SHOW_GRADE", grade: "A" });
    expect(ready.context.ready!.files.getSnapshot().context.rows).toEqual([
      report.files[1],
    ]);
    expect(actor.getSnapshot().context.focusPanel).toBe(true);
    const focus = vi.fn();
    // The action uses only focus() and does not require a browser.
    actor.send({
      type: "FOCUS_PANEL",
      element: { focus } as unknown as HTMLElement,
    });
    expect(focus).toHaveBeenCalledOnce();
    expect(actor.getSnapshot().context.focusPanel).toBe(false);
    actor.stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it.each([
    [new Response(null, { status: 404 }), "data.json is missing"],
    [new Response(null, { status: 500 }), "HTTP 500"],
    [new Response("{"), "data.json is not valid JSON"],
    [
      Response.json({
        ...report,
        summary: { ...report.summary, gradedCount: undefined },
      }),
      "summary.gradedCount",
    ],
  ])("names the loading failure", async (response, error) => {
    const { actor, write } = start(response);
    const state = await waitFor(actor, (state) => state.matches("failed"));
    expect(state.context.error).toContain(error);
    expect(write).not.toHaveBeenCalled();
    actor.stop();
  });
});
