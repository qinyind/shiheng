import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import "./styles/index.css";

// PWA foreground update check & seamless hot reload when a new Service Worker takes control
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });
  const checkSwUpdate = () => {
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.update().catch(() => undefined))
      .catch(() => undefined);
  };
  checkSwUpdate();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkSwUpdate();
  });
  window.addEventListener("pageshow", checkSwUpdate);
  window.addEventListener("focus", checkSwUpdate);
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
