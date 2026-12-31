import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  createApiClient,
  getStoredAuth,
  persistAuth,
  type ApiMode,
  type MealMeterApi,
} from "../api/client";
import type { AuthUser, DecideMode } from "../api/types";
import { loadDemoStore } from "../api/demoStoreLoader";
import { getTodayIsoDate } from "../lib/format";
import {
  DEFAULT_ANDROID_REMINDER_SLOTS,
  clearRuntimeCaches,
  syncAndroidLocalAlarms,
  unsubscribeWebPush,
} from "../lib/nativeBridge";
import { getWeekStartIsoDate } from "../lib/weekUtils";

export type AppRoute = "today" | "assistant" | "trend" | "recovery" | "profile" | "plan";
export type AuthStatus = "unauthenticated" | "verifying" | "authenticated";

export interface NearbyCoords {
  lat: number;
  lng: number;
}

const NEARBY_COORDS_KEY = "meal_meter_v2_nearby_coords";
const NEARBY_COORDS_TTL_MS = 30 * 60 * 1000;

function readStoredNearbyCoords(): NearbyCoords | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(NEARBY_COORDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { lat?: number; lng?: number; savedAt?: number };
    if (
      typeof parsed.lat !== "number" ||
      typeof parsed.lng !== "number" ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAt > NEARBY_COORDS_TTL_MS) {
      window.sessionStorage.removeItem(NEARBY_COORDS_KEY);
      return null;
    }
    return { lat: parsed.lat, lng: parsed.lng };
  } catch {
    return null;
  }
}

function writeStoredNearbyCoords(coords: NearbyCoords | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!coords) {
      window.sessionStorage.removeItem(NEARBY_COORDS_KEY);
      return;
    }
    window.sessionStorage.setItem(
      NEARBY_COORDS_KEY,
      JSON.stringify({ lat: coords.lat, lng: coords.lng, savedAt: Date.now() }),
    );
  } catch {
    // ignore storage errors
  }
}

export type PhotoPickerMode = "dish" | "label_ocr" | "agent_multi";

export interface PendingPhotoUpload {
  file: File;
  files: File[];
  mode: PhotoPickerMode;
  targetTab: "log" | "decide";
  nonce: number;
}

export interface AssistantLaunchIntent {
  tab: "log" | "decide";
  decideMode?: DecideMode;
  focusInput?: boolean;
  dictationHint?: boolean;
  prefillPrompt?: string;
  deepThink?: boolean;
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
  todayDate: string;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  syncDayRollover: () => void;
  planWeekStart: string;
  setPlanWeekStart: (weekStart: string) => void;
  nearbyCoords: NearbyCoords | null;
  setNearbyCoords: (coords: NearbyCoords | null) => void;
  token: string | null;
  mode: ApiMode;
  authStatus: AuthStatus;
  user: AuthUser | null;
  api: MealMeterApi;
  signInLive: (username: string, password: string) => Promise<void>;
  enterDemoMode: () => Promise<void>;
  signOut: () => Promise<void>;
  signOutAll: () => Promise<void>;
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
  photoInputRef: React.RefObject<HTMLInputElement | null>;
  pendingPhotoUpload: PendingPhotoUpload | null;
  clearPendingPhotoUpload: (nonce?: number) => void;
  triggerPhotoPicker: (mode: PhotoPickerMode, targetTab?: "log" | "decide") => void;
  handlePhotoInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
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
  const [authStatus, setAuthStatus] = useState<AuthStatus>(() => {
    if (!initialAuth.token) return "unauthenticated";
    return initialAuth.mode === "demo" ? "authenticated" : "verifying";
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [route, setRoute] = useState<AppRoute>(resolveInitialRoute);
  const [todayDate, setTodayDate] = useState<string>(getTodayIsoDate);
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIsoDate);
  const [planWeekStart, setPlanWeekStart] = useState<string>(() =>
    getWeekStartIsoDate(getTodayIsoDate()),
  );
  const [nearbyCoords, setNearbyCoordsState] = useState<NearbyCoords | null>(
    readStoredNearbyCoords,
  );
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
  const [pendingPhotoUpload, setPendingPhotoUpload] = useState<PendingPhotoUpload | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPickerRequestRef = useRef<{ mode: PhotoPickerMode; targetTab: "log" | "decide" }>({
    mode: "dish",
    targetTab: "log",
  });
  const photoUploadNonceRef = useRef(0);

  const sessionRef = useRef({ token, mode });
  sessionRef.current = { token, mode };
  const lastTodayRef = useRef(todayDate);
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const planWeekStartRef = useRef(planWeekStart);
  planWeekStartRef.current = planWeekStart;
  const unauthorizedGuardRef = useRef(false);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = useCallback((text: string, tone: ToastMessage["tone"] = "default") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2800);
  }, []);

  const setNearbyCoords = useCallback((coords: NearbyCoords | null) => {
    setNearbyCoordsState(coords);
    writeStoredNearbyCoords(coords);
  }, []);

  const cleanupDeviceArtifacts = useCallback(async (skipPushUnsubscribe = false) => {
    const tasks: Array<Promise<unknown>> = [
      syncAndroidLocalAlarms(false, DEFAULT_ANDROID_REMINDER_SLOTS),
      clearRuntimeCaches(),
    ];
    if (!skipPushUnsubscribe) {
      tasks.unshift(unsubscribeWebPush());
    }
    await Promise.allSettled(tasks);
  }, []);

  const clearLocalSessionState = useCallback(() => {
    setToken(null);
    setUser(null);
    setMode("live");
    setAuthStatus("unauthenticated");
    setNearbyCoords(null);
    setPendingPhotoUpload(null);
    pendingPickerRequestRef.current = { mode: "dish", targetTab: "log" };
    sessionRef.current = { token: null, mode: "live" };
    persistAuth(null, "live");
    queryClient.clear();
    setRoute("today");
    if (typeof window !== "undefined" && window.location.hash !== "") {
      window.location.hash = "";
    }
  }, [queryClient, setNearbyCoords]);

  const handleUnauthorized = useCallback(() => {
    if (
      unauthorizedGuardRef.current ||
      !sessionRef.current.token ||
      sessionRef.current.mode === "demo"
    ) {
      return;
    }
    unauthorizedGuardRef.current = true;
    clearLocalSessionState();
    void cleanupDeviceArtifacts();
    showToast("登录已失效，请重新登录", "amber");
  }, [cleanupDeviceArtifacts, clearLocalSessionState, showToast]);

  const api = useMemo(
    () =>
      createApiClient(() => sessionRef.current, {
        onUnauthorized: handleUnauthorized,
      }),
    [handleUnauthorized],
  );

  // Verify persisted live session against server on startup instead of trusting local token alone
  useEffect(() => {
    if (authStatus !== "verifying") return;
    if (!token || mode !== "live") {
      setAuthStatus(token ? "authenticated" : "unauthenticated");
      return;
    }
    let cancelled = false;
    void api
      .me()
      .then((res) => {
        if (cancelled) return;
        if (res?.user) {
          setUser(res.user);
        }
        setAuthStatus("authenticated");
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        // Keep session usable if server is temporarily unreachable (offline PWA startup)
        setAuthStatus("authenticated");
      });
    return () => {
      cancelled = true;
    };
  }, [api, authStatus, handleUnauthorized, mode, token]);

  // Restore demo user asynchronously when session was persisted in demo mode
  useEffect(() => {
    if (mode !== "demo" || !token || user) return;
    let cancelled = false;
    void loadDemoStore().then((store) => {
      if (!cancelled) {
        setUser(store.me().user);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, token, user]);

  // Midnight rollover when iOS PWA resumes next morning (handles pageshow, visibility, focus, timer & navigation)
  const syncDayRollover = useCallback(() => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const freshToday = getTodayIsoDate();
    const prevToday = lastTodayRef.current;
    if (freshToday !== prevToday) {
      lastTodayRef.current = freshToday;
      setTodayDate(freshToday);
      if (selectedDateRef.current === prevToday) {
        setSelectedDate(freshToday);
      }
      if (planWeekStartRef.current === getWeekStartIsoDate(prevToday)) {
        setPlanWeekStart(getWeekStartIsoDate(freshToday));
      }
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
    }
  }, [queryClient]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    document.addEventListener("visibilitychange", syncDayRollover);
    window.addEventListener("focus", syncDayRollover);
    window.addEventListener("pageshow", syncDayRollover);
    const intervalId = window.setInterval(syncDayRollover, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", syncDayRollover);
      window.removeEventListener("focus", syncDayRollover);
      window.removeEventListener("pageshow", syncDayRollover);
      window.clearInterval(intervalId);
    };
  }, [syncDayRollover]);

  // Sync route on browser back/forward or iOS edge-swipe hashchange
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHashChange = () => {
      setRoute(resolveInitialRoute());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback(
    (next: AppRoute) => {
      syncDayRollover();
      setRoute(next);
      if (typeof window !== "undefined") {
        const targetHash = next === "today" ? "" : `#/${next}`;
        if (window.location.hash !== targetHash) {
          window.location.hash = targetHash;
        }
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      }
    },
    [syncDayRollover],
  );

  const openAssistant = useCallback(
    (intent: Omit<AssistantLaunchIntent, "nonce">) => {
      syncDayRollover();
      setAssistantIntent({ ...intent, nonce: Date.now() });
      navigate("assistant");
    },
    [navigate, syncDayRollover],
  );

  const clearPendingPhotoUpload = useCallback((nonce?: number) => {
    setPendingPhotoUpload((prev) => {
      if (!prev) return null;
      if (typeof nonce === "number" && prev.nonce !== nonce) return prev;
      return null;
    });
  }, []);

  const triggerPhotoPicker = useCallback(
    (nextMode: PhotoPickerMode, targetTab: "log" | "decide" = "log") => {
      pendingPickerRequestRef.current = { mode: nextMode, targetTab };
      const input = photoInputRef.current;
      if (!input) return;
      input.value = "";
      input.click();
    },
    [],
  );

  const handlePhotoInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = Array.from(e.target.files ?? []);
      e.target.value = "";
      if (fileList.length === 0) return;

      const { mode: uploadMode, targetTab } = pendingPickerRequestRef.current;
      setQuickLogOpen(false);
      setScannedFoodsOpen(false);
      photoUploadNonceRef.current += 1;
      setPendingPhotoUpload({
        file: fileList[0],
        files: fileList,
        mode: uploadMode,
        targetTab,
        nonce: photoUploadNonceRef.current,
      });
      openAssistant({ tab: targetTab });
    },
    [openAssistant],
  );

  const signInLive = useCallback(
    async (username: string, password: string) => {
      sessionRef.current = { token: null, mode: "live" };
      const res = await api.login({
        username,
        password,
        deviceName: typeof navigator !== "undefined" ? navigator.platform || "Web PWA" : "Web PWA",
      });
      unauthorizedGuardRef.current = false;
      setToken(res.token);
      setMode("live");
      setAuthStatus("authenticated");
      setUser(res.user);
      setNearbyCoords(null);
      sessionRef.current = { token: res.token, mode: "live" };
      persistAuth(res.token, "live");
      queryClient.clear();
      navigate("today");
    },
    [api, navigate, queryClient, setNearbyCoords],
  );

  const enterDemoMode = useCallback(async () => {
    const store = await loadDemoStore();
    const res = store.login("chenmo");
    unauthorizedGuardRef.current = false;
    setToken(res.token);
    setMode("demo");
    setAuthStatus("authenticated");
    setUser(res.user);
    setNearbyCoords(null);
    sessionRef.current = { token: res.token, mode: "demo" };
    persistAuth(res.token, "demo");
    queryClient.clear();
    navigate("today");
  }, [navigate, queryClient, setNearbyCoords]);

  const signOut = useCallback(async () => {
    unauthorizedGuardRef.current = true;
    const pushRes = await unsubscribeWebPush();
    try {
      await api.logout(pushRes.endpoint);
    } finally {
      await cleanupDeviceArtifacts(true);
      clearLocalSessionState();
      unauthorizedGuardRef.current = false;
    }
  }, [api, cleanupDeviceArtifacts, clearLocalSessionState]);

  const signOutAll = useCallback(async () => {
    unauthorizedGuardRef.current = true;
    try {
      await api.logoutAll();
    } finally {
      await cleanupDeviceArtifacts(false);
      clearLocalSessionState();
      unauthorizedGuardRef.current = false;
      showToast("已退出所有设备", "success");
    }
  }, [api, cleanupDeviceArtifacts, clearLocalSessionState, showToast]);

  const value = useMemo<AppContextValue>(
    () => ({
      route,
      navigate,
      todayDate,
      selectedDate,
      setSelectedDate,
      syncDayRollover,
      planWeekStart,
      setPlanWeekStart,
      nearbyCoords,
      setNearbyCoords,
      token,
      mode,
      authStatus,
      user,
      api,
      signInLive,
      enterDemoMode,
      signOut,
      signOutAll,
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
      photoInputRef,
      pendingPhotoUpload,
      clearPendingPhotoUpload,
      triggerPhotoPicker,
      handlePhotoInputChange,
      toast,
      showToast,
    }),
    [
      route,
      navigate,
      todayDate,
      selectedDate,
      syncDayRollover,
      planWeekStart,
      nearbyCoords,
      setNearbyCoords,
      token,
      mode,
      authStatus,
      user,
      api,
      signInLive,
      enterDemoMode,
      signOut,
      signOutAll,
      quickLogOpen,
      foodSearchOpen,
      templatesOpen,
      scannedFoodsOpen,
      savedPlacesOpen,
      weightSheetOpen,
      assistantIntent,
      openAssistant,
      pendingPhotoUpload,
      clearPendingPhotoUpload,
      triggerPhotoPicker,
      handlePhotoInputChange,
      toast,
      showToast,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
