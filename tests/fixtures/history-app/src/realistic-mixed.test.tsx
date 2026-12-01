// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";

function DraftForm({
  publish,
}: {
  publish: (draft: { title: string }) => void;
}) {
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<"idle" | "invalid" | "published">(
    "idle"
  );

  return (
    <form
      aria-label="Draft editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) {
          setStatus("invalid");
          return;
        }
        publish({ title: title.trim() });
        setStatus("published");
      }}
    >
      <label>
        Draft title
        <input
          className={
            status === "invalid" ? "border-red-500" : "border-slate-300"
          }
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setStatus("idle");
          }}
        />
      </label>
      <button type="submit">Publish draft</button>
      {status === "invalid" && <p role="alert">Please enter a title</p>}
      {status === "published" && (
        <p role="status" className="text-green-700">
          Draft published
        </p>
      )}
    </form>
  );
}

function setup() {
  const publish = vi.fn();
  render(<DraftForm publish={publish} />);
  return {
    publish,
    field: screen.getByRole("textbox", { name: "Draft title" }),
    button: screen.getByRole("button", { name: "Publish draft" }),
  };
}

describe("DraftForm", () => {
  it("reflects the title as it is entered", () => {
    const { field } = setup();
    fireEvent.change(field, { target: { value: "Field notes" } });
    expect(field).toHaveValue("Field notes");
  });

  it("trims the title passed to the publisher", () => {
    const { field, button, publish } = setup();
    fireEvent.change(field, { target: { value: "  Field notes  " } });
    fireEvent.click(button);
    expect(publish).toHaveBeenCalledWith({ title: "Field notes" });
  });

  it("reports a successful publication", () => {
    const { field, button } = setup();
    fireEvent.change(field, { target: { value: "Field notes" } });
    fireEvent.click(button);
    expect(screen.getByRole("status")).toHaveTextContent("Draft published");
  });

  it("explains the error on an empty submission", () => {
    const { button } = setup();
    fireEvent.click(button);
    expect(screen.getByRole("alert")).toHaveTextContent("Please enter a title");
  });

  it("highlights the invalid field", () => {
    const { field, button } = setup();
    fireEvent.click(button);
    expect(field).toHaveClass("border-red-500");
  });

  it("styles the publication confirmation", () => {
    const { field, button } = setup();
    fireEvent.change(field, { target: { value: "Field notes" } });
    fireEvent.click(button);
    expect(screen.getByRole("status")).toHaveClass("text-green-700");
  });

  it("keeps the draft field in the named editor", () => {
    const { field } = setup();
    expect(field.closest("form")).toHaveAttribute("aria-label", "Draft editor");
  });

  it("clears the validation message after editing", () => {
    const { field, button } = setup();
    fireEvent.click(button);
    expect(screen.getByText("Please enter a title")).toBeVisible();
    fireEvent.change(field, { target: { value: "Field notes" } });
    expect(screen.queryByText("Please enter a title")).not.toBeInTheDocument();
  });

  it("does not publish a draft with an empty title", () => {
    const { button, publish } = setup();
    fireEvent.click(button);
    expect(publish).not.toHaveBeenCalled();
  });
});
