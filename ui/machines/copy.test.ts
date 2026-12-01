import { expect, it, vi } from "vitest";
import { createActor, SimulatedClock, waitFor } from "xstate";

import { copyEventSchema, dispatch } from "../schemas/events";
import { copyMachine } from "./copy";

it.each(["copied", "failed"] as const)(
  "writes once, reports %s, and resets",
  async (result) => {
    const clock = new SimulatedClock();
    const write =
      result === "failed"
        ? vi.fn(() => Promise.reject(new Error("Denied")))
        : vi.fn(() => Promise.resolve());
    const notify = vi.fn();
    const actor = createActor(copyMachine, {
      input: { write, notify },
      clock,
    }).start();
    expect(actor.getSnapshot().matches("idle")).toBe(true);
    dispatch(actor, copyEventSchema, { type: "COPY", text: "" });
    expect(write).not.toHaveBeenCalled();
    actor.send({ type: "COPY", text: "taro rules" });
    expect(actor.getSnapshot().matches("copying")).toBe(true);
    actor.send({ type: "COPY", text: "taro grade" });
    await waitFor(actor, (state) => state.matches(result));
    expect(write).toHaveBeenCalledExactlyOnceWith("taro rules");
    expect(notify).toHaveBeenCalledWith(
      result === "copied"
        ? "Copied to clipboard"
        : "Could not copy to clipboard",
      result === "copied" ? "success" : "error"
    );
    clock.increment(2400);
    expect(actor.getSnapshot().matches("idle")).toBe(true);
    actor.stop();
  }
);
