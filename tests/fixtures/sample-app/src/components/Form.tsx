import React, { useState } from "react";

type FormProps = {
  onSubmit: (values: { name: string }) => void;
};

export function Form({ onSubmit }: FormProps) {
  const [name, setName] = useState("");

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ name });
      }}
    >
      <label htmlFor="name">Name</label>
      <input
        id="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">Save</button>
    </form>
  );
}
