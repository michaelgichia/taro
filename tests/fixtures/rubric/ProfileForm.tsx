import React, { useState } from "react";

import { saveProfile } from "./save-profile";

export function ProfileForm() {
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState("");

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const profile = await saveProfile({ name });
        setSavedName(profile.name);
      }}
    >
      <label htmlFor="profile-name">Profile name</label>
      <input
        id="profile-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">Save profile</button>
      {savedName && (
        <p role="status" className="text-green-700">
          Profile saved for {savedName}
        </p>
      )}
    </form>
  );
}
