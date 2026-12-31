import { lazy, Suspense } from "react";
import { AppProvider, useApp } from "./state/AppContext";
import { LoginPage } from "./pages/LoginPage";
import { Toast } from "./components/Toast";

const AuthenticatedShell = lazy(() =>
  import("./components/AuthenticatedShell").then((m) => ({ default: m.AuthenticatedShell })),
);

function ShellLoadingFallback() {
  return (
    <div
      className="min-h-dvh w-full bg-[#F3F4F6] flex items-center justify-center"
      role="status"
      aria-live="polite"
    >
      <span className="text-[13px] font-medium text-[#8E96A3]">加载中…</span>
    </div>
  );
}

function AppShell() {
  const { token, authStatus } = useApp();

  if (!token || authStatus === "unauthenticated") {
    return (
      <>
        <LoginPage />
        <Toast />
      </>
    );
  }

  if (authStatus === "verifying") {
    return (
      <>
        <ShellLoadingFallback />
        <Toast />
      </>
    );
  }

  return (
    <Suspense fallback={<ShellLoadingFallback />}>
      <AuthenticatedShell />
    </Suspense>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}

export default App;
