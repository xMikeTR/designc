import React from 'react';

export function SettingsView() {
  return (
    <section>
      <label>
        <input type="checkbox" aria-label="Email me" />
      </label>
      <button type="submit">Save settings</button>
    </section>
  );
}
