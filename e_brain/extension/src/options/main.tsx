import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (!root) {
  throw new Error("missing #root");
}

createRoot(root).render(
  <main style={{ fontFamily: "system-ui", padding: 16 }}>
    <h1>e_brain clip settings</h1>
    <p>Options UI placeholder.</p>
  </main>,
);
