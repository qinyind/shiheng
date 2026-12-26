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
import { Toast } from "./components/Toast";

function AppShell() {
  const { token, route } = useApp();

  if (!token) {
    return (
      <>
        <LoginPage />
        <Toast />
      </>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-[#F3F4F6]">
      {route === "today" && <TodayPage />}
      {route === "assistant" && <AssistantPage />}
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
      <Toast />
    </div>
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
