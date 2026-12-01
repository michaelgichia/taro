// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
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
  it("shows a save confirmation", async () => {
    const { user } = setup();
    await user.type(
      screen.getByRole("textbox", { name: "Profile name" }),
      "Ada"
    );
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByRole("status")).toBeVisible();
  });

  it("shows the name returned after saving", async () => {
    saveProfile.mockImplementation(async () => ({ name: "Ada Lovelace" }));
    const { user } = setup();
    await user.type(screen.getByLabelText("Profile name"), "Ada");
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    expect(
      await screen.findByText("Profile saved for Ada Lovelace")
    ).toBeInTheDocument();
  });
});
