import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./style.css";

createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const serviceWorker = navigator.serviceWorker;
  const script = new URL(import.meta.url).pathname;
  function checkShell() {
    serviceWorker.controller?.postMessage({ type: "budget-check-shell", script });
  }
  serviceWorker.addEventListener("controllerchange", checkShell);
  serviceWorker.addEventListener("message", (event) => {
    if (event.source === serviceWorker.controller && event.data === "budget-update-ready") {
      window.dispatchEvent(new Event("budget-update-ready"));
    }
  });

  window.addEventListener("load", () => {
    const notify = () => {
      window.dispatchEvent(new Event("budget-offline-error"));
    };
    void serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        checkShell();
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "redundant" && !registration.active) notify();
        });
        let lastCheck = Date.now();
        function checkUpdate() {
          if (document.hidden || Date.now() - lastCheck < 15_000) return;
          lastCheck = Date.now();
          void registration.update().catch(() => {});
        }
        document.addEventListener("visibilitychange", checkUpdate);
        window.addEventListener("focus", checkUpdate);
      })
      .catch(() => {
        if (!serviceWorker.controller) notify();
      });
  });
}
