import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Briefcase,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Dumbbell,
  Mic,
  Moon,
  ShoppingBag,
  Sparkles,
  Square,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useApp } from "../state/AppContext";
import { ApiError } from "../api/client";
import {
  formatRecordingClock,
  isAudioRecordingSupported,
  MAX_AUDIO_DURATION_SEC,
  startAudioCapture,
  type AudioCaptureHandle,
} from "../lib/audioRecorder";
import { formatChineseMonthDay, formatMealSlotLabel, formatNumber } from "../lib/format";
import {
  formatLocalIsoDate,
  getChineseWeekdayLabel,
  getChineseWeekdayShort,
  getDayOfMonth,
  getWeekStartIsoDate,
  parseIsoDateLocal,
  previewSafePreFeastBuffer,
} from "../lib/weekUtils";
import type {
  CookingMode,
  DayType,
  GroceryCategory,
  GroceryItem,
  MealPlanRecord,
  PlanCommandPreviewResponse,
  RecipeDayMeal,
  ScheduleEventType,
} from "../api/types";

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = parseIsoDateLocal(isoDate);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalIsoDate(dt);
}

function formatWeekRangeLabel(weekStartIso: string, currentMondayIso: string): string {
  const endIso = shiftIsoDate(weekStartIso, 6);
  const shortMd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const range = `${shortMd(weekStartIso)}–${shortMd(endIso)}`;
  if (weekStartIso === currentMondayIso) return `本周 · ${range}`;
  if (weekStartIso === shiftIsoDate(currentMondayIso, 7)) return `下周 · ${range}`;
  if (weekStartIso === shiftIsoDate(currentMondayIso, -7)) return `上周 · ${range}`;
  return range;
}

const BUFFER_PRESETS = [250, 350, 500, 600] as const;

const COOKING_MODES: Array<{ id: CookingMode; label: string }> = [
  { id: "self_cook", label: "全自做" },
  { id: "mixed", label: "自做+少外卖" },
  { id: "takeout_friendly", label: "极简少开火" },
];

const BUDGET_PRESETS = [200, 320, 480] as const;

const CATEGORY_ORDER: GroceryCategory[] = [
  "protein",
  "vegetable",
  "staple",
  "dairy_soy",
  "seasoning_nut",
];

const CATEGORY_LABELS: Record<GroceryCategory, string> = {
  protein: "肉蛋水产",
  vegetable: "蔬菜菌菇",
  staple: "主食谷薯",
  dairy_soy: "乳品豆制品",
  seasoning_nut: "调味坚果",
};

function formatEventTag(dayType: DayType, eventType: ScheduleEventType, bufferKcal: number): string {
  if (eventType === "feast") {
    return bufferKcal > 0 ? `聚餐留 ${bufferKcal} kcal` : "聚餐日";
  }
  if (eventType === "travel") return "出差外勤";
  return dayType === "training" ? "力训日" : "休息日";
}

export function PlanPage() {
  const { api, mode, todayDate, selectedDate, planWeekStart, setPlanWeekStart, navigate, showToast } =
    useApp();
  const queryClient = useQueryClient();

  const currentMonday = useMemo(() => getWeekStartIsoDate(todayDate), [todayDate]);
  const weekStartDate = planWeekStart || currentMonday;
  const isCurrentWeek = weekStartDate === currentMonday;
  const [activeTab, setActiveTab] = useState<"schedule" | "recipes">("schedule");
  const [selectedPlanDate, setSelectedPlanDate] = useState<string>(() => {
    const end = shiftIsoDate(weekStartDate, 6);
    return selectedDate >= weekStartDate && selectedDate <= end ? selectedDate : weekStartDate;
  });
  const [copyingPrevWeek, setCopyingPrevWeek] = useState(false);

  // Sync selected date & clear unsaved drafts when browsing another week
  useEffect(() => {
    const end = shiftIsoDate(weekStartDate, 6);
    setSelectedPlanDate((prev) => {
      if (prev >= weekStartDate && prev <= end) return prev;
      return todayDate >= weekStartDate && todayDate <= end ? todayDate : weekStartDate;
    });
    setDraftMealPlan(null);
    setCommandPreview(null);
  }, [weekStartDate, todayDate]);

  // Selected day editable form state
  const [editDayType, setEditDayType] = useState<DayType>("training");
  const [editEventType, setEditEventType] = useState<ScheduleEventType>("normal");
  const [editBufferKcal, setEditBufferKcal] = useState<number>(350);
  const [editNote, setEditNote] = useState<string>("");
  const [showSafetyDetail, setShowSafetyDetail] = useState(false);

  // Natural language command & voice state
  const [commandInput, setCommandInput] = useState("");
  const [commandPreview, setCommandPreview] = useState<
    PlanCommandPreviewResponse["preview"] | null
  >(null);
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const audioCaptureRef = useRef<AudioCaptureHandle | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const pointerDownAtRef = useRef<number>(0);
  const pointerStartedRecordingRef = useRef<boolean>(false);

  // Recipe & Grocery state
  const [daysCount, setDaysCount] = useState<number>(5);
  const [budgetCny, setBudgetCny] = useState<number>(320);
  const [cookingMode, setCookingMode] = useState<CookingMode>("mixed");
  const [dislikesInput, setDislikesInput] = useState<string>(mode === "demo" ? "香菜" : "");
  const [draftMealPlan, setDraftMealPlan] = useState<MealPlanRecord | null>(null);
  const [activeRecipeDayIdx, setActiveRecipeDayIdx] = useState<number>(0);

  const { data: weekPlan, isLoading } = useQuery({
    queryKey: ["weekly-plan", weekStartDate],
    queryFn: () => api.getWeeklyPlan(weekStartDate),
  });

  const activeDay = useMemo(
    () =>
      weekPlan?.days.find((d) => d.planDate === selectedPlanDate) ??
      weekPlan?.days[0] ??
      null,
    [weekPlan, selectedPlanDate]
  );

  // Sync editor fields when selected day changes
  useEffect(() => {
    if (!activeDay) return;
    setEditDayType(activeDay.dayType);
    setEditEventType(activeDay.eventType);
    setEditBufferKcal(
      activeDay.eventType === "feast"
        ? activeDay.requestedBufferKcal || activeDay.bufferKcal || 350
        : 350
    );
    setEditNote(activeDay.note ?? "");
  }, [activeDay]);

  // Display saved meal plan if no unsaved preview is active
  const currentMealPlan = draftMealPlan ?? weekPlan?.mealPlan ?? null;
  const isUnsavedPreview = Boolean(draftMealPlan && !draftMealPlan.id);

  const liveBufferPreview = useMemo(() => {
    if (editEventType !== "feast" || !activeDay) return null;
    const minKcal = weekPlan?.safetyFloors.minKcal ?? 1650;
    const baseTarget =
      editDayType === activeDay.dayType
        ? activeDay.baseTargetKcal
        : editDayType === "training"
          ? activeDay.baseTargetKcal + 200
          : Math.max(minKcal, activeDay.baseTargetKcal - 200);
    return previewSafePreFeastBuffer({
      targetKcal: baseTarget,
      minKcal,
      requestedBufferKcal: editBufferKcal,
    });
  }, [editEventType, editDayType, editBufferKcal, activeDay, weekPlan?.safetyFloors.minKcal]);

  const saveDayMutation = useMutation({
    mutationFn: () =>
      api.updateWeeklyPlanDay({
        planDate: activeDay?.planDate ?? selectedPlanDate,
        dayType: editDayType,
        eventType: editEventType,
        bufferKcal: editEventType === "feast" ? editBufferKcal : 0,
        note: editNote.trim() || null,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan", weekStartDate] });
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      if (res.day.preFeastBuffer?.wasCapped) {
        showToast(
          `已按安全底线封顶预留 ${res.day.preFeastBuffer.cappedBufferKcal} kcal`,
          "amber"
        );
      } else {
        showToast("已保存当日排班", "success");
      }
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存排班失败", "amber");
    },
  });

  const commandMutation = useMutation({
    mutationFn: (command: string) =>
      api.parsePlanCommand({ command, startDate: weekStartDate }),
    onSuccess: (res) => {
      setCommandPreview(res.preview);
      setCommandInput("");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "解析排班指令失败", "amber");
    },
  });

  const transcribePlanMutation = useMutation({
    mutationFn: (payload: { blob: Blob; mimeType?: string; durationSec: number }) =>
      api.transcribeAudio(payload),
    onSuccess: (res) => {
      const text = res.transcript.trim();
      if (!text) {
        showToast("没有听清排班指令，请靠近麦克风重试", "amber");
        return;
      }
      setCommandInput(text);
      commandMutation.mutate(text);
    },
    onError: (err) => {
      if (err instanceof ApiError && (err.fallback === "dictation" || err.status === 422)) {
        commandInputRef.current?.focus();
        showToast(err.message || "已切回文字输入，可直接用键盘语音听写", "amber");
        return;
      }
      showToast(err instanceof Error ? err.message : "语音转写失败，请重试", "amber");
    },
  });

  const cleanupRecordingHandles = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (audioCaptureRef.current) {
      audioCaptureRef.current.cancel();
      audioCaptureRef.current = null;
    }
  };

  const stopRecording = async (cancel = false) => {
    const elapsed = Math.max(
      1,
      Math.min(MAX_AUDIO_DURATION_SEC, Math.round((Date.now() - recordingStartMsRef.current) / 1000))
    );
    setRecording(false);
    setRecordingSec(0);
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const handle = audioCaptureRef.current;
    audioCaptureRef.current = null;
    if (!handle) return;
    if (cancel) {
      handle.cancel();
      return;
    }
    const captured = await handle.stop();
    if (captured.blob.size > 0) {
      transcribePlanMutation.mutate({
        blob: captured.blob,
        mimeType: captured.mimeType,
        durationSec: elapsed,
      });
    }
  };

  useEffect(() => {
    if (!recording) return;
    const handleWindowPointerUp = () => {
      if (!pointerStartedRecordingRef.current) return;
      pointerStartedRecordingRef.current = false;
      if (Date.now() - pointerDownAtRef.current >= 450) {
        void stopRecording(false);
      }
    };
    window.addEventListener("pointerup", handleWindowPointerUp);
    return () => window.removeEventListener("pointerup", handleWindowPointerUp);
  }, [recording]);

  useEffect(() => {
    return () => cleanupRecordingHandles();
  }, []);

  const startRecording = async () => {
    if (recording || transcribePlanMutation.isPending || commandMutation.isPending) return;
    if (!isAudioRecordingSupported()) {
      commandInputRef.current?.focus();
      showToast("当前环境暂不支持录音，可直接用键盘语音听写", "amber");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const handle = startAudioCapture(stream);
      audioCaptureRef.current = handle;
      recordingStartMsRef.current = Date.now();
      setRecordingSec(0);
      setRecording(true);

      recordingTimerRef.current = setInterval(() => {
        const secs = Math.floor((Date.now() - recordingStartMsRef.current) / 1000);
        if (secs >= MAX_AUDIO_DURATION_SEC) {
          void stopRecording(false);
        } else {
          setRecordingSec(secs);
        }
      }, 250);
    } catch {
      cleanupRecordingHandles();
      setRecording(false);
      commandInputRef.current?.focus();
      showToast("未能开启麦克风，可直接用键盘语音听写", "amber");
    }
  };

  const applyCommandMutation = useMutation({
    mutationFn: () => {
      if (!commandPreview || commandPreview.changes.length === 0) {
        throw new Error("没有可应用的排班变更");
      }
      return api.batchUpdateWeeklyPlan({
        startDate: commandPreview.weekStartDate || weekStartDate,
        days: commandPreview.changes.map((c) => ({
          planDate: c.planDate,
          dayType: c.after.dayType,
          eventType: c.after.eventType,
          bufferKcal: c.after.bufferKcal,
          note: c.after.note ?? null,
        })),
      });
    },
    onSuccess: (res) => {
      const targetStart = commandPreview?.weekStartDate || res.week.weekStartDate || weekStartDate;
      queryClient.setQueryData(["weekly-plan", targetStart], res.week);
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      if (targetStart !== weekStartDate) {
        setPlanWeekStart(targetStart);
      }
      setCommandPreview(null);
      showToast(`已应用 ${res.updatedDays.length} 项排班调整`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "应用排班失败", "amber");
    },
  });

  const logRecipeMealMutation = useMutation({
    mutationFn: ({ planDate, meal }: { planDate: string; meal: RecipeDayMeal }) =>
      api.createMeal({
        date: planDate,
        mealSlot: meal.mealSlot,
        title: meal.title,
        oilTier: "light",
        rinsed: false,
        items: [
          {
            id: `recipe-${Date.now()}`,
            name: meal.title,
            grams:
              meal.ingredients.reduce(
                (sum, ing) => sum + (Number(ing.edibleGrams ?? ing.rawGrams) || 0),
                0
              ) || 350,
            state: "cooked_boiled",
            weightBasis: "edible",
            ediblePct: 100,
            kcal: Math.round(meal.kcal),
            proteinG: Number(meal.proteinG),
            carbsG: Number(meal.carbsG),
            fatG: Number(meal.fatG),
            source: "周食谱",
          },
        ],
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["today", created.logDate] });
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast(`已记入「${created.title}」`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "记入失败", "amber");
    },
  });

  const handleCopyPreviousWeek = async () => {
    if (!weekPlan || copyingPrevWeek) return;
    setCopyingPrevWeek(true);
    try {
      const prevWeek = await api.getWeeklyPlan(shiftIsoDate(weekStartDate, -7));
      const changes = weekPlan.days
        .map((curr, idx) => {
          const prev = prevWeek.days[idx];
          if (!prev) return null;
          const before = {
            dayType: curr.dayType,
            eventType: curr.eventType,
            bufferKcal: curr.bufferKcal,
            note: curr.note ?? "",
          };
          const after = {
            dayType: prev.dayType,
            eventType: prev.eventType,
            bufferKcal: prev.eventType === "feast" ? prev.bufferKcal : 0,
            note: prev.note ?? "",
          };
          const changed =
            before.dayType !== after.dayType ||
            before.eventType !== after.eventType ||
            before.bufferKcal !== after.bufferKcal ||
            before.note !== after.note;
          if (!changed) return null;
          return {
            planDate: curr.planDate,
            weekday: curr.weekday,
            before,
            after,
            preFeastBuffer: null,
            safetyNotice: null,
          };
        })
        .filter((c): c is NonNullable<typeof c> => Boolean(c));

      if (changes.length === 0) {
        showToast("当前周排班已与上周一致");
        return;
      }
      setCommandPreview({
        weekStartDate,
        summary: `已从上周复制 ${changes.length} 项排班预览，确认后应用生效。`,
        changes,
        warnings: [],
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "读取上周排班失败", "amber");
    } finally {
      setCopyingPrevWeek(false);
    }
  };

  const generateRecipesMutation = useMutation({
    mutationFn: () => {
      const dislikes = dislikesInput
        .split(/[，,、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      return api.generateRecipes({
        startDate: weekStartDate,
        daysCount,
        budgetCny,
        cookingMode,
        dislikes,
        includeStaples: true,
      });
    },
    onSuccess: (res) => {
      setDraftMealPlan(res.preview);
      setActiveRecipeDayIdx(0);
      showToast("已生成本周食谱预览与采买清单", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "生成食谱失败", "amber");
    },
  });

  const saveMealPlanMutation = useMutation({
    mutationFn: () => {
      if (!draftMealPlan) throw new Error("没有可保存的食谱预览");
      return api.saveMealPlan({
        weekStartDate: draftMealPlan.weekStartDate,
        title: draftMealPlan.title,
        summary: draftMealPlan.summary ?? null,
        preferences: draftMealPlan.preferences,
        days: draftMealPlan.days,
        groceryList: draftMealPlan.groceryList,
      });
    },
    onSuccess: (res) => {
      setDraftMealPlan(res.mealPlan);
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan", weekStartDate] });
      showToast("已保存本周食谱与采买清单", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存食谱失败", "amber");
    },
  });

  const toggleGroceryMutation = useMutation({
    mutationFn: ({ planId, itemId, checked }: { planId: string; itemId: string; checked: boolean }) =>
      api.toggleGroceryItem(planId, { itemId, checked }),
    onSuccess: (res) => {
      setDraftMealPlan(res.mealPlan);
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan", weekStartDate] });
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "更新采买勾选失败", "amber");
    },
  });

  const handleToggleGrocery = (item: GroceryItem) => {
    const nextChecked = !item.checked;
    if (currentMealPlan?.id) {
      // Optimistic local toggle
      setDraftMealPlan({
        ...currentMealPlan,
        groceryList: currentMealPlan.groceryList.map((g) =>
          g.id === item.id ? { ...g, checked: nextChecked } : g
        ),
      });
      toggleGroceryMutation.mutate({
        planId: currentMealPlan.id,
        itemId: item.id,
        checked: nextChecked,
      });
    } else if (draftMealPlan) {
      setDraftMealPlan({
        ...draftMealPlan,
        groceryList: draftMealPlan.groceryList.map((g) =>
          g.id === item.id ? { ...g, checked: nextChecked } : g
        ),
      });
    }
  };

  const groupedGroceries = useMemo(() => {
    const items = currentMealPlan?.groceryList ?? [];
    const groups = new Map<string, { label: string; items: GroceryItem[] }>();
    for (const cat of CATEGORY_ORDER) {
      const matched = items.filter((it) => it.category === cat);
      if (matched.length > 0) {
        groups.set(cat, {
          label: matched[0].categoryLabel || CATEGORY_LABELS[cat],
          items: matched,
        });
      }
    }
    const remaining = items.filter((it) => !CATEGORY_ORDER.includes(it.category));
    if (remaining.length > 0) {
      groups.set("other", { label: "其他食材", items: remaining });
    }
    return Array.from(groups.entries());
  }, [currentMealPlan?.groceryList]);

  const checkedCount = (currentMealPlan?.groceryList ?? []).filter((g) => g.checked).length;
  const totalGroceryCount = (currentMealPlan?.groceryList ?? []).length;

  return (
    <div className="relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pt-5 pb-12 safe-pb flex flex-col gap-4">
      {/* 1. Minimal Header with Back-to-Today & Clean 2-Segment Pill */}
      <header className="flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate("today")}
            aria-label="返回今日"
            className="w-11 h-11 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214] active:scale-95 transition-transform shrink-0"
          >
            <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>
          <h1 className="text-[22px] font-bold tracking-tight text-[#111214] leading-none whitespace-nowrap">
            周计划
          </h1>
        </div>

        <div
          className="rounded-full bg-[#E8EAEE] p-0.5 flex items-center shrink-0"
          role="tablist"
          aria-label="周计划分段"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "schedule"}
            onClick={() => setActiveTab("schedule")}
            className={`min-h-11 rounded-full px-3 text-[12px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === "schedule" ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
            }`}
          >
            周排班
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "recipes"}
            onClick={() => setActiveTab("recipes")}
            className={`min-h-11 rounded-full px-3 text-[12px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === "recipes" ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
            }`}
          >
            食谱与采买
          </button>
        </div>
      </header>

      {/* Week Range Switcher (supports browsing/planning last week, this week, next week) */}
      <div className="rounded-full bg-white px-1.5 py-1 diffuse-shadow flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="上一周"
          onClick={() => setPlanWeekStart(shiftIsoDate(weekStartDate, -7))}
          className="w-11 h-11 flex items-center justify-center text-[#525B69] active:scale-95 transition-transform shrink-0"
        >
          <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center">
            <ChevronLeft className="w-4 h-4" strokeWidth={2.2} />
          </span>
        </button>

        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13px] font-bold text-[#111214] tabular-nums whitespace-nowrap">
            {formatWeekRangeLabel(weekStartDate, currentMonday)}
          </span>
          {!isCurrentWeek && (
            <button
              type="button"
              onClick={() => setPlanWeekStart(currentMonday)}
              className="min-h-11 min-w-11 inline-flex items-center justify-center whitespace-nowrap active:scale-95 transition-transform"
            >
              <span className="rounded-full bg-[#111214] px-2.5 py-1 text-[10px] font-semibold text-white">
                回本周
              </span>
            </button>
          )}
        </div>

        <button
          type="button"
          aria-label="下一周"
          onClick={() => setPlanWeekStart(shiftIsoDate(weekStartDate, 7))}
          className="w-11 h-11 flex items-center justify-center text-[#525B69] active:scale-95 transition-transform shrink-0"
        >
          <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center">
            <ChevronRight className="w-4 h-4" strokeWidth={2.2} />
          </span>
        </button>
      </div>

      {activeTab === "schedule" ? (
        <>
          {/* 2. 7-Day Horizontal Schedule Strip */}
          <section className="rounded-[26px] bg-white px-2.5 py-4 diffuse-shadow flex flex-col gap-3">
            <div className="grid grid-cols-7 gap-0.5" role="listbox" aria-label="本周7天排班">
              {isLoading
                ? Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className="h-[66px] rounded-2xl bg-[#F3F4F6] animate-pulse" />
                  ))
                : (weekPlan?.days ?? []).map((day) => {
                    const isSelected = day.planDate === (activeDay?.planDate ?? selectedPlanDate);
                    const isToday = day.planDate === selectedDate;
                    const dotColor =
                      day.eventType === "feast"
                        ? "bg-[#F59E0B]"
                        : day.eventType === "travel"
                          ? "bg-[#6366F1]"
                          : day.dayType === "training"
                            ? "bg-[#10B981]"
                            : "bg-[#CBD5E1]";

                    return (
                      <button
                        key={day.planDate}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => setSelectedPlanDate(day.planDate)}
                        className={`min-h-[66px] min-w-[44px] rounded-2xl py-2.5 flex flex-col items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                          isSelected
                            ? "bg-[#111214] text-white"
                            : isToday
                              ? "bg-[#F3F4F6] text-[#111214]"
                              : "bg-transparent text-[#111214]"
                        }`}
                      >
                        <span
                          className={`text-[11px] font-medium ${
                            isSelected ? "text-[#D1D5DB]" : "text-[#525B69]"
                          }`}
                        >
                          {getChineseWeekdayShort(day.planDate)}
                        </span>
                        <span className="text-[15px] font-bold tabular-nums leading-none">
                          {getDayOfMonth(day.planDate)}
                        </span>
                        <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                      </button>
                    );
                  })}
            </div>

            {/* Quiet inline dot legend + copy previous week */}
            <div className="flex items-center justify-between gap-2 px-1.5 text-[11px] font-medium text-[#525B69]">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                  力训
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#CBD5E1]" />
                  休息
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                  聚餐
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                  出差
                </span>
              </div>
              <button
                type="button"
                disabled={copyingPrevWeek || isLoading}
                onClick={() => void handleCopyPreviousWeek()}
                className="min-h-11 min-w-11 -my-2 -mr-1 inline-flex items-center justify-center whitespace-nowrap active:scale-95 transition-transform disabled:opacity-50"
              >
                <span className="rounded-full bg-[#F3F4F6] px-2.5 py-1.5 text-[11px] font-semibold text-[#111214]">
                  {copyingPrevWeek ? "读取中…" : "沿用上周排班"}
                </span>
              </button>
            </div>
          </section>

          {/* 3. Selected Day Detail Card */}
          {activeDay && (
            <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[18px] font-bold text-[#111214] tabular-nums">
                    {formatChineseMonthDay(activeDay.planDate)}{" "}
                    {getChineseWeekdayLabel(activeDay.planDate)}
                  </h2>
                  <p className="text-[12px] font-medium text-[#525B69] tabular-nums mt-0.5">
                    全天目标 {formatNumber(activeDay.effectiveTargetKcal)} kcal · 蛋白{" "}
                    {activeDay.targetProteinG}g
                  </p>
                </div>

                {/* Quick Training / Rest Pill Toggle */}
                <button
                  type="button"
                  onClick={() =>
                    setEditDayType((prev) => (prev === "training" ? "rest" : "training"))
                  }
                  className="min-h-11 min-w-11 inline-flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                >
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-semibold transition-colors ${
                      editDayType === "training"
                        ? "bg-[#ECFDF5] text-[#047857]"
                        : "bg-[#ECEEF2] text-[#525B69]"
                    }`}
                  >
                    {editDayType === "training" ? (
                      <Dumbbell className="w-3.5 h-3.5" />
                    ) : (
                      <Moon className="w-3.5 h-3.5" />
                    )}
                    <span>{editDayType === "training" ? "力训日" : "休息日"}</span>
                  </span>
                </button>
              </div>

              {/* Event State 3-Segment Selector */}
              <div
                className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1"
                role="group"
                aria-label="当日场景"
              >
                {(
                  [
                    { id: "normal", label: "常规日" },
                    { id: "feast", label: "聚餐报备" },
                    { id: "travel", label: "出差日" },
                  ] as Array<{ id: ScheduleEventType; label: string }>
                ).map((item) => {
                  const selected = editEventType === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setEditEventType(item.id)}
                      className={`min-h-11 rounded-xl text-[12px] transition-colors flex items-center justify-center gap-1 ${
                        selected
                          ? item.id === "feast"
                            ? "bg-[#FEF3C7] text-[#B45309] font-bold"
                            : "bg-white text-[#111214] font-bold shadow-xs"
                          : "text-[#525B69] font-semibold"
                      }`}
                    >
                      {item.id === "feast" && <UtensilsCrossed className="w-3.5 h-3.5" />}
                      {item.id === "travel" && <Briefcase className="w-3.5 h-3.5" />}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Pre-Feast Buffer Gentle Apricot Block */}
              {editEventType === "feast" && liveBufferPreview && (
                <div className="rounded-[22px] bg-[#FEF7EC] p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-[#111214]">
                      聚餐提前蓄水缓冲
                    </span>
                    <span className="rounded-full bg-[#FDE8C8] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E] tabular-nums">
                      实际预留 {liveBufferPreview.cappedBufferKcal} kcal
                    </span>
                  </div>

                  {/* Quick Buffer Preset Pills */}
                  <div className="grid grid-cols-4 gap-1.5">
                    {BUFFER_PRESETS.map((kcal) => {
                      const active = editBufferKcal === kcal;
                      return (
                        <button
                          key={kcal}
                          type="button"
                          onClick={() => setEditBufferKcal(kcal)}
                          className={`min-h-11 rounded-xl text-[12px] font-semibold tabular-nums transition-colors ${
                            active ? "bg-[#111214] text-white" : "bg-white/80 text-[#78350F]"
                          }`}
                        >
                          {kcal}
                        </button>
                      );
                    })}
                  </div>

                  {/* Smooth Range Slider */}
                  <input
                    type="range"
                    aria-label="聚餐预留缓冲热量"
                    min={150}
                    max={800}
                    step={50}
                    value={editBufferKcal}
                    onChange={(e) => setEditBufferKcal(Number(e.target.value))}
                    className="w-full min-h-11 accent-[#111214]"
                  />

                  {/* Automatic Daytime Pre-saving Targets */}
                  <div className="grid grid-cols-3 gap-2 rounded-2xl bg-white/85 p-3 text-center tabular-nums">
                    <div>
                      <div className="text-[11px] font-medium text-[#525B69]">早饭蓄水</div>
                      <div className="text-[16px] font-extrabold text-[#111214]">
                        {liveBufferPreview.breakfastTargetKcal}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-[#525B69]">午饭蓄水</div>
                      <div className="text-[16px] font-extrabold text-[#111214]">
                        {liveBufferPreview.lunchTargetKcal}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-[#B45309]">晚间聚餐</div>
                      <div className="text-[16px] font-extrabold text-[#B45309]">
                        {formatNumber(liveBufferPreview.dinnerFeastBudgetKcal)}
                      </div>
                    </div>
                  </div>

                  {liveBufferPreview.notice && (
                    <p className="text-[12px] leading-relaxed font-medium text-[#92400E]">
                      {liveBufferPreview.notice}
                    </p>
                  )}

                  {/* Progressive Disclosure for Physiological Safety Floors */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowSafetyDetail((v) => !v)}
                      className="inline-flex items-center gap-1 min-h-11 text-[11px] font-semibold text-[#92400E]"
                    >
                      <span>{showSafetyDetail ? "收起安全底线守护说明" : "查看安全底线守护说明"}</span>
                      {showSafetyDetail ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {showSafetyDetail && weekPlan?.safetyFloors && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#78350F] tabular-nums">
                        单日提前蓄水封顶不超过全天目标 18% 且 ≤ 350 kcal，严守热量 ≥{" "}
                        {formatNumber(weekPlan.safetyFloors.minKcal)} kcal、蛋白 ≥{" "}
                        {weekPlan.safetyFloors.minProteinG}g 与健康脂肪底线，绝不极端空腹。
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Optional Day Note */}
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="备注（选填），例如：周五晚团队聚餐、周三出差"
                className="w-full min-h-11 rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
              />

              <button
                type="button"
                disabled={saveDayMutation.isPending}
                onClick={() => saveDayMutation.mutate()}
                className="w-full h-[48px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[14px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
              >
                {saveDayMutation.isPending ? "保存中…" : "保存当日排班"}
              </button>
            </section>
          )}

          {/* 4. Natural-Language Weekly Command Pill (Text + Voice ASR) */}
          <section className="flex flex-col gap-3">
            {recording ? (
              <div
                data-testid="plan-voice-recording-bar"
                className="rounded-full bg-white pl-1.5 pr-1.5 min-h-[52px] diffuse-shadow flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => stopRecording(true)}
                  aria-label="取消排班录音"
                  className="w-11 h-11 flex items-center justify-center text-[#525B69] shrink-0 active:scale-95 transition-transform"
                >
                  <span className="w-8 h-8 rounded-full bg-[#ECEEF2] flex items-center justify-center">
                    <X className="w-4 h-4" />
                  </span>
                </button>
                <div className="flex-1 flex items-center justify-center gap-2 min-w-0">
                  <span className="flex items-center gap-1" aria-hidden="true">
                    <span className="w-1 h-2.5 rounded-full bg-[#10B981] animate-pulse" />
                    <span className="w-1 h-4 rounded-full bg-[#111214] animate-pulse" />
                    <span className="w-1 h-3 rounded-full bg-[#10B981] animate-pulse" />
                    <span className="w-1 h-4 rounded-full bg-[#111214] animate-pulse" />
                  </span>
                  <span className="text-[13px] font-semibold text-[#111214] tabular-nums">
                    {formatRecordingClock(recordingSec)} / 00:30
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => stopRecording(false)}
                  aria-label="完成排班录音并识别"
                  className="min-h-11 rounded-full bg-[#111214] px-4 text-white text-[12px] font-semibold flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform"
                >
                  <Square className="w-3 h-3 fill-white" />
                  <span>识别</span>
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (commandInput.trim()) commandMutation.mutate(commandInput.trim());
                }}
                className="rounded-full bg-white pl-3.5 pr-1 min-h-[52px] diffuse-shadow flex items-center gap-1"
              >
                <Sparkles className="w-4 h-4 text-[#10B981] shrink-0" />
                <input
                  ref={commandInputRef}
                  type="text"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder={
                    transcribePlanMutation.isPending
                      ? "正在听写语音并解析排班…"
                      : "一句话改排班，如一三五力训…"
                  }
                  className="flex-1 h-full min-h-11 bg-transparent text-[13px] text-[#111214] placeholder-[#8E96A3] outline-none min-w-0"
                />
                <button
                  type="button"
                  disabled={transcribePlanMutation.isPending || commandMutation.isPending}
                  onPointerDown={() => {
                    pointerDownAtRef.current = Date.now();
                    pointerStartedRecordingRef.current = true;
                    if (!recording) void startRecording();
                  }}
                  onClick={() => {
                    if (Date.now() - pointerDownAtRef.current > 600) {
                      pointerStartedRecordingRef.current = false;
                      if (recording) {
                        stopRecording(false);
                      } else {
                        void startRecording();
                      }
                    }
                  }}
                  aria-label="语音输入排班指令"
                  className="w-11 h-11 rounded-full flex items-center justify-center text-[#525B69] hover:text-[#111214] shrink-0 active:scale-95 transition-transform touch-none select-none disabled:opacity-40"
                >
                  <Mic className="w-[18px] h-[18px]" strokeWidth={1.9} />
                </button>
                <button
                  type="submit"
                  disabled={commandMutation.isPending || transcribePlanMutation.isPending || !commandInput.trim()}
                  aria-label="解析排班指令"
                  className="w-11 h-11 rounded-full bg-[#111214] text-white flex items-center justify-center shrink-0 active:scale-95 transition-transform disabled:opacity-40"
                >
                  <ArrowUp className="w-4 h-4" strokeWidth={2.3} />
                </button>
              </form>
            )}

            {/* Borderless Pure-White Schedule Diff Preview Confirmation Card */}
            {commandPreview && (
              <div
                data-testid="plan-command-preview"
                className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[16px] font-bold text-[#111214]">
                    {commandPreview.weekStartDate === shiftIsoDate(currentMonday, 7)
                      ? "确认下周排班调整"
                      : "确认本周排班调整"}
                  </h3>
                  <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#047857] tabular-nums">
                    {commandPreview.changes.length} 项变更
                  </span>
                </div>

                <p className="text-[13px] leading-relaxed text-[#525B69]">
                  {commandPreview.summary}
                </p>

                <div className="flex flex-col gap-2">
                  {commandPreview.changes.map((change) => (
                    <div
                      key={change.planDate}
                      className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-[13px] font-bold text-[#111214] tabular-nums shrink-0">
                        {getChineseWeekdayLabel(change.planDate)}
                      </span>
                      <div className="flex items-center gap-1.5 text-[12px] min-w-0 flex-wrap justify-end">
                        <span className="rounded-full bg-[#ECEEF2] px-2.5 py-0.5 font-medium text-[#525B69]">
                          {formatEventTag(
                            change.before.dayType,
                            change.before.eventType,
                            change.before.bufferKcal
                          )}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-[#8E96A3] shrink-0" />
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-bold ${
                            change.after.eventType === "feast"
                              ? "bg-[#FEF3C7] text-[#B45309]"
                              : "bg-[#111214] text-white"
                          }`}
                        >
                          {formatEventTag(
                            change.after.dayType,
                            change.after.eventType,
                            change.after.bufferKcal
                          )}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {commandPreview.warnings.length > 0 && (
                  <div className="rounded-2xl bg-[#FEF7EC] px-3.5 py-2.5 text-[12px] font-medium text-[#92400E]">
                    {commandPreview.warnings[0]}
                  </div>
                )}

                <div className="grid grid-cols-5 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={applyCommandMutation.isPending || commandPreview.changes.length === 0}
                    onClick={() => applyCommandMutation.mutate()}
                    className="col-span-3 h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                  >
                    {applyCommandMutation.isPending ? "写入中…" : "应用排班"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCommandPreview(null)}
                    className="col-span-2 h-[46px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      ) : (
        /* Sub-tab B: AI Weekly Recipes & Checkable Grocery List */
        <>
          {/* Preferences Configuration Card */}
          <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-[#111214]">本周食谱偏好</h2>
              <div className="flex items-center gap-0.5 rounded-full bg-[#F3F4F6] p-0.5">
                {[3, 5, 7].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setDaysCount(n)}
                    className={`min-h-11 min-w-11 rounded-full px-2.5 text-[11px] font-semibold tabular-nums ${
                      daysCount === n ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                    }`}
                  >
                    {n}天
                  </button>
                ))}
              </div>
            </div>

            {/* Cooking Mode 3-Segment */}
            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
              {COOKING_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCookingMode(m.id)}
                  className={`min-h-11 rounded-xl text-[12px] transition-colors ${
                    cookingMode === m.id
                      ? "bg-white text-[#111214] font-bold shadow-xs"
                      : "text-[#525B69] font-semibold"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Budget Pills */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#525B69]">采买预算</span>
              <div className="flex items-center gap-1.5">
                {BUDGET_PRESETS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBudgetCny(b)}
                    className={`min-h-11 min-w-11 rounded-full px-3 text-[12px] font-semibold tabular-nums ${
                      budgetCny === b ? "bg-[#111214] text-white" : "bg-[#F3F4F6] text-[#525B69]"
                    }`}
                  >
                    ¥{b}
                  </button>
                ))}
              </div>
            </div>

            {/* Dislikes Input */}
            <input
              type="text"
              value={dislikesInput}
              onChange={(e) => setDislikesInput(e.target.value)}
              placeholder="忌口食材（逗号分隔），例如：香菜、内脏"
              className="w-full min-h-11 rounded-2xl bg-[#F3F4F6] px-4 py-2.5 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
            />

            <button
              type="button"
              disabled={generateRecipesMutation.isPending}
              onClick={() => generateRecipesMutation.mutate()}
              className="w-full h-[48px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[14px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{generateRecipesMutation.isPending ? "正在编排本周食谱…" : "生成本周食谱"}</span>
            </button>
          </section>

          {/* Daily Recipe Plan Card */}
          {currentMealPlan && currentMealPlan.days.length > 0 && (
            <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-bold text-[#111214]">{currentMealPlan.title}</h2>
                  {currentMealPlan.summary && (
                    <p className="text-[12px] leading-relaxed text-[#525B69] mt-1">
                      {currentMealPlan.summary}
                    </p>
                  )}
                </div>
                {!isUnsavedPreview && (
                  <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#047857] shrink-0">
                    已保存
                  </span>
                )}
              </div>

              {/* Day switcher pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {currentMealPlan.days.map((day, idx) => (
                  <button
                    key={day.planDate}
                    type="button"
                    onClick={() => setActiveRecipeDayIdx(idx)}
                    className={`min-h-11 min-w-11 rounded-full px-3 text-[12px] font-semibold whitespace-nowrap tabular-nums transition-colors ${
                      activeRecipeDayIdx === idx
                        ? "bg-[#111214] text-white"
                        : "bg-[#F3F4F6] text-[#525B69]"
                    }`}
                  >
                    {getChineseWeekdayLabel(day.planDate)}
                  </button>
                ))}
              </div>

              {/* Active Day Meals */}
              {currentMealPlan.days[activeRecipeDayIdx] && (
                <div className="flex flex-col gap-2.5">
                  {currentMealPlan.days[activeRecipeDayIdx].meals.map((meal, idx) => (
                    <div
                      key={`${meal.mealSlot}-${idx}`}
                      className="rounded-2xl bg-[#F7F8FA] p-3.5 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#525B69]">
                          {formatMealSlotLabel(meal.mealSlot)}
                        </span>
                        <span className="text-[12px] font-bold text-[#111214] tabular-nums">
                          {formatNumber(meal.kcal)} kcal · 蛋白 {Math.round(meal.proteinG)}g
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[14px] font-bold text-[#111214] min-w-0 truncate">
                          {meal.title}
                        </div>
                        <button
                          type="button"
                          disabled={logRecipeMealMutation.isPending}
                          onClick={() =>
                            logRecipeMealMutation.mutate({
                              planDate: currentMealPlan.days[activeRecipeDayIdx].planDate,
                              meal,
                            })
                          }
                          className="min-h-11 rounded-full bg-[#111214] px-3 text-[11px] font-semibold text-white whitespace-nowrap shrink-0 active:scale-95 transition-transform disabled:opacity-50"
                        >
                          照着记一笔
                        </button>
                      </div>
                      {meal.ingredients.length > 0 && (
                        <div className="text-[12px] text-[#525B69] tabular-nums">
                          {meal.ingredients
                            .map((ing) => `${ing.name} ${ing.edibleGrams ?? ing.rawGrams ?? 0}g`)
                            .join(" · ")}
                        </div>
                      )}
                      {(meal.cookingNote || meal.tip) && (
                        <div className="text-[11px] font-medium text-[#047857]">
                          {meal.cookingNote || meal.tip}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {isUnsavedPreview && (
                <button
                  type="button"
                  disabled={saveMealPlanMutation.isPending}
                  onClick={() => saveMealPlanMutation.mutate()}
                  className="w-full h-[48px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{saveMealPlanMutation.isPending ? "保存中…" : "保存本周食谱与清单"}</span>
                </button>
              )}
            </section>
          )}

          {/* Checkable Grocery List Grouped by Category */}
          {groupedGroceries.length > 0 && (
            <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-[#111214]" />
                  <h2 className="text-[16px] font-bold text-[#111214]">采买清单</h2>
                </div>
                <span className="text-[12px] font-semibold text-[#525B69] tabular-nums">
                  已购 {checkedCount}/{totalGroceryCount}
                </span>
              </div>

              <div className="flex flex-col gap-4">
                {groupedGroceries.map(([catKey, group]) => (
                  <div key={catKey} className="flex flex-col gap-2">
                    <span className="text-[12px] font-bold text-[#525B69] px-0.5">
                      {group.label}
                    </span>
                    <div className="flex flex-col gap-1.5">
                      {group.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="checkbox"
                          aria-checked={item.checked}
                          onClick={() => handleToggleGrocery(item)}
                          className="w-full rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                item.checked
                                  ? "bg-[#10B981] text-white"
                                  : "bg-white text-transparent"
                              }`}
                            >
                              <Check className="w-3 h-3" strokeWidth={2.8} />
                            </span>
                            <div className="min-w-0">
                              <div
                                className={`text-[13px] font-semibold truncate ${
                                  item.checked ? "line-through text-[#8E96A3]" : "text-[#111214]"
                                }`}
                              >
                                {item.name}
                              </div>
                              {item.ediblePct < 100 && (
                                <div className="text-[11px] text-[#8E96A3] tabular-nums">
                                  净重 {item.edibleGrams}g · 可食率 {item.ediblePct}%
                                </div>
                              )}
                            </div>
                          </div>

                          <span
                            className={`text-[13px] font-bold tabular-nums shrink-0 ${
                              item.checked ? "text-[#8E96A3] line-through" : "text-[#111214]"
                            }`}
                          >
                            生重 {formatNumber(item.purchaseGrams)}g
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
