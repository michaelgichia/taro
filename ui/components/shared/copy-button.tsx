"use client";

import { Button } from "@ui-sdk/react/button";
import { Toast, ToastRegion, ToastTitle, toast } from "@ui-sdk/react/toast";
import { useActorRef, useSelector } from "@xstate/react";

import { copyMachine } from "../../machines/copy";
import { copyEventSchema, dispatch } from "../../schemas/events";

const clipboard = {
  write: async (text: string) => navigator.clipboard.writeText(text),
  notify: (message: string, type: "success" | "error") =>
    toast(message, {
      type,
      duration: 2400,
      priority: type === "error" ? "assertive" : "polite",
    }),
};

export function CopyButton({
  text,
  label,
  primary = false,
}: {
  text: string;
  label: string;
  primary?: boolean;
}) {
  const actor = useActorRef(copyMachine, { input: clipboard });
  const copying = useSelector(actor, (state) => state.matches("copying"));
  return (
    <Button
      type="button"
      className={`button no-print${primary ? " button-primary" : ""}`}
      disabled={copying}
      onClick={() => dispatch(actor, copyEventSchema, { type: "COPY", text })}
    >
      {label}
    </Button>
  );
}

export function CopyNotices() {
  return (
    <ToastRegion
      className="no-print fixed inset-x-4 bottom-5 z-50 mx-auto w-fit"
      shortcut={null}
    >
      {() => (
        <Toast className="rounded-md bg-ink px-4 py-3 text-sm text-white shadow-lg">
          <ToastTitle />
        </Toast>
      )}
    </ToastRegion>
  );
}
