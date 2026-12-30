import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Brain,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Mic,
  Minus,
  Plus,
  RotateCcw,
  ScanBarcode,
  Sparkles,
  Square,
  Utensils,
  X,
} from "lucide-react";
import { useApp, type PendingPhotoUpload } from "../state/AppContext";
import { ApiError } from "../api/client";
import { NearbyPlacesPanel } from "../components/NearbyPlacesPanel";
import { FormattedAssistantText } from "../components/FormattedAssistantText";
import { AssistantActionCards, type ActionCardEntry } from "../components/AssistantActionCards";
import {
  TouchIconButton,
  TouchPillButton,
  TouchSegmentButton,
  TouchSegmentGroup,
} from "../components/TouchPrimitives";
import {
  formatRecordingClock,
  isAudioRecordingSupported,
  MAX_AUDIO_DURATION_SEC,
  startAudioCapture,
  type AudioCaptureHandle,
} from "../lib/audioRecorder";
import {
  formatLocalIsoDate,
  getChineseWeekdayLabel,
  getWeekStartIsoDate,
  parseIsoDateLocal,
} from "../lib/weekUtils";
import {
  calculateDraftNutrition,
  formatFoodStateLabel,
  formatOilNote,
  getOilChoiceMultiplier,
  isCookingOilItem,
  KCAL_PER_GRAM_FAT,
  mapDomainOilToChoice,
  mapOilChoiceToDomain,
  type EditableDraftItem,
  type OilUiChoice,
} from "../lib/nutritionCalc";
import { compressImageFile } from "../lib/imageCompress";
import {
  formatChineseMonthDay,
  formatMealSlotLabel,
  formatNumber,
  getTodayIsoDate,
  inferCurrentMealSlot,
} from "../lib/format";
import type {
  AssistantChatCardEvent,
  DayType,
  DecideMode,
  DecideResponse,
  MealSlot,
  PlanCommandPreviewResponse,
  ScheduleEventType,
} from "../api/types";

interface PendingImageItem {
  id: string;
  file: File;
  previewUrl: string;
  thumbnailDataUrl: string | null;
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  photoUrl?: string | null;
  photoUrls?: string[];
  createdAt?: string;
}

const MAX_PENDING_IMAGES = 4;

const QUICK_CAPABILITY_CHIPS: Array<{ label: string; prompt: string; deepThink?: boolean }> = [
  {
    label: "帮我定目标计划",
    prompt:
      "结合我的体格、体脂和近期数据，帮我判断现阶段该减脂、身体重组还是增肌，并给出一套可执行的目标计划",
    deepThink: true,
  },
  { label: "记今早体重", prompt: "今早空腹称了 71.5 公斤" },
  { label: "帮我重定热量基准", prompt: "帮我根据日常步数、每周训练次数和体感重新定标每日热量基准" },
  { label: "排下周计划", prompt: "下周一到周五常规安排，周三力训，周六晚上聚餐留 600 大卡" },
  { label: "吃超了怎么补救", prompt: "今晚火锅吃超了 600 大卡，帮我算下怎么恢复" },
  { label: "附近高蛋白外食", prompt: "帮我看看附近有什么适合控油高蛋白的外食" },
];

interface AssistantPageProps {
  isActive?: boolean;
}

const DISMISSED_CARDS_KEY = "meal_meter_v2_dismissed_cards";
const MEAL_SLOTS_UI: MealSlot[] = ["breakfast", "lunch", "dinner", "snack"];
const DRAFT_SYNONYM_GROUPS = [
  ["牛奶", "牛乳", "鲜奶", "纯奶"],
  ["面包", "吐司", "欧包", "贝果"],
  ["酸奶", "发酵乳", "风味乳"],
  ["豆浆", "豆奶"],
  ["鸡胸", "鸡胸肉"],
  ["米饭", "白饭", "熟饭"],
];

function matchesDraftIngredient(itemName: string, targetName: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[\s()（）\-_,.，。]/g, "");
  const a = norm(itemName);
  const b = norm(targetName);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  return DRAFT_SYNONYM_GROUPS.some(
    (g) => g.some((kw) => a.includes(kw)) && g.some((kw) => b.includes(kw)),
  );
}

function stripItemFromTitle(title: string, removeName: string): string {
  const cleanTitle = title.trim();
  const rm = removeName.trim();
  if (!cleanTitle || !rm) return cleanTitle;
  const colonMatch = cleanTitle.match(/^([^：:]+[：:])\s*(.+)$/);
  const prefix = colonMatch ? colonMatch[1] : "";
  const body = colonMatch ? colonMatch[2] : cleanTitle;
  const parts = body.split(/\s*[+＋、,，]\s*/).filter(Boolean);
  if (parts.length <= 1) return cleanTitle;
  const remaining = parts.filter((part) => !matchesDraftIngredient(part, rm));
  if (remaining.length === 0 || remaining.length === parts.length) return cleanTitle;
  return `${prefix}${remaining.join("+")}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = parseIsoDateLocal(isoDate);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalIsoDate(dt);
}

function readDismissedCardIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(DISMISSED_CARDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function persistDismissedCardId(id: string | null): void {
  if (!id || typeof window === "undefined") return;
  try {
    const next = [...readDismissedCardIds(), id].slice(-30);
    window.localStorage.setItem(DISMISSED_CARDS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function formatPlanHeading(targetWeekStart: string, todayIso: string): string {
  const thisMon = getWeekStartIsoDate(todayIso);
  const nextMon = shiftIsoDate(thisMon, 7);
  if (targetWeekStart === thisMon) return "确认本周排班计划";
  if (targetWeekStart === nextMon) return "确认下周排班计划";
  return `确认周排班（${formatChineseMonthDay(targetWeekStart)}起）`;
}

const OIL_SEGMENTS: Array<{ id: OilUiChoice; label: string }> = [
  { id: "light", label: "少油" },
  { id: "normal", label: "常规" },
  { id: "heavy", label: "重油" },
  { id: "rinsed", label: "过水" },
];

const DECIDE_MODES: Array<{ id: DecideMode; label: string }> = [
  { id: "fridge", label: "冰箱凑一顿" },
  { id: "nearby", label: "附近找店" },
  { id: "menu", label: "拍菜单" },
  { id: "compare", label: "货架对比" },
];

const INITIAL_DRAFT_ITEMS: EditableDraftItem[] = [
  {
    id: "draft-1",
    name: "熟米饭",
    grams: 140,
    state: "cooked_steamed",
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 2.35,
    porosityClass: "none",
    basePer100g: { kcal: 116, proteinG: 2.6, carbsG: 25.9, fatG: 0.3 },
    sourceLabel: "CFCT 第6版 · 蒸煮得率 2.35",
  },
  {
    id: "draft-2",
    name: "猪瘦肉丝",
    grams: 95,
    state: "cooked_stirfried",
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 0.7,
    porosityClass: "dense",
    basePer100g: { kcal: 245, proteinG: 32.4, carbsG: 1.6, fatG: 7.4 },
    sourceLabel: "CFCT 第6版 · 炒制得率 0.70",
  },
  {
    id: "draft-3",
    name: "青椒丝",
    grams: 60,
    state: "cooked_stirfried",
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 0.85,
    porosityClass: "medium",
    basePer100g: { kcal: 158, proteinG: 2.7, carbsG: 43.7, fatG: 0.5 },
    sourceLabel: "CFCT 第6版 · 蔬菜得率 0.85",
  },
];

export function AssistantPage({ isActive = true }: AssistantPageProps) {
  const {
    api,
    mode,
    navigate,
    todayDate,
    selectedDate,
    setSelectedDate,
    syncDayRollover,
    setPlanWeekStart,
    nearbyCoords,
    setNearbyCoords,
    assistantIntent,
    pendingPhotoUpload,
    clearPendingPhotoUpload,
    triggerPhotoPicker,
    showToast,
  } = useApp();
  const queryClient = useQueryClient();
  const isDemo = mode === "demo";

  const [flow, setFlow] = useState<"log" | "decide">(assistantIntent.tab);
  const [decideMode, setDecideMode] = useState<DecideMode>(assistantIntent.decideMode ?? "fridge");
  const [inputText, setInputText] = useState("");
  const [dictationBanner, setDictationBanner] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [pendingImages, setPendingImages] = useState<PendingImageItem[]>([]);
  const [compressing, setCompressing] = useState(false);

  // 多轮对话消息流（仅 demo 模式预填演示问答与草稿，live 模式从服务端历史回填）
  const [messages, setMessages] = useState<ChatTurn[]>(() =>
    isDemo
      ? [
          {
            id: "demo-user-init",
            role: "user",
            content: "食堂青椒肉丝盖饭，米饭剩了三分之一，菜偏油",
            photoUrl: "/demo/cafeteria_stirfry_rice.jpg",
          },
          {
            id: "demo-assistant-init",
            role: "assistant",
            content: "已按你的常用碗量估算好午饭，确认烹调油后即可入账。",
          },
        ]
      : [],
  );
  const [streamingReply, setStreamingReply] = useState("");
  const [userPhoto, setUserPhoto] = useState<string | null>(
    isDemo ? "/demo/cafeteria_stirfry_rice.jpg" : null,
  );
  const [userPhotoThumb, setUserPhotoThumb] = useState<string | null>(
    isDemo ? "/demo/cafeteria_stirfry_rice.jpg" : null,
  );
  const [draftTitle, setDraftTitle] = useState(isDemo ? "青椒肉丝饭" : "");
  const [draftLogDate, setDraftLogDate] = useState<string>(selectedDate);
  const [mealSlot, setMealSlot] = useState<MealSlot>(isDemo ? "lunch" : inferCurrentMealSlot());
  const [draftItems, setDraftItems] = useState<EditableDraftItem[]>(
    isDemo ? INITIAL_DRAFT_ITEMS : [],
  );
  const [oilChoice, setOilChoice] = useState<OilUiChoice>(isDemo ? "heavy" : "normal");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [showProvenance, setShowProvenance] = useState(false);
  const [provenanceNote, setProvenanceNote] = useState(
    isDemo
      ? "米饭按熟重 140g（生米约 60g，蒸煮得率 2.35）折算；瘦肉丝按炒制后净重 95g（生肉约 136g，得率 0.70）计入；烹调油按食堂重油档位与食材吸油率动态估算。"
      : "",
  );
  const [actionCards, setActionCards] = useState<ActionCardEntry[]>([]);
  const [planCommandPreview, setPlanCommandPreview] = useState<
    PlanCommandPreviewResponse["preview"] | null
  >(null);
  const [memorySuggestion, setMemorySuggestion] = useState<string | null>(null);
  const [activeCardHistoryId, setActiveCardHistoryId] = useState<string | null>(null);
  const [streamingChat, setStreamingChat] = useState(false);
  const [deepThinkEnabled, setDeepThinkEnabled] = useState(false);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);
  const weekStartDate = useMemo(() => getWeekStartIsoDate(selectedDate), [selectedDate]);
  const hydratedHistoryRef = useRef(false);
  const lastIntentNonceRef = useRef(0);
  const lastPhotoNonceRef = useRef(0);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);

  // Hold-to-talk audio recording state (direct 16kHz PCM WAV capture on iOS PWA)
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [audioTranscript, setAudioTranscript] = useState<string | null>(null);
  const [dictationNoticeText, setDictationNoticeText] = useState(
    "轻点下方输入框，直接用手机输入法语音听写即可拆解",
  );
  const audioCaptureRef = useRef<AudioCaptureHandle | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pointerDownAtRef = useRef<number>(0);
  const pointerStartedRecordingRef = useRef<boolean>(false);

  // Decide flow state
  const [decidePromptBubble, setDecidePromptBubble] = useState(
    isDemo ? "家里有去骨鸡腿、豆腐、鸡蛋、生菜、挂面，懒得开大灶" : "",
  );
  const [decidePhoto, setDecidePhoto] = useState<string | null>(
    isDemo ? "/demo/fridge_ingredients.jpg" : null,
  );
  const [decideResult, setDecideResult] = useState<DecideResponse | null>(null);
  const [activeRecIndex, setActiveRecIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);

  const { data: today } = useQuery({
    queryKey: ["today", selectedDate],
    queryFn: () => api.getToday(selectedDate),
  });

  const { data: historyData } = useQuery({
    queryKey: ["assistant-history"],
    queryFn: () => api.getAssistantHistory(20),
    enabled: !isDemo,
    staleTime: 60_000,
  });

  const appendMessage = useCallback((turn: Omit<ChatTurn, "id">) => {
    const id = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setMessages((prev) => [...prev, { ...turn, id }]);
  }, []);

  const pushActionCard = useCallback(
    (
      card: AssistantChatCardEvent,
      options?: { historyId?: string | null; keySuffix?: string },
    ): string => {
      const id = options?.historyId
        ? `${options.historyId}-${card.type}${options.keySuffix ?? ""}`
        : `card-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setActionCards((prev) => {
        if (options?.historyId && prev.some((e) => e.id === id)) return prev;
        return [...prev, { id, historyId: options?.historyId ?? null, card, status: "pending" }];
      });
      return id;
    },
    [],
  );

  const applyParsedPreview = useCallback(
    (
      preview: {
        title: string;
        logDate?: string;
        mealSlot: MealSlot;
        oilTier: "light" | "normal" | "heavy";
        rinsed: boolean;
        summary: string;
        provenanceNote?: string;
        items: Array<{
          id: string;
          name: string;
          grams: number;
          state: EditableDraftItem["state"];
          weightBasis: EditableDraftItem["weightBasis"];
          ediblePct: number;
          yieldFactor?: number;
          porosityClass?: EditableDraftItem["porosityClass"];
          rawEquivGrams?: number;
          absorbedOilG?: number;
          kcal: number;
          proteinG: number;
          carbsG: number;
          fatG: number;
          basePer100g?: EditableDraftItem["basePer100g"];
          source?: string;
          verificationNotes?: string[];
        }>;
      },
      options?: { updateReply?: boolean },
    ) => {
      setPlanCommandPreview(null);
      setDraftTitle(preview.title);
      setDraftLogDate(
        preview.logDate && /^\d{4}-\d{2}-\d{2}$/.test(preview.logDate)
          ? preview.logDate
          : selectedDate,
      );
      setMealSlot(preview.mealSlot);
      const nextOilChoice = mapDomainOilToChoice(preview.oilTier, preview.rinsed);
      setOilChoice(nextOilChoice);
      const initialOilMult = Math.max(getOilChoiceMultiplier(nextOilChoice), 0.05);
      if (options?.updateReply !== false && preview.summary) {
        appendMessage({ role: "assistant", content: preview.summary });
      }
      if (preview.provenanceNote) {
        setProvenanceNote(preview.provenanceNote);
      } else {
        const notes = preview.items.flatMap((it) => it.verificationNotes ?? []).filter(Boolean);
        setProvenanceNote(
          notes.length > 0
            ? notes.join("；")
            : preview.items
                .map(
                  (it) =>
                    `${it.name} ${it.grams}g（${formatFoodStateLabel(it.state)}${
                      it.rawEquivGrams ? `，折生重约 ${it.rawEquivGrams}g` : ""
                    }）`,
                )
                .join("；"),
        );
      }
      setDraftItems(
        preview.items.map((item) => {
          if (isCookingOilItem(item)) {
            const safeOilG = Math.max(0, Number(item.grams) || 0);
            return {
              id: item.id,
              name: item.name,
              grams: safeOilG,
              state: "ready_to_eat" as const,
              weightBasis: "edible" as const,
              ediblePct: 100,
              yieldFactor: 1,
              porosityClass: "none" as const,
              basePer100g: { kcal: 900, proteinG: 0, carbsG: 0, fatG: 100 },
              oilAnchorGrams: safeOilG / initialOilMult,
              sourceLabel: item.source || "ai_oil_estimate",
            };
          }
          const safeEdible =
            item.weightBasis === "as_purchased"
              ? Math.max(1, (item.grams * (item.ediblePct || 100)) / 100)
              : Math.max(1, item.grams || 1);
          const existingOilG = Math.max(0, Number(item.absorbedOilG) || 0);
          const strippedFat = Math.max(0, item.fatG - existingOilG);
          const strippedKcal = Math.max(0, item.kcal - existingOilG * KCAL_PER_GRAM_FAT);
          return {
            id: item.id,
            name: item.name,
            grams: item.grams,
            state: item.state,
            weightBasis: item.weightBasis,
            ediblePct: item.ediblePct,
            yieldFactor: item.yieldFactor ?? 1,
            porosityClass: item.porosityClass ?? "none",
            basePer100g: item.basePer100g ?? {
              kcal: Math.round((strippedKcal / safeEdible) * 100),
              proteinG: Number(((item.proteinG / safeEdible) * 100).toFixed(1)),
              carbsG: Number(((item.carbsG / safeEdible) * 100).toFixed(1)),
              fatG: Number(((strippedFat / safeEdible) * 100).toFixed(1)),
            },
            sourceLabel: item.source,
          };
        }),
      );
    },
    [appendMessage, selectedDate],
  );

  const applyCardPayload = useCallback(
    (
      card: AssistantChatCardEvent,
      options?: { updateReply?: boolean; historyId?: string | null; keySuffix?: string },
    ): string[] => {
      if (card.type === "card_bundle" && Array.isArray(card.cards)) {
        const collected: string[] = [];
        card.cards.forEach((sub, idx) => {
          collected.push(
            ...applyCardPayload(sub, {
              updateReply: options?.updateReply,
              historyId: options?.historyId,
              keySuffix: `${options?.keySuffix ?? ""}-${idx}`,
            }),
          );
        });
        return collected;
      }

      if (card.type === "meal_log_preview") {
        setActiveCardHistoryId(options?.historyId ?? null);
        applyParsedPreview(card.payload, options);
        return [];
      } else if (card.type === "weekly_plan_preview") {
        if (!Array.isArray(card.payload?.changes) || card.payload.changes.length === 0) {
          return [];
        }
        setActiveCardHistoryId(options?.historyId ?? null);
        setDraftItems([]);
        setPlanCommandPreview(card.payload);
        return [];
      } else if (card.type === "meal_edit_preview") {
        const p = card.payload;
        if (p.mode === "saved_meal") {
          return [pushActionCard(card, options)];
        }
        if (typeof p.logDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.logDate)) {
          setDraftLogDate(p.logDate);
        }
        if (
          p.mealSlot === "breakfast" ||
          p.mealSlot === "lunch" ||
          p.mealSlot === "dinner" ||
          p.mealSlot === "snack"
        ) {
          setMealSlot(p.mealSlot);
        }
        if (typeof p.title === "string" && p.title.trim()) {
          setDraftTitle(p.title.trim());
        }
        if (typeof p.removeItemName === "string" && p.removeItemName.trim()) {
          const rm = p.removeItemName.trim();
          setDraftItems((prev) => {
            const filtered = prev.filter((it) => !matchesDraftIngredient(it.name, rm));
            return filtered.length > 0 ? filtered : prev;
          });
          if (!(typeof p.title === "string" && p.title.trim())) {
            setDraftTitle((prev) => stripItemFromTitle(prev, rm));
          }
        }
        if (typeof p.oilTier === "string" || typeof p.rinsed === "boolean") {
          setOilChoice((prevOilChoice) => {
            const current = mapOilChoiceToDomain(prevOilChoice);
            const nextTier =
              p.oilTier === "light" || p.oilTier === "normal" || p.oilTier === "heavy"
                ? p.oilTier
                : current.oilTier;
            const nextRinsed = typeof p.rinsed === "boolean" ? p.rinsed : current.rinsed;
            return mapDomainOilToChoice(nextTier, nextRinsed);
          });
        }
        if (Array.isArray(p.items) && p.items.length > 0) {
          setDraftItems(
            (p.items as Array<Record<string, unknown>>).map((it, idx) => {
              const g = Number(it.grams ?? 100);
              const kcal = Number(it.kcal ?? 0);
              const prot = Number(it.proteinG ?? 0);
              const carbs = Number(it.carbsG ?? 0);
              const fat = Number(it.fatG ?? 0);
              const base = (it.basePer100g as EditableDraftItem["basePer100g"] | undefined) ?? {
                kcal: g > 0 ? Math.round((kcal / g) * 100) : 0,
                proteinG: g > 0 ? Number(((prot / g) * 100).toFixed(1)) : 0,
                carbsG: g > 0 ? Number(((carbs / g) * 100).toFixed(1)) : 0,
                fatG: g > 0 ? Number(((fat / g) * 100).toFixed(1)) : 0,
              };
              return {
                id: String(it.id || `agent-item-${idx}`),
                name: String(it.name || "食材"),
                grams: g,
                state: (it.state as EditableDraftItem["state"]) || "cooked_stirfried",
                weightBasis: (it.weightBasis as EditableDraftItem["weightBasis"]) || "edible",
                ediblePct: Number(it.ediblePct ?? 100),
                yieldFactor: Number(it.yieldFactor ?? 1),
                porosityClass: (it.porosityClass as EditableDraftItem["porosityClass"]) || "none",
                basePer100g: base,
                sourceLabel: typeof it.source === "string" ? it.source : undefined,
              };
            }),
          );
        } else {
          const targetName = String(p.patchItemName || "");
          const nextGrams = Number(p.grams || 0);
          if (targetName && nextGrams > 0) {
            setDraftItems((prev) =>
              prev.map((it) =>
                matchesDraftIngredient(it.name, targetName) ? { ...it, grams: nextGrams } : it,
              ),
            );
          }
        }
      } else if (card.type === "memory_suggestion") {
        const pref = String(
          card.payload.proposedSummaryText ||
            card.payload.summaryText ||
            card.payload.preferences ||
            "",
        );
        if (pref) {
          setActiveCardHistoryId(options?.historyId ?? null);
          setMemorySuggestion(pref);
        }
      } else if (
        card.type === "food_label_preview" ||
        card.type === "ocr_label_preview" ||
        card.type === "budget_recommendation_card" ||
        card.type === "weight_log_preview" ||
        card.type === "meal_delete_preview" ||
        card.type === "remediation_preview" ||
        card.type === "profile_update_preview" ||
        card.type === "energy_calibration_preview" ||
        card.type === "weekly_recipes_preview" ||
        card.type === "nearby_places_card" ||
        card.type === "template_save_preview" ||
        card.type === "team_food_update_preview" ||
        card.type === "team_food_delete_preview" ||
        card.type === "place_dish_save_preview"
      ) {
        return [pushActionCard(card, options)];
      }
      return [];
    },
    [applyParsedPreview, pushActionCard],
  );

  // Hydrate multi-turn conversation history once in live mode
  useEffect(() => {
    if (isDemo || hydratedHistoryRef.current || !historyData) return;
    hydratedHistoryRef.current = true;
    if (historyData.length === 0) return;

    setMessages(
      historyData.map((h) => ({
        id: h.id,
        role: h.role,
        content: h.content,
        createdAt: h.createdAt,
      })),
    );

    const dismissedIds = readDismissedCardIds();
    const recentTurns = historyData.slice(-6);
    const lastTurn = historyData[historyData.length - 1];

    if (
      draftItems.length === 0 &&
      !planCommandPreview &&
      actionCards.length === 0 &&
      !memorySuggestion
    ) {
      // Preserve recent non-dismissed scanned nutrition labels (up to 4) for continuity
      const restoredLabels = new Set<string>();
      for (const turn of recentTurns) {
        if (turn.role !== "assistant" || !turn.cardPayload || dismissedIds.has(turn.id)) continue;
        if (turn.id === lastTurn?.id) continue;
        const cp = turn.cardPayload;
        if (cp.type === "food_label_preview" || cp.type === "ocr_label_preview") {
          const key = cp.payload?.name || turn.id;
          if (!restoredLabels.has(key) && restoredLabels.size < 4) {
            restoredLabels.add(key);
            pushActionCard(cp, { historyId: turn.id });
          }
        }
      }

      const isLastTurnFromToday =
        !lastTurn?.createdAt ||
        formatLocalIsoDate(new Date(lastTurn.createdAt)) === getTodayIsoDate();
      const lastCardType = lastTurn?.cardPayload?.type;
      const skipStaleDraftCard =
        !isLastTurnFromToday &&
        (lastCardType === "meal_log_preview" || lastCardType === "meal_edit_preview");

      if (
        lastTurn?.role === "assistant" &&
        lastTurn.cardPayload &&
        !dismissedIds.has(lastTurn.id) &&
        !skipStaleDraftCard
      ) {
        applyCardPayload(lastTurn.cardPayload, { updateReply: false, historyId: lastTurn.id });
      }
    }
  }, [
    isDemo,
    historyData,
    actionCards.length,
    applyCardPayload,
    draftItems.length,
    memorySuggestion,
    planCommandPreview,
    pushActionCard,
  ]);

  // React to launch intents from Today / QuickLogSheet without re-triggering on tab return
  useEffect(() => {
    if (!isActive) return;
    if (assistantIntent.nonce > 0 && assistantIntent.nonce === lastIntentNonceRef.current) {
      return;
    }
    if (assistantIntent.nonce > 0) {
      lastIntentNonceRef.current = assistantIntent.nonce;
    }
    setFlow(assistantIntent.tab);
    if (assistantIntent.decideMode) {
      setDecideMode(assistantIntent.decideMode);
    }
    if (typeof assistantIntent.deepThink === "boolean") {
      setDeepThinkEnabled(assistantIntent.deepThink);
    }
    if (assistantIntent.prefillPrompt) {
      setInputText(assistantIntent.prefillPrompt);
      setTimeout(() => inputRef.current?.focus(), 60);
    } else if (assistantIntent.focusInput) {
      setDictationBanner(Boolean(assistantIntent.dictationHint));
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [assistantIntent, isActive]);

  // Scroll latest turn into view when active
  useEffect(() => {
    if (!isActive || flow !== "log") return;
    bottomAnchorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [
    messages.length,
    streamingReply,
    actionCards.length,
    draftItems.length,
    planCommandPreview,
    isActive,
    flow,
  ]);

  // Fetch initial Decide recommendation when entering decide flow or switching mode
  const decideMutation = useMutation({
    mutationFn: (payload: { mode: DecideMode; prompt?: string; image?: File | null }) =>
      api.decide({ ...payload, date: selectedDate }),
    onSuccess: (res) => {
      setDecideResult(res);
      setActiveRecIndex(0);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "获取建议失败", "amber");
    },
  });

  const decideMutate = decideMutation.mutate;

  useEffect(() => {
    if (flow === "decide") {
      if (decideMode === "nearby") {
        return;
      }
      if (isDemo) {
        if (decideMode === "fridge") {
          setDecidePromptBubble("家里有去骨鸡腿、豆腐、鸡蛋、生菜、挂面，懒得开大灶");
          setDecidePhoto("/demo/fridge_ingredients.jpg");
        } else if (decideMode === "menu") {
          setDecidePromptBubble("帮我从这份粤菜外卖菜单里挑一顿高蛋白少油晚饭");
          setDecidePhoto(null);
        } else {
          setDecidePromptBubble("帮我对比货架上这两款酸奶的蛋白密度与含糖量");
          setDecidePhoto(null);
        }
        decideMutate({ mode: decideMode });
      } else {
        setDecideResult(null);
        setDecidePromptBubble("");
        setDecidePhoto(null);
      }
    }
  }, [flow, decideMode, isDemo, decideMutate]);

  const computed = useMemo(
    () => calculateDraftNutrition(draftItems, oilChoice),
    [draftItems, oilChoice],
  );

  const triggerDictationFallback = (msg = "已切换文字输入，可直接用键盘语音听写") => {
    setDictationNoticeText(msg);
    setDictationBanner(true);
    setTimeout(() => inputRef.current?.focus(), 40);
  };

  const parseMealMutation = useMutation({
    mutationFn: (payload: { image?: File | null; description?: string }) => {
      const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
      return api.parseMeal({
        image: payload.image,
        description: payload.description,
        mealSlot,
        oilTier,
        rinsed,
      });
    },
    onSuccess: (res) => {
      applyParsedPreview(res.preview);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "识餐失败，请重试", "amber");
    },
  });

  const planCommandMutation = useMutation({
    mutationFn: (command: string) => api.parsePlanCommand({ command, startDate: weekStartDate }),
    onSuccess: (res) => {
      setDraftItems([]);
      setPlanCommandPreview(res.preview);
      appendMessage({
        role: "assistant",
        content: res.preview.summary || "已为你生成本周排班预览，确认后点击应用即可生效。",
      });
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "生成周计划预览失败，请重试", "amber");
    },
  });

  const applyPlanCommandMutation = useMutation({
    mutationFn: () => {
      if (!planCommandPreview || planCommandPreview.changes.length === 0) {
        throw new Error("没有可应用的排班变更");
      }
      const targetWeekStart = planCommandPreview.weekStartDate || weekStartDate;
      return api.batchUpdateWeeklyPlan({
        startDate: targetWeekStart,
        days: planCommandPreview.changes.map((c) => ({
          planDate: c.planDate,
          dayType: c.after.dayType,
          eventType: c.after.eventType,
          bufferKcal: c.after.bufferKcal,
          note: c.after.note ?? null,
        })),
      });
    },
    onSuccess: (res) => {
      const targetWeekStart =
        planCommandPreview?.weekStartDate || res.week.weekStartDate || weekStartDate;
      persistDismissedCardId(activeCardHistoryId);
      setActiveCardHistoryId(null);
      queryClient.setQueryData(["weekly-plan", targetWeekStart], res.week);
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      setPlanWeekStart(targetWeekStart);
      setPlanCommandPreview(null);
      setAudioTranscript(null);
      appendMessage({
        role: "assistant",
        content: `已更新 ${res.updatedDays.length} 天排班计划（${formatChineseMonthDay(targetWeekStart)} 起那周），可在「周计划」随时微调。`,
      });
      showToast(`已应用 ${res.updatedDays.length} 项排班调整`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "应用排班失败", "amber");
    },
  });

  const clearHistoryMutation = useMutation({
    mutationFn: () => api.clearAssistantHistory(),
    onSuccess: () => {
      setMessages([]);
      setStreamingReply("");
      setAgentStatus(null);
      setUserPhoto(null);
      setUserPhotoThumb(null);
      setDraftTitle("");
      setDraftItems([]);
      setActionCards([]);
      setPendingImages([]);
      setPlanCommandPreview(null);
      setMemorySuggestion(null);
      setActiveCardHistoryId(null);
      setAudioTranscript(null);
      setProvenanceNote("");
      setShowProvenance(false);
      queryClient.setQueryData(["assistant-history"], []);
      showToast("已开启新对话");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "清空对话失败", "amber");
    },
  });

  const runAgentTurn = async (payload: {
    message?: string;
    image?: File | null;
    images?: File[];
    deepThink?: boolean;
  }) => {
    syncDayRollover();
    const liveToday = getTodayIsoDate();
    const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
    const effectiveDeepThink = payload.deepThink ?? (deepThinkEnabled ? true : undefined);
    const draftSummary =
      draftItems.length > 0
        ? `草稿「${draftTitle || "未命名餐"}」：${draftItems.map((it) => `${it.name}${it.grams}g`).join("、")}（油度 ${oilChoice}）`
        : undefined;

    setStreamingChat(true);
    setAgentStatus(effectiveDeepThink ? "正在深度思考…" : "正在思考…");
    setStreamingReply("");
    let streamed = "";
    const turnCardIds: string[] = [];
    let turnHasInlineCard = false;
    try {
      await api.streamAssistantAgent(
        {
          message: payload.message,
          image: payload.image,
          images: payload.images,
          lat: nearbyCoords?.lat ?? null,
          lng: nearbyCoords?.lng ?? null,
          date: liveToday,
          viewingDate: selectedDate !== liveToday ? selectedDate : undefined,
          mealSlot,
          oilTier,
          rinsed,
          draftSummary,
          deepThink: effectiveDeepThink,
        },
        {
          onStatus: (text) => setAgentStatus(text),
          onDelta: (chunk) => {
            setAgentStatus(null);
            streamed += chunk;
            setStreamingReply(streamed);
          },
          onCard: (card) => {
            const addedIds = applyCardPayload(card, { updateReply: false });
            turnCardIds.push(...addedIds);
            if (
              card.type === "meal_log_preview" ||
              card.type === "weekly_plan_preview" ||
              card.type === "memory_suggestion"
            ) {
              turnHasInlineCard = true;
            } else if (
              card.type === "card_bundle" &&
              Array.isArray(card.cards) &&
              card.cards.some(
                (sub) =>
                  sub.type === "meal_log_preview" ||
                  sub.type === "weekly_plan_preview" ||
                  sub.type === "memory_suggestion",
              )
            ) {
              turnHasInlineCard = true;
            }
          },
          onDone: (meta) => {
            setAgentStatus(null);
            setStreamingChat(false);
            if (meta?.messageId) {
              if (turnCardIds.length > 0) {
                const idSet = new Set(turnCardIds);
                setActionCards((prev) =>
                  prev.map((e) => (idSet.has(e.id) ? { ...e, historyId: meta.messageId! } : e)),
                );
              }
              if (turnHasInlineCard) {
                setActiveCardHistoryId(meta.messageId);
              }
            }
            if (streamed.trim()) {
              appendMessage({ role: "assistant", content: streamed.trim() });
            }
            setStreamingReply("");
            if (!isDemo) {
              void queryClient.invalidateQueries({ queryKey: ["assistant-history"] });
            }
          },
        },
      );
    } catch (err) {
      setAgentStatus(null);
      setStreamingChat(false);
      if (streamed.trim()) {
        appendMessage({ role: "assistant", content: streamed.trim() });
      }
      setStreamingReply("");
      showToast(err instanceof Error ? err.message : "助手暂时不可用，请重试", "amber");
    }
  };

  const parseAudioMutation = useMutation({
    mutationFn: (payload: { blob: Blob; mimeType?: string; durationSec: number }) =>
      api.transcribeAudio(payload),
    onSuccess: (res) => {
      const text = res.transcript.trim();
      if (!text) {
        triggerDictationFallback("没有听清你说话的内容，请重试或改用键盘语音听写");
        return;
      }
      const attached = pendingImages.slice(0, MAX_PENDING_IMAGES);
      const attachedFiles = attached.map((p) => p.file);
      const attachedThumbs = attached.map((p) => p.thumbnailDataUrl || p.previewUrl);
      if (attached.length > 0) {
        setPendingImages([]);
        setUserPhotoThumb(attached[0].thumbnailDataUrl ?? null);
      } else {
        setUserPhoto(null);
      }
      setAudioTranscript(text);
      appendMessage({
        role: "user",
        content: text,
        photoUrl: attachedThumbs[0] ?? null,
        photoUrls: attachedThumbs.length > 1 ? attachedThumbs : undefined,
      });
      void runAgentTurn({
        message: text,
        images: attachedFiles.length > 0 ? attachedFiles : undefined,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError && (err.fallback === "dictation" || err.status === 422)) {
        triggerDictationFallback("已切换文字输入，可直接用键盘语音听写");
        return;
      }
      showToast(err instanceof Error ? err.message : "语音识别失败，请重试", "amber");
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

  const parseAudioMutate = parseAudioMutation.mutate;

  const stopRecording = useCallback(
    async (cancel = false) => {
      const elapsed = Math.max(
        1,
        Math.min(
          MAX_AUDIO_DURATION_SEC,
          Math.round((Date.now() - recordingStartMsRef.current) / 1000),
        ),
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
        parseAudioMutate({
          blob: captured.blob,
          mimeType: captured.mimeType,
          durationSec: elapsed,
        });
      }
    },
    [parseAudioMutate],
  );

  useEffect(() => {
    if (!recording) return;
    const handleWindowPointerUp = () => {
      if (!pointerStartedRecordingRef.current) return;
      pointerStartedRecordingRef.current = false;
      const heldMs = Date.now() - pointerDownAtRef.current;
      if (heldMs >= 450) {
        void stopRecording(false);
      }
    };
    window.addEventListener("pointerup", handleWindowPointerUp);
    return () => window.removeEventListener("pointerup", handleWindowPointerUp);
  }, [recording, stopRecording]);

  useEffect(() => {
    return () => cleanupRecordingHandles();
  }, []);

  const startRecording = async () => {
    if (recording || parseAudioMutation.isPending) return;
    if (!isAudioRecordingSupported()) {
      triggerDictationFallback("已切换文字输入，可直接用键盘语音听写");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const handle = startAudioCapture(stream);
      audioCaptureRef.current = handle;
      recordingStartMsRef.current = Date.now();
      setRecordingSec(0);
      setRecording(true);
      setDictationBanner(false);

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
      triggerDictationFallback("已切换文字输入，可直接用键盘语音听写");
    }
  };

  const ocrMutation = useMutation({
    mutationFn: (payload: { image?: File | null; productName?: string }) => api.ocrLabel(payload),
    onSuccess: (res) => {
      const p = res.preview;
      pushActionCard(
        { type: "food_label_preview", payload: p },
        { historyId: res.messageId ?? null },
      );
      const netNote = p.netContentG ? `，净含量约 ${p.netContentG}g/ml` : "";
      const kjNote = p.convertedFromKj ? "，已自动将千焦换算为千卡" : "";
      appendMessage({
        role: "assistant",
        content: `已识别「${p.name}」每 100g：**${Math.round(p.per100g.kcal)} kcal**（蛋白 ${p.per100g.proteinG}g / 碳水 ${p.per100g.carbsG}g / 脂肪 ${p.per100g.fatG}g）${netNote}${kjNote}。可直接告诉我吃了多少，我按这张实拍营养表帮你算。`,
      });
      if (!isDemo) {
        void queryClient.invalidateQueries({ queryKey: ["assistant-history"] });
      }
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "营养表识别失败", "amber");
    },
  });

  const confirmMealMutation = useMutation({
    mutationFn: () => {
      const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
      const safePhoto =
        userPhotoThumb && !userPhotoThumb.startsWith("blob:")
          ? userPhotoThumb
          : userPhoto && !userPhoto.startsWith("blob:")
            ? userPhoto
            : null;
      return api.createMeal({
        date: draftLogDate || selectedDate,
        mealSlot,
        title: draftTitle,
        oilTier,
        rinsed,
        photoUrl: safePhoto,
        items: computed.items
          .filter(
            (item) => !(isCookingOilItem(item) && item.grams <= 0 && computed.items.length > 1),
          )
          .map((item) => ({
            id: item.id,
            name: item.name,
            grams: item.grams,
            state: item.state,
            weightBasis: item.weightBasis,
            ediblePct: item.ediblePct,
            yieldFactor: item.yieldFactor,
            porosityClass: item.porosityClass,
            rawEquivGrams: item.rawEquivG,
            absorbedOilG: item.absorbedOilG,
            kcal: item.kcal,
            proteinG: item.proteinG,
            carbsG: item.carbsG,
            fatG: item.fatG,
            source: item.sourceLabel,
          })),
      });
    },
    onSuccess: (meal) => {
      persistDismissedCardId(activeCardHistoryId);
      setActiveCardHistoryId(null);
      const targetDate = meal.logDate || draftLogDate || selectedDate;
      void queryClient.invalidateQueries({ queryKey: ["today", targetDate] });
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      if (targetDate !== selectedDate) {
        setSelectedDate(targetDate);
      }
      appendMessage({
        role: "assistant",
        content: `已记入${formatMealSlotLabel(meal.mealSlot)}「${meal.title}」（${formatNumber(meal.kcal)} kcal）。`,
      });
      setDraftItems([]);
      setDraftTitle("");
      setUserPhoto(null);
      setUserPhotoThumb(null);
      setAudioTranscript(null);
      setProvenanceNote("");
      setShowProvenance(false);
      showToast(`已记入「${meal.title}」`, "success");
      navigate("today");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "入账失败，请重试", "amber");
    },
  });

  const handleDismissActionCard = (id: string, historyId?: string | null) => {
    persistDismissedCardId(historyId ?? null);
    setActionCards((prev) => prev.filter((e) => e.id !== id));
  };

  const handleMarkActionCardApplied = (id: string, historyId?: string | null) => {
    persistDismissedCardId(historyId ?? null);
    setActionCards((prev) => prev.map((e) => (e.id === id ? { ...e, status: "applied" } : e)));
  };

  const handleRequestLocationFromCard = () => {
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setNearbyCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          showToast("已获取定位，再问一次「附近吃什么」即可探索新店", "success");
        },
        () => {
          setFlow("decide");
          setDecideMode("nearby");
        },
        { enableHighAccuracy: false, timeout: 8000 },
      );
    } else {
      setFlow("decide");
      setDecideMode("nearby");
    }
  };

  const scheduleDecisionMutation = useMutation({
    mutationFn: () => {
      const rec = decideResult?.recommendations[activeRecIndex];
      if (!rec) throw new Error("没有可排入的推荐方案");
      return api.createMeal({
        date: selectedDate,
        mealSlot: inferCurrentMealSlot() === "breakfast" ? "lunch" : "dinner",
        title: rec.title,
        oilTier: "light",
        rinsed: false,
        items: [
          {
            id: `decide-${Date.now()}`,
            name: rec.title,
            grams: 450,
            state: "cooked_boiled",
            weightBasis: "edible",
            ediblePct: 100,
            kcal: rec.kcal,
            proteinG: rec.proteinG,
            carbsG: rec.carbsG,
            fatG: rec.fatG,
            source: "助手配餐",
          },
        ],
      });
    },
    onSuccess: (meal) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast(`已排入「${meal.title}」`, "success");
      navigate("today");
    },
  });

  const ocrMutate = ocrMutation.mutate;
  const parseMealMutate = parseMealMutation.mutate;

  const processPhotoUpload = useCallback(
    async (upload: PendingPhotoUpload) => {
      const fileList = upload.files.length > 0 ? upload.files : [upload.file];
      if (fileList.length === 0) return;

      setFlow(upload.targetTab);
      setPhotoMenuOpen(false);
      setCompressing(true);
      try {
        if (upload.targetTab === "decide") {
          const compressed = await compressImageFile(fileList[0], "dish");
          setDecidePhoto(compressed.previewUrl);
          setDecidePromptBubble(
            decideMode === "menu"
              ? "已上传菜单照片，帮我挑高蛋白控油菜"
              : decideMode === "compare"
                ? "已上传货架对比照，哪款更适合今晚"
                : "已拍冰箱食材，按今晚剩额凑一顿",
          );
          decideMutate({ mode: decideMode, image: compressed.file });
        } else if (upload.mode === "label_ocr" && fileList.length === 1) {
          const compressed = await compressImageFile(fileList[0], "label_ocr");
          const displayPhoto = compressed.thumbnailDataUrl || compressed.previewUrl;
          setUserPhoto(displayPhoto);
          setUserPhotoThumb(compressed.thumbnailDataUrl ?? null);
          appendMessage({
            role: "user",
            content: "识别这张包装营养成分表并换算成每 100g 热量",
            photoUrl: displayPhoto,
          });
          ocrMutate({ image: compressed.file });
        } else if (upload.mode === "dish" && fileList.length === 1) {
          const compressed = await compressImageFile(fileList[0], "dish");
          const displayPhoto = compressed.thumbnailDataUrl || compressed.previewUrl;
          setUserPhoto(displayPhoto);
          setUserPhotoThumb(compressed.thumbnailDataUrl ?? null);
          appendMessage({
            role: "user",
            content: "识别这张餐食照片的克重与热量",
            photoUrl: displayPhoto,
          });
          parseMealMutate({ image: compressed.file });
        } else {
          const remainingSlots = Math.max(0, MAX_PENDING_IMAGES - pendingImages.length);
          if (remainingSlots <= 0) {
            showToast(`单次最多附带 ${MAX_PENDING_IMAGES} 张图片`, "amber");
            return;
          }
          const picked = fileList.slice(0, remainingSlots);
          if (fileList.length > remainingSlots) {
            showToast(
              `单次最多附带 ${MAX_PENDING_IMAGES} 张，已为你保留前 ${remainingSlots} 张`,
              "amber",
            );
          }
          const nextItems: PendingImageItem[] = [];
          for (const raw of picked) {
            // 统一使用 label_ocr 高清档位，保证小字营养成分表与餐食照片都能清晰识别
            const compressed = await compressImageFile(raw, "label_ocr");
            nextItems.push({
              id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              file: compressed.file,
              previewUrl: compressed.previewUrl,
              thumbnailDataUrl: compressed.thumbnailDataUrl ?? null,
            });
          }
          setPendingImages((prev) => [...prev, ...nextItems].slice(0, MAX_PENDING_IMAGES));
          setTimeout(() => inputRef.current?.focus(), 40);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "图片处理失败", "amber");
      } finally {
        setCompressing(false);
      }
    },
    [
      appendMessage,
      decideMode,
      decideMutate,
      ocrMutate,
      parseMealMutate,
      pendingImages.length,
      showToast,
    ],
  );

  useEffect(() => {
    if (!isActive || !pendingPhotoUpload) return;
    if (pendingPhotoUpload.nonce === lastPhotoNonceRef.current) return;
    lastPhotoNonceRef.current = pendingPhotoUpload.nonce;
    const upload = pendingPhotoUpload;
    clearPendingPhotoUpload(upload.nonce);
    void processPhotoUpload(upload);
  }, [isActive, pendingPhotoUpload, clearPendingPhotoUpload, processPhotoUpload]);

  const handleComposerSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    const attached = pendingImages.slice(0, MAX_PENDING_IMAGES);
    if (!text && attached.length === 0) return;

    setInputText("");
    setDictationBanner(false);

    if (flow === "decide") {
      if (!text) return;
      setDecidePromptBubble(text);
      decideMutation.mutate({ mode: decideMode, prompt: text });
      return;
    }

    const promptText =
      text ||
      (attached.length > 1
        ? `请识别这 ${attached.length} 张图片里的营养表或餐食，并给出对应预览卡`
        : "帮我识别这张图片里的餐食或营养成分表，并给出对应预览卡");

    const attachedFiles = attached.map((p) => p.file);
    const attachedThumbs = attached.map((p) => p.thumbnailDataUrl || p.previewUrl);
    if (attached.length > 0) {
      setPendingImages([]);
      setUserPhoto(attachedThumbs[0] ?? null);
      setUserPhotoThumb(attached[0].thumbnailDataUrl ?? null);
    } else {
      setUserPhoto(null);
    }

    setAudioTranscript(null);
    appendMessage({
      role: "user",
      content: promptText,
      photoUrl: attachedThumbs[0] ?? null,
      photoUrls: attachedThumbs.length > 1 ? attachedThumbs : undefined,
    });
    await runAgentTurn({
      message: promptText,
      images: attachedFiles.length > 0 ? attachedFiles : undefined,
    });
  };

  const updateItemGrams = (id: string, nextGrams: number) => {
    const currentMult = Math.max(getOilChoiceMultiplier(oilChoice), 0.05);
    setDraftItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (isCookingOilItem(item)) {
          const clamped = Math.max(0, Math.min(150, Math.round(nextGrams)));
          return {
            ...item,
            grams: clamped,
            oilAnchorGrams: clamped / currentMult,
          };
        }
        return { ...item, grams: Math.max(5, Math.min(2000, Math.round(nextGrams))) };
      }),
    );
  };

  const currentRec = decideResult?.recommendations[activeRecIndex];
  const remainingBudget =
    decideResult?.remainingBudget ??
    (today
      ? {
          kcal: Math.max(0, today.remaining.kcal),
          proteinG: Math.max(0, today.remaining.proteinG),
          carbsG: Math.max(0, today.remaining.carbsG),
          fatG: Math.max(0, today.remaining.fatG),
        }
      : isDemo
        ? { kcal: 580, proteinG: 52, carbsG: 60, fatG: 12 }
        : null);

  return (
    <div
      className={`relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pb-[calc(176px+env(safe-area-inset-bottom))] flex flex-col gap-4 ${
        flow === "decide"
          ? "pt-[calc(env(safe-area-inset-top)+124px)]"
          : "pt-[calc(env(safe-area-inset-top)+72px)]"
      }`}
    >
      {/* 1. Fixed Frosted Top Header (keeps 新对话 & 返回今日 reachable at any scroll depth) */}
      <header className="fixed top-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-[430px] px-5 pt-[calc(env(safe-area-inset-top)+14px)] pb-3 bg-[#F3F4F6]/92 backdrop-blur-xl flex flex-col gap-3">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <TouchIconButton
              variant="surface"
              onClick={() => navigate("today")}
              aria-label="返回今日"
            >
              <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
            </TouchIconButton>
            <h1 className="text-[20px] font-bold tracking-tight text-[#111214] leading-none whitespace-nowrap">
              {flow === "decide" ? "此刻吃什么" : "助手"}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Compact dual-flow switch pill */}
            <div className="rounded-full bg-[#E8EAEE] p-0.5 flex items-center">
              <button
                type="button"
                onClick={() => setFlow("log")}
                className={`touch-target rounded-full px-2.5 text-[12px] font-semibold transition-colors whitespace-nowrap ${
                  flow === "log" ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                }`}
              >
                记账
              </button>
              <button
                type="button"
                onClick={() => setFlow("decide")}
                className={`touch-target rounded-full px-2.5 text-[12px] font-semibold transition-colors whitespace-nowrap ${
                  flow === "decide" ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                }`}
              >
                吃什么
              </button>
            </div>

            {flow === "log" &&
              (messages.length > 0 ||
              draftItems.length > 0 ||
              planCommandPreview ||
              actionCards.length > 0 ||
              memorySuggestion ? (
                <TouchPillButton
                  variant="surface"
                  compactVisual
                  disabled={clearHistoryMutation.isPending || streamingChat}
                  onClick={() => clearHistoryMutation.mutate()}
                  aria-label="开启新对话"
                  pillClassName="px-2.5 py-1.5 text-[11px] text-[#525B69] hover:text-[#111214]"
                >
                  <RotateCcw className="w-3 h-3" strokeWidth={2.2} />
                  <span>新对话</span>
                </TouchPillButton>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECEEF2] px-2.5 py-1.5 text-[11px] font-medium text-[#525B69] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                  <span>已载入记忆</span>
                </span>
              ))}
          </div>
        </div>

        {/* 4-Mode Soft Pill Tabs in Decide Flow (compact non-wrapping at 390px) */}
        {flow === "decide" && (
          <div
            className="grid grid-cols-4 gap-1 rounded-full bg-[#E8EAEE] p-1"
            role="tablist"
            aria-label="决策模式"
          >
            {DECIDE_MODES.map((m) => {
              const selected = decideMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setDecideMode(m.id)}
                  className={`touch-target rounded-full px-1 text-[11px] whitespace-nowrap transition-colors ${
                    selected
                      ? "bg-[#111214] font-semibold text-white"
                      : "font-medium text-[#525B69]"
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Photo Mode Quick Picker Popover (in-page uploads only) */}
      {photoMenuOpen && (
        <div
          data-testid="assistant-photo-mode-popover"
          className="rounded-[22px] bg-white p-3 diffuse-shadow grid grid-cols-2 gap-2"
        >
          <button
            type="button"
            onClick={() => {
              setPhotoMenuOpen(false);
              triggerPhotoPicker("dish", "log");
            }}
            className="rounded-2xl bg-[#F3F4F6] px-3 py-2.5 flex items-center gap-2 text-left active:scale-[0.98]"
          >
            <Utensils className="w-4 h-4 text-[#111214] shrink-0" />
            <div>
              <div className="text-[13px] font-bold text-[#111214]">拍饭菜</div>
              <div className="text-[11px] text-[#525B69]">自动估克重与油量</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              setPhotoMenuOpen(false);
              triggerPhotoPicker("label_ocr", "log");
            }}
            className="rounded-2xl bg-[#F3F4F6] px-3 py-2.5 flex items-center gap-2 text-left active:scale-[0.98]"
          >
            <ScanBarcode className="w-4 h-4 text-[#10B981] shrink-0" />
            <div>
              <div className="text-[13px] font-bold text-[#111214]">拍营养表</div>
              <div className="text-[11px] text-[#525B69]">高清换算并建档</div>
            </div>
          </button>
        </div>
      )}

      {dictationBanner && (
        <div
          data-testid="dictation-fallback-banner"
          className="rounded-2xl bg-white px-4 py-2.5 diffuse-shadow text-[12px] font-medium text-[#525B69] flex items-center justify-between"
        >
          <span>{dictationNoticeText}</span>
          <button
            type="button"
            onClick={() => setDictationBanner(false)}
            className="touch-target px-2 text-[11px] font-semibold text-[#111214] ml-2 shrink-0"
          >
            知道了
          </button>
        </div>
      )}

      {flow === "log" ? (
        <>
          {/* Multi-turn scrollable conversation thread */}
          {messages.length > 0 && (
            <div className="flex flex-col gap-3" data-testid="assistant-messages">
              {messages.map((turn) =>
                turn.role === "user" ? (
                  <div key={turn.id} className="flex justify-end">
                    <div className="max-w-[88%] rounded-[22px] rounded-tr-[8px] bg-[#E8EAEE] p-3 flex flex-col gap-2">
                      {turn.photoUrls && turn.photoUrls.length > 1 ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {turn.photoUrls.map((src, idx) => (
                            <img
                              key={`${turn.id}-p-${idx}`}
                              src={src}
                              alt={`已上传图片 ${idx + 1}`}
                              className="w-12 h-12 rounded-[14px] object-cover shrink-0 bg-[#D1D5DB]"
                            />
                          ))}
                        </div>
                      ) : null}
                      <div className="flex items-center gap-3">
                        {(!turn.photoUrls || turn.photoUrls.length <= 1) && turn.photoUrl && (
                          <img
                            src={turn.photoUrl}
                            alt="已上传餐食照片"
                            className="w-12 h-12 rounded-[14px] object-cover shrink-0 bg-[#D1D5DB]"
                          />
                        )}
                        <p className="text-[14px] leading-[1.45] font-medium text-[#111214] text-pretty">
                          {turn.content}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div key={turn.id} className="px-1">
                    <FormattedAssistantText text={turn.content} />
                  </div>
                ),
              )}
            </div>
          )}

          {/* Active streaming / status reply bubble */}
          {(compressing ||
            parseMealMutation.isPending ||
            parseAudioMutation.isPending ||
            planCommandMutation.isPending ||
            ocrMutation.isPending ||
            agentStatus ||
            streamingReply) && (
            <div className="px-1">
              <FormattedAssistantText
                text={
                  compressing
                    ? "正在压缩图片并准备发送…"
                    : parseAudioMutation.isPending
                      ? "正在听写语音…"
                      : agentStatus
                        ? agentStatus
                        : planCommandMutation.isPending
                          ? "正在按你的档案与节奏生成本周排班预览…"
                          : parseMealMutation.isPending || ocrMutation.isPending
                            ? "正在结合你的饮食记忆核对生熟克重与油量…"
                            : streamingReply
                }
                streaming={streamingChat}
              />
            </div>
          )}

          {/* Optional Memory Update Suggestion */}
          {memorySuggestion && (
            <div className="rounded-[22px] bg-white p-4 diffuse-shadow flex items-center justify-between gap-3">
              <div className="text-[12px] text-[#525B69] leading-relaxed">
                <strong className="text-[#111214]">更新饮食记忆：</strong>
                {memorySuggestion}
              </div>
              <TouchPillButton
                variant="solid"
                compactVisual
                onClick={async () => {
                  await api.updateMemory({ summaryText: memorySuggestion });
                  persistDismissedCardId(activeCardHistoryId);
                  setActiveCardHistoryId(null);
                  void queryClient.invalidateQueries({ queryKey: ["memory"] });
                  setMemorySuggestion(null);
                  showToast("已同步至饮食记忆", "success");
                }}
                pillClassName="px-3 py-1.5 text-[11px]"
              >
                记住
              </TouchPillButton>
            </div>
          )}

          {/* Multi-card Hub: scanned nutrition labels, weight logs, saved-meal edits, deletes, remediation, profile, recipes, places, templates */}
          {actionCards.length > 0 && (
            <AssistantActionCards
              entries={actionCards}
              onDismiss={handleDismissActionCard}
              onMarkApplied={handleMarkActionCardApplied}
              onRequestLocation={handleRequestLocationFromCard}
            />
          )}

          {/* Plan Command OR Empty Guide OR Meal Confirmation Action Card */}
          {planCommandPreview && planCommandPreview.changes.length > 0 ? (
            <section
              data-testid="assistant-plan-command-preview"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4"
            >
              {audioTranscript !== null && (
                <div
                  data-testid="audio-transcript-box"
                  className="rounded-2xl bg-[#F3F4F6] p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#525B69] flex items-center gap-1">
                      <Mic className="w-3 h-3 text-[#10B981]" />
                      语音听写原文（可改字重排）
                    </span>
                    <TouchPillButton
                      variant="surface"
                      compactVisual
                      disabled={streamingChat || !audioTranscript.trim()}
                      onClick={() => {
                        const next = audioTranscript.trim();
                        appendMessage({ role: "user", content: next });
                        void runAgentTurn({ message: next });
                      }}
                      pillClassName="px-2.5 py-1 text-[11px]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>改字重排</span>
                    </TouchPillButton>
                  </div>
                  <textarea
                    rows={2}
                    value={audioTranscript}
                    onChange={(e) => setAudioTranscript(e.target.value)}
                    aria-label="语音听写排班原文"
                    className="w-full rounded-xl bg-white px-3 py-2 text-[13px] font-medium text-[#111214] outline-none resize-none"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[17px] font-bold text-[#111214]">
                  {formatPlanHeading(planCommandPreview.weekStartDate, todayDate)}
                </h2>
                <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#047857] tabular-nums">
                  {planCommandPreview.changes.length} 项变更
                </span>
              </div>

              <div className="flex flex-col gap-2">
                {planCommandPreview.changes.map((c) => {
                  const fmtTag = (dt: DayType, ev: ScheduleEventType, buf: number) => {
                    if (ev === "feast") return buf > 0 ? `聚餐留 ${buf} kcal` : "聚餐日";
                    if (ev === "travel") return "出差外勤";
                    return dt === "training" ? "力训日" : "休息日";
                  };
                  return (
                    <div
                      key={c.planDate}
                      className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="text-[13px] font-bold text-[#111214] tabular-nums">
                          {c.planDate.slice(5).replace("-", "/")}{" "}
                          {getChineseWeekdayLabel(c.planDate)}
                        </span>
                        {c.after.note && (
                          <span className="text-[11px] text-[#525B69] truncate">
                            {c.after.note}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold shrink-0">
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-[#525B69]">
                          {fmtTag(c.before.dayType, c.before.eventType, c.before.bufferKcal)}
                        </span>
                        <span className="text-[#8E96A3]">›</span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 ${
                            c.after.eventType === "feast"
                              ? "bg-[#FFFBEB] text-[#B45309]"
                              : "bg-[#111214] text-white"
                          }`}
                        >
                          {fmtTag(c.after.dayType, c.after.eventType, c.after.bufferKcal)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {planCommandPreview.warnings.length > 0 && (
                <div className="rounded-2xl bg-[#FFFBEB] px-3.5 py-2.5 text-[12px] font-medium text-[#B45309] leading-relaxed">
                  {planCommandPreview.warnings.join("；")}
                </div>
              )}

              <div className="flex flex-col gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={
                    applyPlanCommandMutation.isPending || planCommandPreview.changes.length === 0
                  }
                  onClick={() => applyPlanCommandMutation.mutate()}
                  className="w-full h-[50px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  {applyPlanCommandMutation.isPending ? "正在写入周计划…" : "确认应用排班"}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (planCommandPreview.weekStartDate) {
                        setPlanWeekStart(planCommandPreview.weekStartDate);
                      }
                      navigate("plan");
                    }}
                    className="h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold"
                  >
                    去周计划细调
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      persistDismissedCardId(activeCardHistoryId);
                      setActiveCardHistoryId(null);
                      setPlanCommandPreview(null);
                      setAudioTranscript(null);
                    }}
                    className="h-[44px] rounded-2xl bg-[#F3F4F6] text-[#525B69] text-[13px] font-semibold"
                  >
                    取消
                  </button>
                </div>
              </div>
            </section>
          ) : messages.length === 0 &&
            draftItems.length === 0 &&
            actionCards.length === 0 &&
            !streamingChat &&
            !streamingReply ? (
            <section className="rounded-[26px] bg-white p-6 diffuse-shadow flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <h2 className="text-[18px] font-bold text-[#111214]">一句话或几张图搞定全站</h2>
                <p className="text-[13px] leading-relaxed text-[#525B69]">
                  一次可发 1–4
                  张饭菜或营养表照片，也能直接说记体重、改旧餐、排下周计划、吃超补救或附近找店，确认后再落库。
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => triggerPhotoPicker("agent_multi", "log")}
                  className="h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold flex items-center justify-center gap-1.5"
                >
                  <Camera className="w-4 h-4" />
                  <span>拍饭菜/多图</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerPhotoPicker("label_ocr", "log")}
                  className="h-[46px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold flex items-center justify-center gap-1.5"
                >
                  <ScanBarcode className="w-4 h-4" />
                  <span>拍营养表</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {QUICK_CAPABILITY_CHIPS.map((chip) => (
                  <TouchPillButton
                    key={chip.label}
                    variant="soft"
                    compactVisual
                    onClick={() => {
                      appendMessage({ role: "user", content: chip.prompt });
                      void runAgentTurn({ message: chip.prompt, deepThink: chip.deepThink });
                    }}
                    pillClassName="px-3 py-1.5 text-[12px] font-medium hover:bg-[#E8EAEE]"
                  >
                    {chip.label}
                  </TouchPillButton>
                ))}
              </div>
            </section>
          ) : draftItems.length === 0 ? null : (
            <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
              {/* Editable Voice Transcript Strip (when meal came from voice parse-audio) */}
              {audioTranscript !== null && (
                <div
                  data-testid="audio-transcript-box"
                  className="rounded-2xl bg-[#F3F4F6] p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#525B69] flex items-center gap-1">
                      <Mic className="w-3 h-3 text-[#10B981]" />
                      语音听写原文（可改字重算）
                    </span>
                    <TouchPillButton
                      variant="surface"
                      compactVisual
                      disabled={streamingChat || !audioTranscript.trim()}
                      onClick={() => {
                        const next = audioTranscript.trim();
                        appendMessage({ role: "user", content: next });
                        void runAgentTurn({ message: next });
                      }}
                      pillClassName="px-2.5 py-1 text-[11px]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>改字重算</span>
                    </TouchPillButton>
                  </div>
                  <textarea
                    rows={2}
                    aria-label="语音听写原文"
                    value={audioTranscript}
                    onChange={(e) => setAudioTranscript(e.target.value)}
                    className="w-full bg-transparent text-[13px] leading-[1.45] font-semibold text-[#111214] outline-none resize-none"
                  />
                </div>
              )}

              {/* Meal slot & date quick selector inside confirmation card */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="grid grid-cols-4 gap-0.5 rounded-xl bg-[#F3F4F6] p-0.5 flex-1">
                  {MEAL_SLOTS_UI.map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => setMealSlot(slot)}
                      className={`touch-target rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        mealSlot === slot ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                      }`}
                    >
                      {formatMealSlotLabel(slot)}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-0.5 rounded-xl bg-[#F3F4F6] p-0.5 shrink-0">
                  {[
                    { label: "今天", value: todayDate },
                    { label: "昨天", value: shiftIsoDate(todayDate, -1) },
                  ].map((d) => (
                    <button
                      key={d.value}
                      type="button"
                      onClick={() => setDraftLogDate(d.value)}
                      className={`touch-target rounded-lg px-2 text-[11px] font-semibold whitespace-nowrap ${
                        draftLogDate === d.value
                          ? "bg-white text-[#111214] shadow-xs"
                          : "text-[#525B69]"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Top Summary */}
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <span
                    data-testid="draft-total-kcal"
                    className="text-[28px] font-extrabold tracking-tight text-[#111214] tabular-nums leading-none"
                  >
                    {formatNumber(computed.totalKcal)}
                  </span>
                  <span className="text-[13px] font-semibold text-[#525B69]">kcal</span>
                </div>

                <div className="flex items-center gap-2.5 text-[12px] font-medium text-[#525B69] tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                    蛋白 {computed.proteinG}g
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                    碳水 {computed.carbsG}g
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                    <span>
                      脂肪 <span data-testid="draft-fat-grams">{computed.fatG}</span>g
                    </span>
                  </span>
                </div>
              </div>

              {/* Clean Spacious Ingredient Rows with Per-Item Macro Breakdown & Editable Gram Pills */}
              <div className="flex flex-col gap-2.5 pt-0.5">
                {computed.items.map((item) => {
                  const isEditing = editingItemId === item.id;
                  const oilItem = isCookingOilItem(item);
                  const stepG = oilItem ? 5 : 10;
                  return (
                    <div
                      key={item.id}
                      data-testid="draft-item-row"
                      className={`flex ${isEditing ? "flex-col gap-2" : "items-center justify-between gap-2"} py-1`}
                    >
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-medium text-[#111214] truncate">
                            {item.name}
                          </span>
                          {oilItem && (
                            <span className="rounded-full bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309] shrink-0">
                              烹调油
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-medium text-[#525B69] tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-semibold text-[#111214]">
                            {Math.round(item.kcal)} kcal
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />蛋{" "}
                            {item.proteinG}g
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />碳{" "}
                            {item.carbsG}g
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />脂 {item.fatG}
                            g
                          </span>
                          {item.absorbedOilG > 0 && (
                            <span className="text-[#B45309]">含油 {item.absorbedOilG}g</span>
                          )}
                        </div>
                      </div>

                      {isEditing ? (
                        <div className="flex items-center justify-end gap-1.5 shrink-0">
                          <TouchIconButton
                            variant="muted"
                            visualSize="sm"
                            aria-label={`减少${item.name}`}
                            onClick={() => updateItemGrams(item.id, item.grams - stepG)}
                          >
                            <Minus className="w-4 h-4 text-[#111214]" />
                          </TouchIconButton>
                          <input
                            type="number"
                            min={oilItem ? 0 : 5}
                            max={oilItem ? 150 : 2000}
                            value={item.grams}
                            onChange={(e) => updateItemGrams(item.id, Number(e.target.value) || 0)}
                            aria-label={`${item.name}克重`}
                            className="touch-target w-16 rounded-full bg-[#F3F4F6] text-center text-[14px] font-bold text-[#111214] tabular-nums outline-none"
                          />
                          <TouchIconButton
                            variant="muted"
                            visualSize="sm"
                            aria-label={`增加${item.name}`}
                            onClick={() => updateItemGrams(item.id, item.grams + stepG)}
                          >
                            <Plus className="w-4 h-4 text-[#111214]" />
                          </TouchIconButton>
                          <TouchPillButton
                            variant="solid"
                            compactVisual
                            onClick={() => setEditingItemId(null)}
                            pillClassName="px-3 py-1.5 text-[12px]"
                          >
                            好
                          </TouchPillButton>
                        </div>
                      ) : (
                        <TouchPillButton
                          variant="soft"
                          compactVisual
                          onClick={() => setEditingItemId(item.id)}
                          aria-label={`调整${item.name}克重`}
                          pillClassName="px-3 py-1.5 text-[13px] tabular-nums"
                        >
                          {item.grams}g
                        </TouchPillButton>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Interactive 4-Segment Pill Oil Selector */}
              <div className="flex flex-col gap-2 pt-1">
                <TouchSegmentGroup
                  className="grid grid-cols-4 gap-1.5"
                  role="group"
                  aria-label="烹调油用量"
                >
                  {OIL_SEGMENTS.map((seg) => {
                    const active = oilChoice === seg.id;
                    return (
                      <TouchSegmentButton
                        key={seg.id}
                        active={active}
                        tone={seg.id === "heavy" ? "amber" : "default"}
                        aria-pressed={active}
                        onClick={() => setOilChoice(seg.id)}
                      >
                        {seg.label}
                      </TouchSegmentButton>
                    );
                  })}
                </TouchSegmentGroup>
                <span
                  data-testid="oil-note"
                  className="text-[12px] font-medium text-[#525B69] tabular-nums px-1"
                >
                  {formatOilNote(oilChoice, computed.absorbedOilG, computed.oilKcal)}
                </span>
              </div>

              {/* Progressive Disclosure (Jargon strictly tucked inside!) */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowProvenance((v) => !v)}
                  className="touch-target-h w-full text-left text-[12px] font-medium text-[#525B69] flex items-center justify-between"
                >
                  <span>
                    {showProvenance ? "收起生熟折算与成分依据" : "查看生熟折算与成分依据"}
                  </span>
                  {showProvenance ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
                {showProvenance && (
                  <div className="mt-2 rounded-2xl bg-[#F3F4F6] p-3 text-[12px] leading-relaxed text-[#525B69] tabular-nums flex flex-col gap-1.5">
                    <p>{provenanceNote}</p>
                    <div className="pt-1 flex flex-col gap-1 text-[11px] text-[#8E96A3]">
                      {computed.items.map((item) => (
                        <div key={item.id}>
                          {item.name}：{formatFoodStateLabel(item.state)} {item.grams}g（生重折算{" "}
                          {item.rawEquivG}g · 吸油 {item.absorbedOilG}g）·{" "}
                          {item.sourceLabel || "权威库"}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Card Footer CTAs */}
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={confirmMealMutation.isPending}
                  onClick={() => confirmMealMutation.mutate()}
                  className="w-full h-[50px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  {confirmMealMutation.isPending
                    ? "正在记入…"
                    : `确认记入${draftLogDate === shiftIsoDate(todayDate, -1) ? "昨天" : ""}${formatMealSlotLabel(mealSlot)}`}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setInputText("米饭改少一点，只吃了 100 克");
                      inputRef.current?.focus();
                    }}
                    className="h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold active:scale-[0.99] transition-transform"
                  >
                    口语修改
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      persistDismissedCardId(activeCardHistoryId);
                      setActiveCardHistoryId(null);
                      setDraftItems([]);
                      setDraftTitle("");
                      setUserPhoto(null);
                      setUserPhotoThumb(null);
                      setAudioTranscript(null);
                      setProvenanceNote("");
                      setShowProvenance(false);
                    }}
                    className="h-[44px] rounded-2xl bg-[#F3F4F6] text-[#525B69] text-[13px] font-semibold"
                  >
                    取消
                  </button>
                </div>
              </div>
            </section>
          )}
          <div ref={bottomAnchorRef} />
        </>
      ) : (
        /* Flow 2: 此刻吃什么 (Decide) */
        <>
          {/* Compact Borderless White Pill Strip: Remaining Budget */}
          <div className="rounded-full bg-white px-4 py-2.5 diffuse-shadow flex items-center justify-center">
            {remainingBudget ? (
              <span className="text-[12px] font-semibold text-[#525B69] tabular-nums">
                此刻剩余{" "}
                <span className="text-[#111214] font-bold">
                  {formatNumber(remainingBudget.kcal)} kcal
                </span>{" "}
                · 蛋白 {remainingBudget.proteinG}g · 碳水 {remainingBudget.carbsG}g · 脂肪{" "}
                {remainingBudget.fatG}g
              </span>
            ) : (
              <span className="text-[12px] font-medium text-[#525B69]">正在读取今日剩余额度…</span>
            )}
          </div>

          {/* Nearby Places Mode OR Standard Decide Modes */}
          {decideMode === "nearby" ? (
            <NearbyPlacesPanel />
          ) : (
            <>
              {/* User Bubble with Rounded Fridge Photo */}
              {(decidePromptBubble || decidePhoto) && (
                <div className="flex justify-end">
                  <div className="max-w-[88%] rounded-[22px] rounded-tr-[8px] bg-[#E8EAEE] p-3 flex items-center gap-3">
                    {decidePhoto && (
                      <img
                        src={decidePhoto}
                        alt="冰箱食材照片"
                        className="w-12 h-12 rounded-[14px] object-cover shrink-0 bg-[#D1D5DB]"
                      />
                    )}
                    <p className="text-[14px] leading-[1.45] font-medium text-[#111214] text-pretty">
                      {decidePromptBubble}
                    </p>
                  </div>
                </div>
              )}

              {/* Concise 2-Line AI Reply */}
              {(decideMutation.isPending || decideResult?.reply) && (
                <div className="px-1">
                  <p className="text-[14px] leading-[1.55] font-normal text-[#525B69] text-pretty">
                    {decideMutation.isPending
                      ? "正在按今晚剩余热量与蛋白缺口组合最优方案…"
                      : decideResult?.reply}
                  </p>
                </div>
              )}

              {/* Borderless Pure-White 26px Squircle Recipe Decision Card or Live Empty Guide */}
              {!currentRec && !decideMutation.isPending && (
                <section className="rounded-[26px] bg-white p-6 diffuse-shadow flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <h2 className="text-[18px] font-bold text-[#111214]">
                      {decideMode === "fridge"
                        ? "按冰箱现有食材凑一顿"
                        : decideMode === "menu"
                          ? "拍外卖或堂食菜单帮你挑"
                          : "拍两款商品标签对比"}
                    </h2>
                    <p className="text-[13px] leading-relaxed text-[#525B69]">
                      结合今日剩余热量与蛋白缺口，给出不超预算的高蛋白搭配建议。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => decideMutation.mutate({ mode: decideMode })}
                    className="w-full h-[48px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                  >
                    按当前剩额直接推荐
                  </button>
                </section>
              )}

              {currentRec && (
                <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[18px] font-bold text-[#111214] tracking-tight">
                      {currentRec.title}
                    </h2>
                    <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[12px] font-semibold text-[#047857] tabular-nums shrink-0">
                      {formatNumber(currentRec.kcal)} kcal · 蛋白 {Math.round(currentRec.proteinG)}g
                    </span>
                  </div>

                  <ul className="flex flex-col gap-2 text-[14px] text-[#111214] tabular-nums">
                    {currentRec.items.map((item, idx) => (
                      <li
                        key={`${item.name}-${idx}`}
                        className="flex items-center justify-between gap-3"
                      >
                        <span className="font-medium">{item.name}</span>
                        <span
                          className={`font-semibold ${
                            item.highlight ? "text-[#047857]" : "text-[#525B69]"
                          }`}
                        >
                          {item.amountLabel}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {/* Soft Subtle Tip Row */}
                  <div className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex items-start gap-2">
                    <Sparkles
                      className="w-4 h-4 text-[#047857] shrink-0 mt-0.5"
                      strokeWidth={2.1}
                    />
                    <p className="text-[12px] leading-relaxed font-medium text-[#525B69] text-pretty">
                      {currentRec.reason}
                    </p>
                  </div>

                  {/* Card Footer Buttons */}
                  <div className="grid grid-cols-5 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={scheduleDecisionMutation.isPending}
                      onClick={() => scheduleDecisionMutation.mutate()}
                      className="col-span-3 h-[48px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                    >
                      {scheduleDecisionMutation.isPending ? "排入中…" : "排入今晚"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const list = decideResult?.recommendations ?? [];
                        if (list.length > 1) {
                          setActiveRecIndex((i) => (i + 1) % list.length);
                        } else {
                          decideMutation.mutate({ mode: decideMode, prompt: "换一个方案" });
                        }
                      }}
                      className="col-span-2 h-[48px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold active:scale-[0.99] transition-transform"
                    >
                      换一个
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}

      {/* Single Floating Frosted-White Chat Composer Capsule with Safe-Area Fade Guard */}
      {!(flow === "decide" && decideMode === "nearby") && (
        <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[430px] px-5 pt-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 bg-gradient-to-t from-[#F3F4F6] from-55% via-[#F3F4F6]/96 via-80% to-transparent pointer-events-none flex flex-col gap-2">
          {flow === "log" && pendingImages.length > 0 && (
            <div
              data-testid="pending-images-tray"
              className="pointer-events-auto flex items-center gap-2 px-1 overflow-x-auto"
            >
              {pendingImages.map((img) => (
                <div key={img.id} className="relative shrink-0">
                  <img
                    src={img.thumbnailDataUrl || img.previewUrl}
                    alt="待发送图片"
                    className="w-14 h-14 rounded-2xl object-cover bg-[#D1D5DB] diffuse-shadow"
                  />
                  <button
                    type="button"
                    aria-label="移除待发送图片"
                    onClick={() =>
                      setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                    }
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111214] text-white flex items-center justify-center shadow-sm"
                  >
                    <X className="w-3 h-3" strokeWidth={2.5} />
                  </button>
                </div>
              ))}
              {pendingImages.length < MAX_PENDING_IMAGES && (
                <button
                  type="button"
                  aria-label="继续添加图片"
                  onClick={() => triggerPhotoPicker("agent_multi", "log")}
                  className="w-14 h-14 rounded-2xl bg-white/90 diffuse-shadow flex items-center justify-center text-[#525B69] shrink-0 active:scale-95 transition-transform"
                >
                  <Plus className="w-5 h-5" />
                </button>
              )}
            </div>
          )}

          <div className="pointer-events-auto">
            {recording ? (
              <div
                data-testid="audio-recording-bar"
                className="glass-composer h-[58px] rounded-full px-1.5 flex items-center justify-between gap-2"
              >
                <TouchIconButton
                  variant="muted"
                  visualSize="sm"
                  onClick={() => stopRecording(true)}
                  aria-label="取消录音"
                >
                  <X className="w-4 h-4" />
                </TouchIconButton>

                <div className="flex-1 flex items-center justify-center gap-2.5 min-w-0">
                  <span className="flex items-center gap-1" aria-hidden="true">
                    <span className="w-1 h-2.5 rounded-full bg-[#10B981] animate-pulse" />
                    <span className="w-1 h-4 rounded-full bg-[#111214] animate-pulse" />
                    <span className="w-1 h-3 rounded-full bg-[#10B981] animate-pulse" />
                    <span className="w-1 h-4 rounded-full bg-[#111214] animate-pulse" />
                    <span className="w-1 h-2 rounded-full bg-[#10B981] animate-pulse" />
                  </span>
                  <span className="text-[13px] font-semibold text-[#111214] tabular-nums">
                    {formatRecordingClock(recordingSec)} / 00:30
                  </span>
                </div>

                <TouchPillButton
                  variant="solid"
                  onClick={() => stopRecording(false)}
                  aria-label="完成录音并识别"
                  className="px-3.5"
                >
                  <Square className="w-3 h-3 fill-white" />
                  <span>识别</span>
                </TouchPillButton>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleComposerSend(e)}
                className="glass-composer h-[58px] rounded-full px-1.5 flex items-center gap-0.5"
              >
                <TouchIconButton
                  variant="ghost"
                  visualSize="sm"
                  onClick={() =>
                    triggerPhotoPicker(flow === "decide" ? "dish" : "agent_multi", flow)
                  }
                  aria-label="拍照或识图"
                >
                  <Camera className="w-[19px] h-[19px]" strokeWidth={1.9} />
                </TouchIconButton>

                {flow === "log" && (
                  <>
                    <TouchIconButton
                      variant="ghost"
                      visualSize="sm"
                      onPointerDown={() => {
                        pointerDownAtRef.current = Date.now();
                        pointerStartedRecordingRef.current = true;
                        if (!recording) void startRecording();
                      }}
                      onClick={() => {
                        // Keyboard accessibility fallback (pointerDown won't fire on keyboard Enter/Space)
                        if (Date.now() - pointerDownAtRef.current > 600) {
                          pointerStartedRecordingRef.current = false;
                          if (recording) {
                            stopRecording(false);
                          } else {
                            void startRecording();
                          }
                        }
                      }}
                      aria-label="按住或点击说话记餐"
                      className="touch-none select-none"
                    >
                      <Mic className="w-[18px] h-[18px]" strokeWidth={1.9} />
                    </TouchIconButton>

                    <TouchIconButton
                      variant={deepThinkEnabled ? "solid" : "ghost"}
                      visualSize="sm"
                      data-testid="deep-think-toggle"
                      aria-pressed={deepThinkEnabled}
                      aria-label={deepThinkEnabled ? "已开启深度思考，点击关闭" : "开启深度思考"}
                      title={deepThinkEnabled ? "深度思考已开启" : "按需开启深度思考"}
                      onClick={() => setDeepThinkEnabled((v) => !v)}
                    >
                      <Brain className="w-[17px] h-[17px]" strokeWidth={1.9} />
                    </TouchIconButton>
                  </>
                )}

                <input
                  ref={inputRef}
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder={
                    flow === "decide"
                      ? "换食材或口味要求，例如不想吃面…"
                      : pendingImages.length > 0
                        ? "说说吃了多少，或直接发送…"
                        : deepThinkEnabled
                          ? "深度思考：问策略或定目标…"
                          : "记餐、记体重、改计划…"
                  }
                  className="touch-target-h flex-1 bg-transparent border-0 px-1 text-[14px] text-[#111214] placeholder-[#525B69] focus:outline-none min-w-[44px]"
                />

                <TouchIconButton type="submit" variant="solid" aria-label="发送">
                  <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.3} />
                </TouchIconButton>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
