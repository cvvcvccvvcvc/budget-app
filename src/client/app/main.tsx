import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./style.css";

createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const notify = () => {
      window.dispatchEvent(new Event("budget-offline-error"));
    };
    void navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "redundant" && !registration.active) notify();
        });
      })
      .catch(notify);
  });
}
