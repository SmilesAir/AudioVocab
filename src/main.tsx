import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { log, VERSION } from "./log";
import { announceCopy } from "./openCopies";
import "./styles.css";

log(`app opened, version ${VERSION}`);
window.addEventListener("error", (e) => log(`page error: ${e.message}`));
window.addEventListener("unhandledrejection", (e) => log(`unhandled: ${String(e.reason)}`));

announceCopy();
registerSW({ immediate: true });
// Ask Chrome not to clear the vocabulary when the phone runs low on space.
void navigator.storage?.persist?.();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
