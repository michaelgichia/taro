// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";

const requiredMessage = "Please enter a name";

function NameEditor({ onSave }: { onSave: (draft: { name: string }) => void }) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) {
          setMessage(requiredMessage);
          return;
        }
        onSave({ name });
        setMessage("Name saved");
      }}
    >
      <label>
        Name
        <input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setMessage("");
          }}
        />
      </label>
      <button type="submit">Save name</button>
      <p role="status">{message}</p>
    </form>
  );
}

function setup() {
  const onSave = vi.fn();
  render(<NameEditor onSave={onSave} />);
  return { onSave, user: userEvent.setup() };
}

describe("NameEditor", () => {
  it("saves the name entered by the user", async () => {
    const { onSave, user } = setup();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Mira");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(onSave).toHaveBeenCalledWith({ name: "Mira" });
  });

  it("shows the save confirmation", async () => {
    const { user } = setup();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Mira");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(screen.getByRole("status")).toHaveTextContent("Name saved");
  });

  it("clears the validation message when editing restarts", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Mira");
    expect(screen.queryByText("Please enter a name")).not.toBeInTheDocument();
  });
});
