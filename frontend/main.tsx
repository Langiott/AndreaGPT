import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import App from "./pages/Chat_page";
import "./styles/styles.css";

function AndreaGPT() {
  useEffect(() => {
    document.dispatchEvent(new Event("andreagpt:ready"));
  }, []);

  useEffect(() => {
    const selector = [
      "input:not([type])",
      'input[type="text"]',
      'input[type="search"]',
      'input[type="email"]',
      'input[type="url"]',
      'input[type="tel"]',
      'input[type="number"]',
      "textarea",
    ].join(",");

    const disableSensitiveSuggestions = (root: ParentNode) => {
      const fields = root instanceof HTMLInputElement || root instanceof HTMLTextAreaElement
        ? [root]
        : Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(selector));
      for (const field of fields) {
        if (!field.matches(selector)) continue;
        field.autocomplete = "off";
        field.dataset.formType = "other";
        field.dataset.lpignore = "true";
        field.setAttribute("data-1p-ignore", "true");
        field.setAttribute("data-bwignore", "true");
      }
    };

    disableSensitiveSuggestions(document);
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement) disableSensitiveSuggestions(node);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return <App />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AndreaGPT />
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/app-worker.js", { updateViaCache: "none" }).catch(error => {
    console.warn("Schermata di connessione non disponibile:", error);
  });
}
