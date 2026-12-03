import "./styles.css";
import "./product.css";
import "./shell.css";
import "./tx.css";
import "./watch.css";
import React from "react";
import { createRoot } from "react-dom/client";

import { Root } from "./Root.js";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root element #root not found");
}

createRoot(container).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
