// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  const renderResult = render(<ProfileForm />);
  return renderResult;
}

describe("ProfileForm", () => {
  it("saves the name entered by the user", async () => {
    setup();
    fireEvent.change(screen.getByRole("textbox", { name: "Profile name" }), {
      target: { value: "Ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => {
      expect(saveProfile).toHaveBeenCalledTimes(1);
      expect(saveProfile).toHaveBeenCalledWith({ name: "Ada" });
    });
  });

  it("shows the name returned after saving", async () => {
    saveProfile.mockImplementation(async () => ({ name: "Ada Lovelace" }));
    setup();
    fireEvent.change(screen.getByLabelText("Profile name"), {
      target: { value: "Ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    expect(
      await screen.findByText("Profile saved for Ada Lovelace")
    ).toHaveTextContent("Profile saved for Ada Lovelace");
  });
});
