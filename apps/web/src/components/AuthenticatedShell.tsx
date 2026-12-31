import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useApp } from "../state/AppContext";
import { TodayPage } from "../pages/TodayPage";
import { Toast } from "./Toast";

const AssistantPage = lazy(() =>
  import("../pages/AssistantPage").then((m) => ({ default: m.AssistantPage })),
);
const RecoveryPage = lazy(() =>
  import("../pages/RecoveryPage").then((m) => ({ default: m.RecoveryPage })),
);
const TrendPage = lazy(() => import("../pages/TrendPage").then((m) => ({ default: m.TrendPage })));
const ProfilePage = lazy(() =>
  import("../pages/ProfilePage").then((m) => ({ default: m.ProfilePage })),
);
const PlanPage = lazy(() => import("../pages/PlanPage").then((m) => ({ default: m.PlanPage })));

const QuickLogSheet = lazy(() =>
  import("./QuickLogSheet").then((m) => ({ default: m.QuickLogSheet })),
);
const FoodSearchSheet = lazy(() =>
  import("./FoodSearchSheet").then((m) => ({ default: m.FoodSearchSheet })),
);
const TemplatesSheet = lazy(() =>
  import("./TemplatesSheet").then((m) => ({ default: m.TemplatesSheet })),
);
const ScannedFoodsSheet = lazy(() =>
  import("./ScannedFoodsSheet").then((m) => ({ default: m.ScannedFoodsSheet })),
);
const SavedPlacesSheet = lazy(() =>
  import("./SavedPlacesSheet").then((m) => ({ default: m.SavedPlacesSheet })),
);
const WeightLogSheet = lazy(() =>
  import("./WeightLogSheet").then((m) => ({ default: m.WeightLogSheet })),
);
const OnboardingSheet = lazy(() =>
  import("./OnboardingSheet").then((m) => ({ default: m.OnboardingSheet })),
);

function RouteLoadingFallback() {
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

export function AuthenticatedShell() {
  const {
    route,
    api,
    mode,
    photoInputRef,
    handlePhotoInputChange,
    quickLogOpen,
    foodSearchOpen,
    templatesOpen,
    scannedFoodsOpen,
    savedPlacesOpen,
    weightSheetOpen,
  } = useApp();
  const [assistantVisited, setAssistantVisited] = useState(route === "assistant");

  useEffect(() => {
    if (route === "assistant") setAssistantVisited(true);
  }, [route]);

  const { data: profileData } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile(),
    enabled: mode === "live",
  });

  const needsOnboarding = mode === "live" && profileData?.profile?.onboardingCompleted === false;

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
          <Suspense fallback={<RouteLoadingFallback />}>
            <AssistantPage isActive={route === "assistant"} />
          </Suspense>
        </div>
      )}
      <Suspense fallback={<RouteLoadingFallback />}>
        {route === "trend" && <TrendPage />}
        {route === "recovery" && <RecoveryPage />}
        {route === "profile" && <ProfilePage />}
        {route === "plan" && <PlanPage />}
      </Suspense>

      {/* Global Native Bottom Drawers (mounted on demand) */}
      <Suspense fallback={null}>
        {quickLogOpen && <QuickLogSheet />}
        {foodSearchOpen && <FoodSearchSheet />}
        {templatesOpen && <TemplatesSheet />}
        {scannedFoodsOpen && <ScannedFoodsSheet />}
        {savedPlacesOpen && <SavedPlacesSheet />}
        {weightSheetOpen && <WeightLogSheet />}
        {needsOnboarding && <OnboardingSheet />}
      </Suspense>
      <Toast />
    </div>
  );
}
