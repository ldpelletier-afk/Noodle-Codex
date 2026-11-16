import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";

// A spike build (see src/spike) opens straight onto its self-running test page.
if (import.meta.env.VITE_SPIKE === '1') window.location.hash = '#/spike'

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
