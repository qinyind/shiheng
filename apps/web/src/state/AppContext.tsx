import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createApiClient, getStoredAuth, persistAuth, type ApiMode, type MealMeterApi } from "../api/client";
import type { AuthUser, DecideMode } from "../api/types";
import { demoStore } from "../api/mockServer";
import { getTodayIsoDate } from "../lib/format";

export type AppRoute = "today" | "assistant" | "trend" | "recovery" | "profile" | "plan";

export interface AssistantLaunchIntent {
  tab: "log" | "decide";
  decideMode?: DecideMode;
  focusInput?: boolean;
  dictationHint?: boolean;
  autoPickPhotoMode?: "dish" | "label_ocr";
  nonce: number;
}

interface ToastMessage {
  id: number;
  text: string;
  tone?: "default" | "success" | "amber";
}

interface AppContextValue {
  route: AppRoute;
  navigate: (next: AppRoute) => void;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  token: string | null;
  mode: ApiMode;
  user: AuthUser | null;
  api: MealMeterApi;
  signInLive: (username: string, password: string) => Promise<void>;
  enterDemoMode: () => void;
  signOut: () => Promise<void>;
  quickLogOpen: boolean;
  setQuickLogOpen: (open: boolean) => void;
  foodSearchOpen: boolean;
  setFoodSearchOpen: (open: boolean) => void;
  templatesOpen: boolean;
  setTemplatesOpen: (open: boolean) => void;
  scannedFoodsOpen: boolean;
  setScannedFoodsOpen: (open: boolean) => void;
  savedPlacesOpen: boolean;
  setSavedPlacesOpen: (open: boolean) => void;
  weightSheetOpen: boolean;
  setWeightSheetOpen: (open: boolean) => void;
  assistantIntent: AssistantLaunchIntent;
  openAssistant: (intent: Omit<AssistantLaunchIntent, "nonce">) => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: ToastMessage["tone"]) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function resolveInitialRoute(): AppRoute {
  if (typeof window === "undefined") return "today";
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (
    hash === "assistant" ||
    hash === "trend" ||
    hash === "recovery" ||
    hash === "profile" ||
    hash === "plan"
  ) {
    return hash;
  }
  return "today";
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const initialAuth = useMemo(() => getStoredAuth(), []);

  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [mode, setMode] = useState<ApiMode>(initialAuth.mode);
  const [user, setUser] = useState<AuthUser | null>(
    initialAuth.mode === "demo" && initialAuth.token ? demoStore.me().user : null
  );
  const [route, setRoute] = useState<AppRoute>(resolveInitialRoute);
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIsoDate);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [foodSearchOpen, setFoodSearchOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [scannedFoodsOpen, setScannedFoodsOpen] = useState(false);
  const [savedPlacesOpen, setSavedPlacesOpen] = useState(false);
  const [weightSheetOpen, setWeightSheetOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [assistantIntent, setAssistantIntent] = useState<AssistantLaunchIntent>({
    tab: "log",
    nonce: 0,
  });

  const sessionRef = useRef({ token, mode });
  sessionRef.current = { token, mode };

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const api = useMemo(
    () => createApiClient(() => sessionRef.current),
    []
  );

  const showToast = useCallback((text: string, tone: ToastMessage["tone"] = "default") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2800);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    setRoute(next);
    if (typeof window !== "undefined") {
      window.location.hash = next === "today" ? "" : `#/${next}`;
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, []);

  const openAssistant = useCallback(
    (intent: Omit<AssistantLaunchIntent, "nonce">) => {
      setAssistantIntent({ ...intent, nonce: Date.now() });
      navigate("assistant");
    },
    [navigate]
  );

  const signInLive = useCallback(
    async (username: string, password: string) => {
      sessionRef.current = { token: null, mode: "live" };
      const res = await api.login({
        username,
        password,
        deviceName: typeof navigator !== "undefined" ? navigator.platform || "Web PWA" : "Web PWA",
      });
      setToken(res.token);
      setMode("live");
      setUser(res.user);
      sessionRef.current = { token: res.token, mode: "live" };
      persistAuth(res.token, "live");
      queryClient.clear();
      navigate("today");
    },
    [api, navigate, queryClient]
  );

  const enterDemoMode = useCallback(() => {
    const res = demoStore.login("chenmo");
    setToken(res.token);
    setMode("demo");
    setUser(res.user);
    sessionRef.current = { token: res.token, mode: "demo" };
    persistAuth(res.token, "demo");
    queryClient.clear();
    navigate("today");
  }, [navigate, queryClient]);

  const signOut = useCallback(async () => {
    await api.logout();
    setToken(null);
    setUser(null);
    setMode("live");
    sessionRef.current = { token: null, mode: "live" };
    persistAuth(null, "live");
    queryClient.clear();
    setRoute("today");
  }, [api, queryClient]);

  const value = useMemo<AppContextValue>(
    () => ({
      route,
      navigate,
      selectedDate,
      setSelectedDate,
      token,
      mode,
      user,
      api,
      signInLive,
      enterDemoMode,
      signOut,
      quickLogOpen,
      setQuickLogOpen,
      foodSearchOpen,
      setFoodSearchOpen,
      templatesOpen,
      setTemplatesOpen,
      scannedFoodsOpen,
      setScannedFoodsOpen,
      savedPlacesOpen,
      setSavedPlacesOpen,
      weightSheetOpen,
      setWeightSheetOpen,
      assistantIntent,
      openAssistant,
      toast,
      showToast,
    }),
    [
      route,
      navigate,
      selectedDate,
      token,
      mode,
      user,
      api,
      signInLive,
      enterDemoMode,
      signOut,
      quickLogOpen,
      foodSearchOpen,
      templatesOpen,
      scannedFoodsOpen,
      savedPlacesOpen,
      weightSheetOpen,
      assistantIntent,
      openAssistant,
      toast,
      showToast,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
