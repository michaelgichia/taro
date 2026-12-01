// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileForm } from "./ProfileForm";
import type { Profile } from "./save-profile";

const { saveProfile } = vi.hoisted(() => ({
  saveProfile: vi.fn<(profile: Profile) => Promise<Profile>>(),
}));

vi.mock("./save-profile", () => ({ saveProfile }));

beforeEach(() => {
  saveProfile.mockReset();
  saveProfile.mockImplementation(async (profile) => profile);
});

function setup() {
  const user = userEvent.setup();
  const renderResult = render(<ProfileForm />);
  return { user, ...renderResult };
}

describe("ProfileForm", () => {
  it("saves the name entered by the user", async () => {
    const { user } = setup();
    await user.type(
      screen.getByRole("textbox", { name: "Profile name" }),
      "Ada"
    );
    const save = screen.getByRole("button", { name: "Save profile" });
    const form = save.closest("form")!;
    await user.click(
      within(form).getByRole("button", { name: "Save profile" })
    );

    await waitFor(() => {
      expect(saveProfile).toHaveBeenCalledTimes(1);
      expect(saveProfile).toHaveBeenCalledWith({ name: "Ada" });
    });
  });

  it("shows the name returned after saving", async () => {
    saveProfile.mockImplementation(async () => ({ name: "Ada Lovelace" }));
    const { user } = setup();
    await user.type(
      screen.getByRole("textbox", { name: "Profile name" }),
      "Ada"
    );
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Profile saved for Ada Lovelace"
    );
  });
});
