import { useEffect, useState } from "react";
import { AppProvider, useApp } from "./state/AppContext";
import { LoginPage } from "./pages/LoginPage";
import { TodayPage } from "./pages/TodayPage";
import { AssistantPage } from "./pages/AssistantPage";
import { RecoveryPage } from "./pages/RecoveryPage";
import { TrendPage } from "./pages/TrendPage";
import { ProfilePage } from "./pages/ProfilePage";
import { PlanPage } from "./pages/PlanPage";
import { QuickLogSheet } from "./components/QuickLogSheet";
import { FoodSearchSheet } from "./components/FoodSearchSheet";
import { TemplatesSheet } from "./components/TemplatesSheet";
import { ScannedFoodsSheet } from "./components/ScannedFoodsSheet";
import { SavedPlacesSheet } from "./components/SavedPlacesSheet";
import { WeightLogSheet } from "./components/WeightLogSheet";
import { OnboardingSheet } from "./components/OnboardingSheet";
import { Toast } from "./components/Toast";

function AuthenticatedShell() {
  const { route, photoInputRef, handlePhotoInputChange } = useApp();
  const [assistantVisited, setAssistantVisited] = useState(route === "assistant");

  useEffect(() => {
    if (route === "assistant") setAssistantVisited(true);
  }, [route]);

  return (
    <div className="min-h-dvh w-full bg-[#F3F4F6]">
      {/* Shared hidden native camera/gallery file input (mounted across all routes for synchronous click activation) */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        data-testid="shared-photo-file-input"
        className="hidden"
        onChange={handlePhotoInputChange}
      />

      {route === "today" && <TodayPage />}
      {assistantVisited && (
        <div
          hidden={route !== "assistant"}
          style={route === "assistant" ? undefined : { display: "none" }}
          aria-hidden={route !== "assistant"}
        >
          <AssistantPage isActive={route === "assistant"} />
        </div>
      )}
      {route === "trend" && <TrendPage />}
      {route === "recovery" && <RecoveryPage />}
      {route === "profile" && <ProfilePage />}
      {route === "plan" && <PlanPage />}

      {/* Global Native Bottom Drawers */}
      <QuickLogSheet />
      <FoodSearchSheet />
      <TemplatesSheet />
      <ScannedFoodsSheet />
      <SavedPlacesSheet />
      <WeightLogSheet />
      <OnboardingSheet />
      <Toast />
    </div>
  );
}

function AppShell() {
  const { token } = useApp();

  if (!token) {
    return (
      <>
        <LoginPage />
        <Toast />
      </>
    );
  }

  return <AuthenticatedShell />;
}

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}

export default App;
