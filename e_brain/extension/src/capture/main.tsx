import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (!root) {
  throw new Error("missing #root");
}

createRoot(root).render(
  <main style={{ fontFamily: "system-ui", padding: 16 }}>
    <h1>Save to e_brain</h1>
    <p>Capture UI placeholder.</p>
  </main>,
);
