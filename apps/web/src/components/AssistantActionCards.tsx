import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  MapPin,
  Minus,
  Plus,
  Scale,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../state/AppContext";
import { formatMealSlotLabel, formatNumber, goalLabel, inferCurrentMealSlot } from "../lib/format";
import { getChineseWeekdayLabel } from "../lib/weekUtils";
import { estimatePreviewTargets, type ActivityLevel } from "../lib/targetPreview";
import type {
  AssistantChatCardEvent,
  BudgetRecommendationOption,
  MealItemRecord,
  MealSlot,
  OcrLabelResponse,
  RemediationOptionCode,
} from "../api/types";

export interface ActionCardEntry {
  id: string;
  historyId?: string | null;
  card: AssistantChatCardEvent;
  status?: "pending" | "applied";
}

interface AssistantActionCardsProps {
  entries: ActionCardEntry[];
  onDismiss: (id: string, historyId?: string | null) => void;
  onMarkApplied: (id: string, historyId?: string | null) => void;
  onRequestLocation?: () => void;
}

function DoneBadge({ label }: { label: string }) {
  return (
    <div className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-3 py-1.5 text-[12px] font-bold text-[#047857]">
      <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
      <span>{label}</span>
    </div>
  );
}

const LABEL_SERVING_UNITS = ["片", "盒", "瓶", "袋", "个", "根", "勺", "杯", "罐", "份"] as const;

export function AssistantActionCards({
  entries,
  onDismiss,
  onMarkApplied,
  onRequestLocation,
}: AssistantActionCardsProps) {
  const { api, selectedDate, setPlanWeekStart, navigate, showToast } = useApp();
  const queryClient = useQueryClient();
  const [selectedRemMap, setSelectedRemMap] = useState<Record<string, RemediationOptionCode>>({});
  const [labelSpecMap, setLabelSpecMap] = useState<Record<string, { unit: string; sizeG: string }>>(
    {},
  );
  const [tdeeDrafts, setTdeeDrafts] = useState<Record<string, string>>({});
  const [showBreakdownMap, setShowBreakdownMap] = useState<Record<string, boolean>>({});

  const getLabelSpec = (entryId: string, p: OcrLabelResponse["preview"]) => {
    if (labelSpecMap[entryId]) return labelSpecMap[entryId];
    const inferredUnit =
      p.servingUnit ||
      (/牛乳|牛奶|鲜奶|豆浆|酸奶|饮料|茶|咖啡/.test(p.name)
        ? "盒"
        : /吐司|面包/.test(p.name)
          ? "片"
          : "份");
    const inferredSize =
      p.servingUnitG && p.servingUnitG > 0
        ? String(p.servingUnitG)
        : p.servingSizeG && p.servingSizeG >= 10 && Math.abs(p.servingSizeG - 100) > 0.1
          ? String(p.servingSizeG)
          : inferredUnit !== "片" && p.netContentG && p.netContentG <= 1000
            ? String(p.netContentG)
            : "";
    return { unit: inferredUnit, sizeG: inferredSize };
  };

  const saveLabelMutation = useMutation({
    mutationFn: ({
      entry,
      payload,
      servingUnit,
      servingSizeG,
    }: {
      entry: ActionCardEntry;
      payload: OcrLabelResponse["preview"];
      servingUnit?: string;
      servingSizeG?: number;
    }) =>
      api
        .addTeamFood({
          name: payload.name,
          brand: payload.brand,
          barcode: payload.barcode,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1,
          porosityClass: "none",
          servingUnit: servingUnit || payload.servingUnit || "份",
          servingSizeG:
            servingSizeG && servingSizeG > 0 ? servingSizeG : payload.servingUnitG || 100,
          packageNetG: payload.netContentG ?? null,
          servingNote: payload.netContentNote ?? null,
          kcalPer100g: payload.per100g.kcal,
          proteinPer100g: payload.per100g.proteinG,
          carbsPer100g: payload.per100g.carbsG,
          fatPer100g: payload.per100g.fatG,
        })
        .then((food) => ({ entry, food })),
    onSuccess: ({ entry, food }) => {
      void queryClient.invalidateQueries({ queryKey: ["foods-search"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-list"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-count"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast(`已收录「${food.name}」至扫码食物库`, "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "收录失败", "amber"),
  });

  const updateTeamFoodMutation = useMutation({
    mutationFn: ({
      entry,
      foodId,
      patch,
    }: {
      entry: ActionCardEntry;
      foodId: string;
      patch: Extract<
        AssistantChatCardEvent,
        { type: "team_food_update_preview" }
      >["payload"]["patch"];
    }) => api.updateTeamFood(foodId, patch).then((food) => ({ entry, food })),
    onSuccess: ({ entry, food }) => {
      void queryClient.invalidateQueries({ queryKey: ["team-foods-list"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-count"] });
      void queryClient.invalidateQueries({ queryKey: ["foods-search"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast(`已更新「${food.name}」规格`, "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "更新规格失败", "amber"),
  });

  const deleteTeamFoodMutation = useMutation({
    mutationFn: ({ entry, foodId }: { entry: ActionCardEntry; foodId: string }) =>
      api.deleteTeamFood(foodId).then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["team-foods-list"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-count"] });
      void queryClient.invalidateQueries({ queryKey: ["foods-search"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("已从扫码食物库删除");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "删除失败", "amber"),
  });

  const savePlaceDishMutation = useMutation({
    mutationFn: ({
      entry,
      payload,
    }: {
      entry: ActionCardEntry;
      payload: Extract<AssistantChatCardEvent, { type: "place_dish_save_preview" }>["payload"];
    }) =>
      api
        .addPlaceDish(payload.poiId, {
          ...payload.dish,
          place: { name: payload.placeName },
        })
        .then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("已存入好店白名单", "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "保存菜品失败", "amber"),
  });

  const weightMutation = useMutation({
    mutationFn: ({
      entry,
      payload,
    }: {
      entry: ActionCardEntry;
      payload: Extract<AssistantChatCardEvent, { type: "weight_log_preview" }>["payload"];
    }) =>
      api
        .logWeight({
          weightKg: payload.weightKg,
          date: payload.date || selectedDate,
          bodyFatPct: payload.bodyFatPct ?? undefined,
        })
        .then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("体重已记入，20 日趋势已更新", "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "记入体重失败", "amber"),
  });

  const savedMealEditMutation = useMutation({
    mutationFn: ({
      entry,
      mealId,
      patchPayload,
    }: {
      entry: ActionCardEntry;
      mealId: string;
      patchPayload: {
        title?: string;
        mealSlot?: MealSlot;
        oilTier?: "light" | "normal" | "heavy";
        rinsed?: boolean;
        items?: MealItemRecord[];
      };
    }) => api.updateMeal(mealId, patchPayload).then((meal) => ({ entry, meal })),
    onSuccess: ({ entry, meal }) => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast(`已更新「${meal.title}」`, "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "修改失败", "amber"),
  });

  const deleteMealMutation = useMutation({
    mutationFn: ({ entry, mealId }: { entry: ActionCardEntry; mealId: string }) =>
      api.deleteMeal(mealId).then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("已删除该条餐食记录");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "删除失败", "amber"),
  });

  const remediationMutation = useMutation({
    mutationFn: ({
      entry,
      optionCode,
      triggerDate,
      excessKcal,
      spreadDays,
    }: {
      entry: ActionCardEntry;
      optionCode: RemediationOptionCode;
      triggerDate?: string;
      excessKcal?: number;
      spreadDays?: number;
    }) =>
      api
        .applyRemediation({
          date: triggerDate || selectedDate,
          optionCode,
          excessKcal,
          spreadDays: spreadDays ?? 3,
        })
        .then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("已应用安全恢复方案", "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "应用方案失败", "amber"),
  });

  const profileUpdateMutation = useMutation({
    mutationFn: ({
      entry,
      patch,
    }: {
      entry: ActionCardEntry;
      patch: Extract<
        AssistantChatCardEvent,
        { type: "profile_update_preview" }
      >["payload"]["patch"];
    }) => api.updateProfile(patch).then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("个人档案与目标已更新", "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "更新档案失败", "amber"),
  });

  const saveRecipesMutation = useMutation({
    mutationFn: ({
      entry,
      plan,
    }: {
      entry: ActionCardEntry;
      plan: Extract<AssistantChatCardEvent, { type: "weekly_recipes_preview" }>["payload"];
    }) =>
      api
        .saveMealPlan({
          weekStartDate: plan.weekStartDate,
          title: plan.title,
          summary: plan.summary ?? null,
          preferences: plan.preferences,
          days: plan.days,
          groceryList: plan.groceryList,
        })
        .then(() => ({ entry, weekStartDate: plan.weekStartDate })),
    onSuccess: ({ entry, weekStartDate }) => {
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      setPlanWeekStart(weekStartDate);
      onMarkApplied(entry.id, entry.historyId);
      showToast("已保存食谱与毛重采买清单", "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "保存食谱失败", "amber"),
  });

  const saveTemplateMutation = useMutation({
    mutationFn: ({
      entry,
      payload,
    }: {
      entry: ActionCardEntry;
      payload: Extract<AssistantChatCardEvent, { type: "template_save_preview" }>["payload"];
    }) => api.createTemplate(payload).then(() => entry),
    onSuccess: (entry) => {
      void queryClient.invalidateQueries({ queryKey: ["templates"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast("已存为常吃模板", "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "保存模板失败", "amber"),
  });

  const quickLogPlaceDishMutation = useMutation({
    mutationFn: ({ poiId, dishId }: { poiId: string; dishId: string }) =>
      api.logPlaceDish(poiId, dishId, {
        logDate: selectedDate,
        mealSlot: inferCurrentMealSlot(),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      showToast(`已复点记入「${res.meal.title}」`, "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "复点失败", "amber"),
  });

  const logBudgetOptionMutation = useMutation({
    mutationFn: ({
      entry,
      option,
    }: {
      entry: ActionCardEntry;
      option: BudgetRecommendationOption;
    }) => api.createMeal(option.mealPayload).then(() => ({ entry, option })),
    onSuccess: ({ entry, option }) => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      onMarkApplied(entry.id, entry.historyId);
      showToast(`已记入「${option.title}」`, "success");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "记入失败", "amber"),
  });

  if (entries.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {entries.map((entry) => {
        const { card, status } = entry;
        const applied = status === "applied";

        if (card.type === "budget_recommendation_card") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              data-testid="budget-recommendation-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#111214] shrink-0" />
                    <h2 className="text-[16px] font-bold text-[#111214]">余量补餐推荐</h2>
                  </div>
                  <p className="text-[12px] text-[#525B69] mt-0.5 tabular-nums">
                    剩余 {Math.round(p.remaining.kcal)} kcal · 蛋白 {p.remaining.proteinG}g
                    {p.fatTight ? " · 脂肪已满" : ""}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="关闭补餐推荐卡"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {p.options.length === 0 ? (
                <div className="rounded-2xl bg-[#F7F8FA] px-4 py-3 text-[13px] text-[#525B69] leading-relaxed">
                  {p.note || "今日热量与蛋白余量已基本达标，不必额外加餐。"}
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {p.options.map((opt) => (
                    <div
                      key={opt.id}
                      className={`rounded-2xl bg-[#F7F8FA] p-3.5 flex flex-col gap-2.5 ${
                        opt.recommended ? "ring-1 ring-[#111214]/15" : ""
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-bold text-[#111214] truncate">
                            {opt.label} · {opt.title}
                          </span>
                          {opt.recommended ? (
                            <span className="shrink-0 rounded-full bg-[#111214] px-2 py-0.5 text-[10px] font-semibold text-white">
                              推荐
                            </span>
                          ) : null}
                        </div>
                        <span className="shrink-0 text-[15px] font-bold text-[#111214] tabular-nums">
                          {Math.round(opt.totals.kcal)} kcal
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-[12px] text-[#525B69] tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                          蛋白 {opt.totals.proteinG}g
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                          碳水 {opt.totals.carbsG}g
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                          脂肪 {opt.totals.fatG}g
                        </span>
                      </div>

                      <div className="flex flex-col gap-1 border-t border-[#E6E9EF] pt-2">
                        {opt.displayItems.map((it, idx) => (
                          <div
                            key={`${opt.id}-${idx}`}
                            className="flex items-center justify-between gap-2 text-[13px]"
                          >
                            <span className="text-[#111214] truncate">{it.name}</span>
                            <span className="shrink-0 font-semibold text-[#111214] tabular-nums">
                              {it.unitLabel}
                            </span>
                          </div>
                        ))}
                      </div>

                      <p className="text-[12px] text-[#525B69] leading-snug">{opt.rationale}</p>

                      {!applied ? (
                        <button
                          type="button"
                          data-testid={`budget-option-btn-${opt.id}`}
                          disabled={logBudgetOptionMutation.isPending}
                          onClick={() => logBudgetOptionMutation.mutate({ entry, option: opt })}
                          className={`w-full h-[42px] rounded-2xl text-[14px] font-semibold transition-opacity disabled:opacity-60 ${
                            opt.recommended || p.options.length === 1
                              ? "bg-[#111214] text-white"
                              : "bg-white text-[#111214] border border-[#DCE0E8]"
                          }`}
                        >
                          {logBudgetOptionMutation.isPending ? "记入中…" : "选这顿记入"}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}

              {applied ? <DoneBadge label="已按推荐记入今日餐次" /> : null}

              {p.excludedItems && p.excludedItems.length > 0 ? (
                <p className="text-[11px] text-[#6B7280] leading-snug">
                  已自动避开：
                  {p.excludedItems
                    .map((ex) => `${ex.brand ? `${ex.brand}·` : ""}${ex.name}（${ex.reason}）`)
                    .join("；")}
                </p>
              ) : null}
            </section>
          );
        }

        if (card.type === "food_label_preview" || card.type === "ocr_label_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              data-testid="food-label-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-[17px] font-bold text-[#111214] truncate">{p.name}</h2>
                  <p className="text-[12px] font-medium text-[#525B69] mt-0.5 tabular-nums">
                    {p.brand ? `${p.brand} · ` : ""}每 100g 营养成分
                    {p.netContentG ? ` · 净含量约 ${p.netContentG}g/ml` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {p.convertedFromKj && (
                    <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#047857]">
                      kJ已转kcal
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label="收起标签卡片"
                    onClick={() => onDismiss(entry.id, entry.historyId)}
                    className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 rounded-2xl bg-[#F3F4F6] p-3 text-center tabular-nums">
                <div>
                  <div className="text-[11px] text-[#525B69]">热量</div>
                  <div className="text-[16px] font-extrabold text-[#111214]">
                    {Math.round(p.per100g.kcal)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#525B69]">蛋白</div>
                  <div className="text-[16px] font-extrabold text-[#10B981]">
                    {p.per100g.proteinG}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#525B69]">碳水</div>
                  <div className="text-[16px] font-extrabold text-[#F59E0B]">
                    {p.per100g.carbsG}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#525B69]">脂肪</div>
                  <div className="text-[16px] font-extrabold text-[#6366F1]">{p.per100g.fatG}g</div>
                </div>
              </div>

              {p.blocked ? (
                <div className="rounded-2xl bg-[#FEF7EC] p-3 text-[12px] font-medium text-[#92400E]">
                  {p.blockReason || "营养成分表数值偏差较大，建议重新对焦拍摄。"}
                </div>
              ) : applied ? (
                <DoneBadge label="已收录至扫码食物库" />
              ) : (
                (() => {
                  const spec = getLabelSpec(entry.id, p);
                  const parsedG = Number(spec.sizeG);
                  const validG = Number.isFinite(parsedG) && parsedG > 0 && parsedG <= 5000;
                  const unitKcal = validG ? Math.round((p.per100g.kcal * parsedG) / 100) : null;
                  return (
                    <>
                      <div
                        data-testid="label-serving-spec"
                        className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[#525B69] shrink-0">每 1</span>
                          <select
                            aria-label="单份单位"
                            value={spec.unit}
                            onChange={(e) =>
                              setLabelSpecMap((prev) => ({
                                ...prev,
                                [entry.id]: { ...spec, unit: e.target.value },
                              }))
                            }
                            className="rounded-lg bg-white px-2 py-1 font-semibold text-[#111214] outline-none"
                          >
                            {LABEL_SERVING_UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                          <span className="text-[#525B69]">=</span>
                          <input
                            type="number"
                            min={1}
                            max={5000}
                            step="0.5"
                            placeholder="如 45"
                            aria-label="单份克重"
                            value={spec.sizeG}
                            onChange={(e) =>
                              setLabelSpecMap((prev) => ({
                                ...prev,
                                [entry.id]: { ...spec, sizeG: e.target.value },
                              }))
                            }
                            className="w-16 rounded-lg bg-white px-2 py-1 text-center font-bold text-[#111214] outline-none tabular-nums"
                          />
                          <span className="text-[#525B69]">g/ml</span>
                        </div>
                        {unitKcal !== null && (
                          <span className="text-[11px] font-semibold text-[#047857] tabular-nums shrink-0">
                            ≈ {unitKcal} kcal
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={saveLabelMutation.isPending}
                        onClick={() =>
                          saveLabelMutation.mutate({
                            entry,
                            payload: p,
                            servingUnit: spec.unit,
                            servingSizeG: validG ? parsedG : undefined,
                          })
                        }
                        className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold flex items-center justify-center gap-1.5"
                      >
                        <Check className="w-4 h-4" />
                        <span>收录至扫码食物库</span>
                      </button>
                    </>
                  );
                })()
              )}
            </section>
          );
        }

        if (card.type === "weight_log_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              data-testid="weight-log-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-[#ECFDF5] flex items-center justify-center text-[#047857]">
                    <Scale className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-[16px] font-bold text-[#111214]">确认记录体重</h2>
                    <p className="text-[11px] text-[#525B69] tabular-nums">{p.date}</p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="取消体重卡片"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="rounded-2xl bg-[#F7F8FA] p-4 flex items-baseline justify-between tabular-nums">
                <div className="flex items-baseline gap-1">
                  <span className="text-[32px] font-extrabold text-[#111214] leading-none">
                    {p.weightKg.toFixed(1)}
                  </span>
                  <span className="text-[13px] font-semibold text-[#525B69]">kg</span>
                </div>
                <div className="text-right text-[12px] text-[#525B69]">
                  {typeof p.deltaFromLastKg === "number" && (
                    <div>
                      较上次 {p.deltaFromLastKg > 0 ? `+${p.deltaFromLastKg}` : p.deltaFromLastKg}{" "}
                      kg
                    </div>
                  )}
                  {typeof p.latestEmaKg === "number" && <div>EMA 趋势 {p.latestEmaKg} kg</div>}
                </div>
              </div>

              {applied ? (
                <DoneBadge label="已记入体重并更新趋势" />
              ) : (
                <button
                  type="button"
                  disabled={weightMutation.isPending}
                  onClick={() => weightMutation.mutate({ entry, payload: p })}
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  {weightMutation.isPending ? "保存中…" : "确认记入体重"}
                </button>
              )}
            </section>
          );
        }

        if (card.type === "meal_edit_preview" && card.payload.mode === "saved_meal") {
          const p = card.payload as {
            mealId: string;
            logDate?: string;
            before: { title: string; kcal: number; proteinG: number; logDate?: string };
            after: { title: string; kcal: number; proteinG: number };
            patchPayload: {
              title?: string;
              mealSlot?: MealSlot;
              oilTier?: "light" | "normal" | "heavy";
              rinsed?: boolean;
              items?: MealItemRecord[];
            };
          };
          const targetLogDate = p.logDate || p.before.logDate;
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-[16px] font-bold text-[#111214]">确认修改已记餐食</h2>
                  {targetLogDate && (
                    <span className="rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-semibold text-[#525B69] tabular-nums shrink-0">
                      {targetLogDate}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F3F4F6] px-4 py-3 flex items-center justify-between text-[13px] tabular-nums">
                <div className="text-[#525B69]">
                  {p.before.title} · {Math.round(p.before.kcal)} kcal
                </div>
                <span className="text-[#8E96A3]">→</span>
                <div className="font-bold text-[#111214]">
                  {p.after.title} · {Math.round(p.after.kcal)} kcal
                </div>
              </div>
              {applied ? (
                <DoneBadge label="已修改餐次记录" />
              ) : (
                <button
                  type="button"
                  disabled={savedMealEditMutation.isPending}
                  onClick={() =>
                    savedMealEditMutation.mutate({
                      entry,
                      mealId: p.mealId,
                      patchPayload: p.patchPayload,
                    })
                  }
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  确认修改餐次
                </button>
              )}
            </section>
          );
        }

        if (card.type === "meal_delete_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-bold text-[#111214]">确认删除餐食</h2>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] tabular-nums">
                <div className="font-bold text-[#111214]">{p.title}</div>
                <div className="text-[12px] text-[#525B69] mt-0.5">
                  {p.logDate} · {formatMealSlotLabel(p.mealSlot)} · {Math.round(p.kcal)} kcal · 蛋白{" "}
                  {Math.round(p.proteinG)}g
                </div>
              </div>
              {applied ? (
                <DoneBadge label="已删除该餐记录" />
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={deleteMealMutation.isPending}
                    onClick={() => deleteMealMutation.mutate({ entry, mealId: p.mealId })}
                    className="h-[44px] rounded-2xl bg-[#DC2626] text-white text-[14px] font-semibold flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>确认删除</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismiss(entry.id, entry.historyId)}
                    className="h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold"
                  >
                    取消
                  </button>
                </div>
              )}
            </section>
          );
        }

        if (card.type === "remediation_preview") {
          const p = card.payload;
          const selectedOpt = selectedRemMap[entry.id] ?? "A";
          return (
            <section
              key={entry.id}
              data-testid="remediation-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#D97706]" />
                  <h2 className="text-[16px] font-bold text-[#111214]">
                    聚餐恢复方案（+{formatNumber(p.excessKcal)} kcal）
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[12px] text-[#78350F] bg-[#FEF7EC] rounded-xl px-3 py-2">
                仅占全周预算 {p.weeklyImpactPct}%，所有方案已自动锁死安全底线。
              </p>
              <div className="flex flex-col gap-2">
                {p.options.map((opt) => {
                  const active = selectedOpt === opt.code;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      disabled={applied}
                      onClick={() =>
                        setSelectedRemMap((prev) => ({ ...prev, [entry.id]: opt.code }))
                      }
                      className={`w-full text-left rounded-2xl p-3 flex items-start justify-between gap-2 transition-shadow ${
                        active ? "bg-[#F7F8FA] ring-2 ring-[#111214]" : "bg-[#F3F4F6]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-bold text-[#111214]">{opt.title}</span>
                          {opt.recommended && (
                            <span className="rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-bold text-[#047857]">
                              推荐
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#525B69] mt-0.5 leading-relaxed">
                          {opt.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
              {applied ? (
                <DoneBadge label="已应用该恢复方案" />
              ) : (
                <button
                  type="button"
                  disabled={remediationMutation.isPending}
                  onClick={() =>
                    remediationMutation.mutate({
                      entry,
                      optionCode: selectedOpt,
                      triggerDate: p.triggerDate,
                      excessKcal: p.excessKcal,
                      spreadDays:
                        p.spreadDays ?? p.options.find((o) => o.code === "B")?.spreadDays ?? 3,
                    })
                  }
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  采用此方案
                </button>
              )}
            </section>
          );
        }

        if (card.type === "profile_update_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-bold text-[#111214]">确认更新个人目标</h2>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F3F4F6] p-3.5 flex flex-col gap-1.5 text-[12px] tabular-nums">
                {p.afterProfile.goal && (
                  <div className="text-[#525B69]">
                    目标：
                    <strong className="text-[#111214]">{goalLabel(p.afterProfile.goal)}</strong>
                    {typeof p.patch.goalRatePct === "number"
                      ? `（${p.patch.goalRatePct > 0 ? `+${p.patch.goalRatePct}` : p.patch.goalRatePct}%）`
                      : ""}
                    {typeof p.afterProfile.weightKg === "number"
                      ? ` · ${p.afterProfile.weightKg} kg`
                      : ""}
                    {typeof p.afterProfile.bodyFatPct === "number"
                      ? ` · 体脂 ${p.afterProfile.bodyFatPct}%`
                      : ""}
                  </div>
                )}
                {typeof p.patch.currentTdeeKcal === "number" && (
                  <div className="text-[#525B69]">
                    每日消耗基准：
                    <strong className="text-[#111214]">
                      {formatNumber(p.patch.currentTdeeKcal)} kcal
                    </strong>
                  </div>
                )}
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#111214]">
                  <span className="text-[#525B69] font-medium">
                    {formatNumber(p.beforeTargets.kcal)} kcal
                  </span>
                  <span className="text-[#8E96A3]">→</span>
                  <span>
                    {formatNumber(p.afterTargets.kcal)} kcal（蛋白{" "}
                    {Math.round(p.afterTargets.proteinG)}g）
                  </span>
                </div>
              </div>
              {applied ? (
                <DoneBadge label="档案与目标已更新" />
              ) : (
                <button
                  type="button"
                  disabled={profileUpdateMutation.isPending}
                  onClick={() => profileUpdateMutation.mutate({ entry, patch: p.patch })}
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  确认更新档案
                </button>
              )}
            </section>
          );
        }

        if (card.type === "energy_calibration_preview") {
          const p = card.payload;
          const draftStr = tdeeDrafts[entry.id] ?? String(p.breakdown.nextTdeeKcal);
          const safeTdee = Math.max(
            1100,
            Math.min(5000, Math.round(Number(draftStr) || p.breakdown.nextTdeeKcal)),
          );
          const liveTargets = estimatePreviewTargets({
            sex: (p.afterProfile.sex as "male" | "female") || "male",
            age: p.afterProfile.age ?? 28,
            heightCm: p.afterProfile.heightCm ?? 175,
            weightKg: p.afterProfile.weightKg ?? 72,
            bodyFatPct: p.afterProfile.bodyFatPct ?? null,
            activityLevel: (p.afterProfile.activityLevel as ActivityLevel) || "light",
            goal: p.afterProfile.goal ?? "cut",
            goalRatePct: p.afterProfile.goalRatePct ?? p.afterTargets.goalRatePct,
            bmrFormula: p.afterProfile.bmrFormula ?? "mifflin_st_jeor",
            trainingDayCarbSplit: Boolean(p.afterProfile.trainingDayCarbSplit),
            proteinGPerKg: p.afterProfile.proteinGPerKg ?? 2.0,
            fatGPerKg: p.afterProfile.fatGPerKg ?? 0.75,
            currentTdeeKcal: safeTdee,
            trainingDaysPerWeek: p.breakdown.trainingDaysPerWeek ?? 3,
          });
          const showBreakdown = Boolean(showBreakdownMap[entry.id]);
          const formulaLabel =
            p.breakdown.bmrFormulaUsed === "katch_mcardle"
              ? "Katch-McArdle 去脂公式"
              : p.breakdown.bmrFormulaUsed === "tinsley_bw"
                ? "Tinsley 力训公式"
                : "Mifflin-St Jeor";

          return (
            <section
              key={entry.id}
              data-testid="energy-calibration-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[16px] font-bold text-[#111214]">
                      {p.phasePlan ? "阶段目标计划" : "能量基准校准"}
                    </h2>
                    <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#047857]">
                      {p.methodLabel}
                    </span>
                  </div>
                  {p.rationale && (
                    <p className="text-[12px] text-[#525B69] leading-relaxed">{p.rationale}</p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="关闭校准卡片"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {p.phasePlan && (
                <div
                  data-testid="goal-phase-plan-box"
                  className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex flex-col gap-1.5 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="font-bold text-[#111214]">
                      周期 {p.phasePlan.durationWeeks} 周
                    </span>
                    <span className="font-semibold text-[#047857]">
                      {Math.abs(p.phasePlan.expectedWeeklyDeltaKg) >= 0.05
                        ? `预计 ${p.phasePlan.expectedWeeklyDeltaKg > 0 ? "+" : ""}${p.phasePlan.expectedWeeklyDeltaKg} kg/周`
                        : "体重维稳塑形"}
                    </span>
                  </div>
                  {p.phasePlan.milestoneTarget && (
                    <div className="text-[#525B69] leading-snug">
                      阶段目标：
                      <span className="text-[#111214] font-medium">
                        {p.phasePlan.milestoneTarget}
                      </span>
                    </div>
                  )}
                  {p.phasePlan.checkinRule && (
                    <div className="text-[#525B69] leading-snug">
                      复核信号：{p.phasePlan.checkinRule}
                    </div>
                  )}
                </div>
              )}

              {p.insufficientTrendData && p.trendSkipReason && (
                <div className="rounded-xl bg-[#FEF7EC] px-3 py-2 text-[11px] leading-relaxed text-[#B45309]">
                  {p.trendSkipReason}，先给你一套作息/体感初版基准。
                </div>
              )}

              <div className="rounded-2xl bg-[#F3F4F6] p-3.5 flex flex-col gap-2.5 tabular-nums">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12px] font-medium text-[#525B69]">每日目标热量</span>
                  <div className="flex items-baseline gap-2">
                    <span className="text-[13px] font-medium text-[#8E96A3] line-through">
                      {formatNumber(p.beforeTargets.kcal)}
                    </span>
                    <span className="text-[12px] text-[#8E96A3]">→</span>
                    <span
                      data-testid="calibration-after-kcal"
                      className="text-[20px] font-extrabold text-[#111214]"
                    >
                      {formatNumber(liveTargets.baseKcal)} kcal
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 text-[12px] font-semibold">
                  <span className="text-[#047857]">蛋白 {liveTargets.proteinG}g</span>
                  <span className="text-[#B45309]">碳水 {liveTargets.carbsG}g</span>
                  <span className="text-[#4F46E5]">脂肪 {liveTargets.fatG}g</span>
                </div>

                {p.afterProfile.trainingDayCarbSplit && (
                  <div className="text-[11px] font-medium text-[#525B69]">
                    周守恒碳循：力训日 {formatNumber(liveTargets.trainingKcal)} kcal · 休息日{" "}
                    {formatNumber(liveTargets.restKcal)} kcal
                  </div>
                )}
              </div>

              {!applied && (
                <div className="flex items-center justify-between rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5">
                  <span className="text-[12px] font-semibold text-[#525B69]">每日消耗基准</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="基准减50"
                      onClick={() =>
                        setTdeeDrafts((prev) => ({
                          ...prev,
                          [entry.id]: String(Math.max(1100, safeTdee - 50)),
                        }))
                      }
                      className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      aria-label="每日消耗基准"
                      min={1100}
                      max={5000}
                      step={10}
                      value={draftStr}
                      onChange={(e) =>
                        setTdeeDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))
                      }
                      className="w-16 bg-transparent text-center text-[15px] font-extrabold text-[#111214] outline-none tabular-nums"
                    />
                    <button
                      type="button"
                      aria-label="基准加50"
                      onClick={() =>
                        setTdeeDrafts((prev) => ({
                          ...prev,
                          [entry.id]: String(Math.min(5000, safeTdee + 50)),
                        }))
                      }
                      className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() =>
                  setShowBreakdownMap((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                }
                className="flex items-center justify-between text-[12px] font-medium text-[#525B69] px-0.5"
              >
                <span>查看拆解依据</span>
                {showBreakdown ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showBreakdown && (
                <div className="rounded-2xl bg-[#F7F8FA] p-3 flex flex-col gap-1 text-[11px] text-[#525B69] tabular-nums leading-relaxed">
                  <div>
                    基础代谢：{formatNumber(p.breakdown.bmrKcal)} kcal（{formulaLabel}
                    {p.breakdown.bodyFatPct != null ? `，体脂 ${p.breakdown.bodyFatPct}%` : ""}）
                  </div>
                  <div>
                    日常活动 NEAT：系数 ×{p.breakdown.neatPal} · 周训练{" "}
                    {p.breakdown.trainingSessionsPerWeek} 次（均摊 +{p.breakdown.exerciseDailyKcal}{" "}
                    kcal/日）
                  </div>
                  <div>
                    公式估算消耗：{formatNumber(p.breakdown.formulaTdeeKcal)} kcal/日
                    {typeof p.breakdown.observedTdeeKcal === "number"
                      ? ` · 实测反推：${formatNumber(p.breakdown.observedTdeeKcal)} kcal/日`
                      : ""}
                  </div>
                </div>
              )}

              {applied ? (
                <DoneBadge label={p.phasePlan ? "已启用阶段目标计划" : "已启用新能量基准"} />
              ) : (
                <button
                  type="button"
                  disabled={profileUpdateMutation.isPending}
                  onClick={() =>
                    profileUpdateMutation.mutate({
                      entry,
                      patch: { ...p.patch, currentTdeeKcal: safeTdee },
                    })
                  }
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  {profileUpdateMutation.isPending
                    ? "启用中…"
                    : p.phasePlan
                      ? "确认启用该阶段计划"
                      : "确认启用新基准"}
                </button>
              )}
            </section>
          );
        }

        if (card.type === "weekly_recipes_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-bold text-[#111214]">{p.title}</h2>
                  <p className="text-[12px] text-[#525B69] tabular-nums">
                    {p.days.length} 天食谱 · {p.groceryList?.length ?? 0} 项采买食材
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-col gap-1.5">
                {p.days.slice(0, 2).map((d) => (
                  <div key={d.planDate} className="rounded-xl bg-[#F7F8FA] px-3 py-2 text-[12px]">
                    <span className="font-bold text-[#111214] mr-2">
                      {getChineseWeekdayLabel(d.planDate)}
                    </span>
                    <span className="text-[#525B69]">
                      {d.meals.map((m) => m.title).join(" / ")}
                    </span>
                  </div>
                ))}
              </div>
              {applied ? (
                <div className="flex items-center justify-between">
                  <DoneBadge label="已保存到周计划" />
                  <button
                    type="button"
                    onClick={() => navigate("plan")}
                    className="text-[12px] font-semibold text-[#111214]"
                  >
                    去查看 ›
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={saveRecipesMutation.isPending}
                    onClick={() => saveRecipesMutation.mutate({ entry, plan: p })}
                    className="h-[44px] rounded-2xl bg-[#111214] text-white text-[13px] font-semibold"
                  >
                    保存至周计划
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlanWeekStart(p.weekStartDate);
                      navigate("plan");
                    }}
                    className="h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold"
                  >
                    查看明细
                  </button>
                </div>
              )}
            </section>
          );
        }

        if (card.type === "nearby_places_card") {
          const p = card.payload;
          const allShown = [
            ...(p.savedPlaces || []).slice(0, 2),
            ...(p.discoveredPlaces || []).slice(0, 3),
          ];
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#10B981]" />
                  <h2 className="text-[16px] font-bold text-[#111214]">附近高蛋白好店</h2>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {p.notice && (
                <p className="text-[12px] text-[#525B69] bg-[#F7F8FA] rounded-xl px-3 py-2">
                  {p.notice}
                </p>
              )}
              {allShown.length === 0 ? (
                <div className="text-[12px] text-[#525B69] py-2">暂无匹配门店。</div>
              ) : (
                <div className="flex flex-col gap-2">
                  {allShown.map((place) => {
                    const topDish = place.dishes?.[0];
                    const topChain = place.chainMatches?.[0];
                    return (
                      <div
                        key={place.poiId}
                        className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-bold text-[#111214] truncate">
                            {place.name}
                          </div>
                          <div className="text-[11px] text-[#525B69] truncate">
                            {topDish
                              ? `实测：${topDish.name}（${Math.round(topDish.kcal)} kcal）`
                              : topChain
                                ? `推荐：${topChain.name}（${Math.round(topChain.kcal)} kcal）`
                                : place.aiSuggestion?.summary || place.category || "外食候选"}
                          </div>
                        </div>
                        {topDish ? (
                          <button
                            type="button"
                            disabled={quickLogPlaceDishMutation.isPending}
                            onClick={() =>
                              quickLogPlaceDishMutation.mutate({
                                poiId: place.poiId,
                                dishId: topDish.id,
                              })
                            }
                            className="rounded-full bg-[#111214] px-2.5 py-1 text-[11px] font-semibold text-white shrink-0"
                          >
                            复点
                          </button>
                        ) : (
                          place.fitnessScore && (
                            <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#047857] shrink-0">
                              {Math.round(place.fitnessScore)}
                            </span>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {!p.hasCoords && onRequestLocation && (
                <button
                  type="button"
                  onClick={onRequestLocation}
                  className="h-[42px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold flex items-center justify-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>开启定位探索周边新店</span>
                </button>
              )}
            </section>
          );
        }

        if (card.type === "template_save_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Bookmark className="w-4 h-4 text-[#111214]" />
                  <h2 className="text-[16px] font-bold text-[#111214]">存为常吃模板</h2>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 text-[13px] tabular-nums">
                <span className="font-bold text-[#111214]">{p.name}</span>
                <span className="text-[#525B69] ml-2">
                  {formatMealSlotLabel(p.mealSlot)} · {Math.round(p.kcal)} kcal · 蛋白{" "}
                  {Math.round(p.proteinG)}g
                </span>
              </div>
              {applied ? (
                <DoneBadge label="已保存常吃模板" />
              ) : (
                <button
                  type="button"
                  disabled={saveTemplateMutation.isPending}
                  onClick={() => saveTemplateMutation.mutate({ entry, payload: p })}
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  确认保存模板
                </button>
              )}
            </section>
          );
        }

        if (card.type === "team_food_update_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              data-testid="team-food-update-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-[16px] font-bold text-[#111214] truncate">
                    确认更新规格 · {p.after.name}
                  </h2>
                  <p className="text-[11px] text-[#525B69]">
                    {p.after.brand ? `${p.after.brand} · ` : ""}下次直接说「1 {p.after.servingUnit}
                    」即可自动换算
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F3F4F6] px-4 py-3 flex items-center justify-between text-[13px] tabular-nums">
                <span className="text-[#525B69]">
                  1 {p.before.servingUnit} = {p.before.servingSizeG}g
                </span>
                <span className="text-[#8E96A3]">→</span>
                <span className="font-bold text-[#111214]">
                  1 {p.after.servingUnit} = {p.after.servingSizeG}g（约{" "}
                  {Math.round(p.after.perUnitKcal)} kcal）
                </span>
              </div>
              {applied ? (
                <DoneBadge label="已更新包装食品规格" />
              ) : (
                <button
                  type="button"
                  disabled={updateTeamFoodMutation.isPending}
                  onClick={() =>
                    updateTeamFoodMutation.mutate({ entry, foodId: p.foodId, patch: p.patch })
                  }
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  {updateTeamFoodMutation.isPending ? "更新中…" : "确认更新规格"}
                </button>
              )}
            </section>
          );
        }

        if (card.type === "team_food_delete_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-bold text-[#111214]">确认删除扫码食品</h2>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] tabular-nums">
                <div className="font-bold text-[#111214]">
                  {p.brand ? `${p.brand} · ` : ""}
                  {p.name}
                </div>
                <div className="text-[12px] text-[#525B69] mt-0.5">
                  每 100g {Math.round(p.kcalPer100g)} kcal · 单份 1 {p.servingUnit} ={" "}
                  {p.servingSizeG}g
                </div>
              </div>
              {applied ? (
                <DoneBadge label="已从扫码食物库删除" />
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={deleteTeamFoodMutation.isPending}
                    onClick={() => deleteTeamFoodMutation.mutate({ entry, foodId: p.foodId })}
                    className="h-[44px] rounded-2xl bg-[#DC2626] text-white text-[14px] font-semibold flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>确认删除</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismiss(entry.id, entry.historyId)}
                    className="h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold"
                  >
                    取消
                  </button>
                </div>
              )}
            </section>
          );
        }

        if (card.type === "place_dish_save_preview") {
          const p = card.payload;
          return (
            <section
              key={entry.id}
              data-testid="place-dish-save-card"
              className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-4 h-4 text-[#10B981] shrink-0" />
                  <h2 className="text-[16px] font-bold text-[#111214] truncate">
                    存入好店 · {p.placeName}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(entry.id, entry.historyId)}
                  className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 text-[13px] tabular-nums">
                <div className="font-bold text-[#111214]">
                  {p.dish.name}
                  {p.dish.grams ? ` · ${p.dish.grams}g` : ""}
                </div>
                <div className="text-[12px] text-[#525B69] mt-0.5">
                  {Math.round(p.dish.kcal)} kcal · 蛋白 {p.dish.proteinG}g · 碳水 {p.dish.carbsG}g ·
                  脂肪 {p.dish.fatG}g
                </div>
              </div>
              {applied ? (
                <DoneBadge label="已存入好店实测菜单" />
              ) : (
                <button
                  type="button"
                  disabled={savePlaceDishMutation.isPending}
                  onClick={() => savePlaceDishMutation.mutate({ entry, payload: p })}
                  className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                >
                  {savePlaceDishMutation.isPending ? "保存中…" : "确认存入好店"}
                </button>
              )}
            </section>
          );
        }

        return null;
      })}
    </div>
  );
}
