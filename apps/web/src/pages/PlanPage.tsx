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
  detectSupportedAudioMimeType,
  formatRecordingClock,
  isAudioRecordingSupported,
  MAX_AUDIO_DURATION_SEC,
  transcodeBlobToWav16k,
} from "../lib/audioRecorder";
import { formatChineseMonthDay, formatMealSlotLabel, formatNumber } from "../lib/format";
import {
  getChineseWeekdayLabel,
  getChineseWeekdayShort,
  getDayOfMonth,
  getWeekStartIsoDate,
  previewSafePreFeastBuffer,
} from "../lib/weekUtils";
import type {
  CookingMode,
  DayType,
  GroceryCategory,
  GroceryItem,
  MealPlanRecord,
  PlanCommandPreviewResponse,
  ScheduleEventType,
} from "../api/types";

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
  const { api, mode, selectedDate, navigate, showToast } = useApp();
  const queryClient = useQueryClient();

  const weekStartDate = useMemo(() => getWeekStartIsoDate(selectedDate), [selectedDate]);
  const [activeTab, setActiveTab] = useState<"schedule" | "recipes">("schedule");
  const [selectedPlanDate, setSelectedPlanDate] = useState<string>(selectedDate);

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
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const recordingDurationRef = useRef<number>(1);
  const recordingCancelledRef = useRef<boolean>(false);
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
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  const stopRecording = (cancel = false) => {
    recordingCancelledRef.current = cancel;
    const elapsed = Math.max(
      1,
      Math.min(MAX_AUDIO_DURATION_SEC, Math.round((Date.now() - recordingStartMsRef.current) / 1000))
    );
    recordingDurationRef.current = elapsed;
    setRecording(false);
    setRecordingSec(0);
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    } else {
      cleanupRecordingHandles();
    }
  };

  useEffect(() => {
    if (!recording) return;
    const handleWindowPointerUp = () => {
      if (!pointerStartedRecordingRef.current) return;
      pointerStartedRecordingRef.current = false;
      if (Date.now() - pointerDownAtRef.current >= 450) {
        stopRecording(false);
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
      const preferredMime = detectSupportedAudioMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      recordingCancelledRef.current = false;
      recordingStartMsRef.current = Date.now();
      setRecordingSec(0);
      setRecording(true);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const cancelled = recordingCancelledRef.current;
        const mime = recorder.mimeType || preferredMime || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type: mime });
        const durationSec = recordingDurationRef.current;
        cleanupRecordingHandles();
        if (!cancelled && blob.size > 0) {
          void (async () => {
            const prepared = await transcodeBlobToWav16k(blob, mime);
            transcribePlanMutation.mutate({
              blob: prepared.blob,
              mimeType: prepared.mimeType,
              durationSec,
            });
          })();
        }
      };

      recorder.start();
      recordingTimerRef.current = setInterval(() => {
        const secs = Math.floor((Date.now() - recordingStartMsRef.current) / 1000);
        if (secs >= MAX_AUDIO_DURATION_SEC) {
          stopRecording(false);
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
        startDate: weekStartDate,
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
      queryClient.setQueryData(["weekly-plan", weekStartDate], res.week);
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      setCommandPreview(null);
      showToast(`已应用 ${res.updatedDays.length} 项排班调整`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "应用排班失败", "amber");
    },
  });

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
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate("today")}
            aria-label="返回今日"
            className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
          >
            <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>
          <h1 className="text-[22px] font-bold tracking-tight text-[#111214] leading-none">
            周计划
          </h1>
        </div>

        <div
          className="rounded-full bg-[#E8EAEE] p-0.5 flex items-center"
          role="tablist"
          aria-label="周计划分段"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "schedule"}
            onClick={() => setActiveTab("schedule")}
            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors ${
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
            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors ${
              activeTab === "recipes" ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
            }`}
          >
            食谱与采买
          </button>
        </div>
      </header>

      {activeTab === "schedule" ? (
        <>
          {/* 2. 7-Day Horizontal Schedule Strip */}
          <section className="rounded-[26px] bg-white p-4 diffuse-shadow flex flex-col gap-3">
            <div className="grid grid-cols-7 gap-1" role="listbox" aria-label="本周7天排班">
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
                        className={`rounded-2xl py-2.5 flex flex-col items-center gap-1.5 transition-colors active:scale-95 ${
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

            {/* Quiet inline dot legend */}
            <div className="flex items-center justify-center gap-4 text-[11px] font-medium text-[#525B69] pt-0.5">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                力训
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#CBD5E1]" />
                休息
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                聚餐
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                出差
              </span>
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
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors active:scale-95 ${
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
                      className={`rounded-xl py-2 text-[12px] transition-colors flex items-center justify-center gap-1 ${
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
                          className={`rounded-xl py-1.5 text-[12px] font-semibold tabular-nums transition-colors ${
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
                    className="w-full accent-[#111214]"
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
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#92400E]"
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
                className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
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
                className="rounded-full bg-white pl-2.5 pr-1.5 h-[52px] diffuse-shadow flex items-center justify-between gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => stopRecording(true)}
                  aria-label="取消排班录音"
                  className="w-8 h-8 rounded-full bg-[#ECEEF2] text-[#525B69] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                >
                  <X className="w-4 h-4" />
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
                  className="h-9 rounded-full bg-[#111214] px-3.5 text-white text-[12px] font-semibold flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform"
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
                className="rounded-full bg-white pl-3.5 pr-1.5 h-[52px] diffuse-shadow flex items-center gap-1.5"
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
                      : "一句话改排班或说：一三五力训、周五聚餐"
                  }
                  className="flex-1 bg-transparent text-[13px] text-[#111214] placeholder-[#8E96A3] outline-none min-w-0"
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
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#525B69] hover:text-[#111214] shrink-0 active:scale-95 transition-transform touch-none select-none disabled:opacity-40"
                >
                  <Mic className="w-[18px] h-[18px]" strokeWidth={1.9} />
                </button>
                <button
                  type="submit"
                  disabled={commandMutation.isPending || transcribePlanMutation.isPending || !commandInput.trim()}
                  aria-label="解析排班指令"
                  className="w-9 h-9 rounded-full bg-[#111214] text-white flex items-center justify-center shrink-0 active:scale-95 transition-transform disabled:opacity-40"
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
                  <h3 className="text-[16px] font-bold text-[#111214]">确认本周排班调整</h3>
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
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-bold text-[#111214]">本周食谱偏好</h2>
              <div className="flex items-center gap-1 rounded-full bg-[#F3F4F6] p-0.5">
                {[3, 5, 7].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setDaysCount(n)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums ${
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
                  className={`rounded-xl py-2 text-[12px] transition-colors ${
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
                    className={`rounded-full px-3 py-1 text-[12px] font-semibold tabular-nums ${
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
              className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-2.5 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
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
                    className={`rounded-full px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap tabular-nums transition-colors ${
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
                      <div className="text-[14px] font-bold text-[#111214]">{meal.title}</div>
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
