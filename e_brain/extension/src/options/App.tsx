import { useEffect, useState } from "react";

import { normalizeBaseUrl } from "../api";

const OPTIONS = ["http://127.0.0.1:8081", "http://localhost:8081"];
const DEFAULT_BASE_URL = OPTIONS[0];

export function App() {
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);

  useEffect(() => {
    void (async () => {
      const stored = await chrome.storage.local.get("baseUrl");
      const normalized =
        typeof stored.baseUrl === "string"
          ? normalizeBaseUrl(stored.baseUrl)
          : null;
      setBaseUrl(normalized ?? DEFAULT_BASE_URL);
    })();
  }, []);

  async function choose(value: string) {
    setBaseUrl(value);
    await chrome.storage.local.set({ baseUrl: value });
  }

  return (
    <main
      style={{
        padding: 24,
        fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
        maxWidth: 360,
      }}
    >
      <h1 style={{ fontSize: 18 }}>e_brain clip settings</h1>
      <fieldset style={{ border: "1px solid #3d3d3a", borderRadius: 8 }}>
        <legend>Server address</legend>
        {OPTIONS.map((option) => (
          <label
            key={option}
            style={{ display: "block", padding: "4px 0", cursor: "pointer" }}
          >
            <input
              type="radio"
              name="baseUrl"
              checked={baseUrl === option}
              onChange={() => void choose(option)}
            />{" "}
            {option}
          </label>
        ))}
      </fieldset>
    </main>
  );
}
