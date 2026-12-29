import { useEffect, useMemo, useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bookmark, ChevronDown, ChevronUp, Minus, Plus, Trash2, X } from "lucide-react";
import type { MealItemRecord, MealRecord, MealSlot } from "../api/types";
import { useApp } from "../state/AppContext";
import { formatMealSlotLabel, formatNumber } from "../lib/format";
import {
  calculateDraftNutrition,
  formatFoodStateLabel,
  formatOilNote,
  getOilBaseRate,
  getOilChoiceMultiplier,
  isCookingOilItem,
  KCAL_PER_GRAM_FAT,
  mapDomainOilToChoice,
  mapOilChoiceToDomain,
  OIL_COOKING_STATES,
  OIL_TIER_MULTIPLIER,
  RINSED_OIL_MULTIPLIER,
  type EditableDraftItem,
  type OilUiChoice,
  type PorosityClass,
} from "../lib/nutritionCalc";

interface MealDetailSheetProps {
  meal: MealRecord | null;
  onClose: () => void;
}

const SLOTS: MealSlot[] = ["breakfast", "lunch", "dinner", "snack"];
const OIL_OPTIONS: Array<{ id: OilUiChoice; label: string }> = [
  { id: "light", label: "少油" },
  { id: "normal", label: "常规" },
  { id: "heavy", label: "重油" },
  { id: "rinsed", label: "过水" },
];

function inferPorosity(item: MealItemRecord): PorosityClass {
  if (item.porosityClass && item.porosityClass !== "none") return item.porosityClass;
  if (OIL_COOKING_STATES.has(item.state) && !/油/.test(item.name || "")) {
    return "dense";
  }
  return "none";
}

function toEditableItem(item: MealItemRecord, meal: MealRecord): EditableDraftItem {
  const initialOilTier = item.oilTier ?? meal.oilTier;
  const initialRinsed = item.rinsed ?? meal.rinsed;
  const initialMultiplier =
    OIL_TIER_MULTIPLIER[initialOilTier] * (initialRinsed ? RINSED_OIL_MULTIPLIER : 1);

  if (isCookingOilItem(item)) {
    const safeOilG = Math.max(0, Number(item.grams) || 0);
    return {
      id: item.id,
      name: item.name,
      grams: safeOilG,
      state: "ready_to_eat",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1,
      porosityClass: "none",
      basePer100g: { kcal: 900, proteinG: 0, carbsG: 0, fatG: 100 },
      oilAnchorGrams: safeOilG / Math.max(initialMultiplier, 0.05),
      sourceLabel: item.source || "ai_oil_estimate",
    };
  }

  const safeGrams = Math.max(1, item.grams);
  const edibleGrams =
    item.weightBasis === "as_purchased" ? (safeGrams * item.ediblePct) / 100 : safeGrams;
  const safeEdible = Math.max(1, edibleGrams);
  const yieldFactor = item.yieldFactor && item.yieldFactor > 0 ? item.yieldFactor : 1;
  const porosityClass = inferPorosity(item);

  if (item.basePer100g) {
    return {
      id: item.id,
      name: item.name,
      grams: item.grams,
      state: item.state,
      weightBasis: item.weightBasis,
      ediblePct: item.ediblePct,
      yieldFactor,
      porosityClass,
      basePer100g: {
        kcal: item.basePer100g.kcal,
        proteinG: item.basePer100g.proteinG,
        carbsG: item.basePer100g.carbsG,
        fatG: item.basePer100g.fatG,
      },
      sourceLabel: item.source,
    };
  }

  const estimatedInitialOilG =
    typeof item.absorbedOilG === "number" && Number.isFinite(item.absorbedOilG)
      ? item.absorbedOilG
      : (safeEdible / yieldFactor) * getOilBaseRate(porosityClass, item.state, item.name) * initialMultiplier;

  const baseFat = Math.max(0, item.fatG - estimatedInitialOilG);
  const baseKcal = Math.max(0, item.kcal - estimatedInitialOilG * KCAL_PER_GRAM_FAT);
  const per100Scale = 100 / safeEdible;

  return {
    id: item.id,
    name: item.name,
    grams: item.grams,
    state: item.state,
    weightBasis: item.weightBasis,
    ediblePct: item.ediblePct,
    yieldFactor,
    porosityClass,
    basePer100g: {
      kcal: baseKcal * per100Scale,
      proteinG: item.proteinG * per100Scale,
      carbsG: item.carbsG * per100Scale,
      fatG: baseFat * per100Scale,
    },
    sourceLabel: item.source,
  };
}

export function MealDetailSheet({ meal, onClose }: MealDetailSheetProps) {
  const { api, selectedDate, showToast } = useApp();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("");
  const [mealSlot, setMealSlot] = useState<MealSlot>("lunch");
  const [oilChoice, setOilChoice] = useState<OilUiChoice>("normal");
  const [draftItems, setDraftItems] = useState<EditableDraftItem[]>([]);
  const [showProvenance, setShowProvenance] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!meal) return;
    setTitle(meal.title);
    setMealSlot(meal.mealSlot);
    setOilChoice(mapDomainOilToChoice(meal.oilTier, meal.rinsed));
    setDraftItems(meal.items.map((item) => toEditableItem(item, meal)));
    setShowProvenance(false);
    setConfirmDelete(false);
  }, [meal]);

  const computed = useMemo(
    () => calculateDraftNutrition(draftItems, oilChoice),
    [draftItems, oilChoice]
  );

  const serializeItems = (): MealItemRecord[] => {
    const nonZeroItems = computed.items.filter(
      (item) => !(isCookingOilItem(item) && item.grams <= 0 && computed.items.length > 1)
    );
    return nonZeroItems.map((item) => ({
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
      basePer100g: item.basePer100g,
      source: item.sourceLabel,
    }));
  };

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!meal) throw new Error("无选中餐次");
      const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
      return api.updateMeal(meal.id, {
        title: title.trim() || meal.title,
        mealSlot,
        oilTier,
        rinsed,
        items: serializeItems(),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast("餐次已更新", "success");
      onClose();
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存失败", "amber");
    },
  });

  const saveTemplateMutation = useMutation({
    mutationFn: () => {
      if (!meal) throw new Error("无选中餐次");
      const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
      return api.createTemplate({
        name: title.trim() || meal.title,
        mealSlot,
        oilTier,
        rinsed,
        kcal: computed.totalKcal,
        proteinG: computed.proteinG,
        carbsG: computed.carbsG,
        fatG: computed.fatG,
        items: serializeItems(),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["templates"] });
      showToast("已存为常吃模板", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存模板失败", "amber");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => {
      if (!meal) throw new Error("无选中餐次");
      return api.deleteMeal(meal.id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast("已删除该餐记录");
      onClose();
    },
  });

  const adjustItemGrams = (id: string, delta: number) => {
    const currentMult = Math.max(getOilChoiceMultiplier(oilChoice), 0.05);
    setDraftItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (isCookingOilItem(item)) {
          const currentOilG =
            typeof item.oilAnchorGrams === "number" && Number.isFinite(item.oilAnchorGrams)
              ? Math.round(item.oilAnchorGrams * currentMult)
              : item.grams;
          const nextOilG = Math.max(0, Math.round(currentOilG + delta));
          return {
            ...item,
            grams: nextOilG,
            oilAnchorGrams: nextOilG / currentMult,
          };
        }
        return { ...item, grams: Math.max(10, Math.round(item.grams + delta)) };
      })
    );
  };

  return (
    <Drawer.Root open={Boolean(meal)} onOpenChange={(open) => !open && onClose()}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[88dvh] rounded-t-[32px] bg-white px-5 pt-3 pb-7 safe-pb sheet-shadow flex flex-col gap-4 outline-none overflow-y-auto"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-center justify-between gap-2">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              餐次详情
            </Drawer.Title>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭餐次详情"
              className="w-11 h-11 -mr-1.5 flex items-center justify-center text-[#525B69]"
            >
              <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center">
                <X className="w-4 h-4" />
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="餐次名称"
              className="w-full min-h-11 rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[15px] font-bold text-[#111214] outline-none"
            />

            <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
              {SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setMealSlot(slot)}
                  className={`min-h-11 rounded-xl text-[12px] font-semibold transition-colors ${
                    mealSlot === slot
                      ? "bg-white text-[#111214] shadow-sm"
                      : "text-[#525B69]"
                  }`}
                >
                  {formatMealSlotLabel(slot)}
                </button>
              ))}
            </div>
          </div>

          {/* Live Totals bar */}
          <div className="rounded-[22px] bg-[#F7F8FA] p-4 flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span
                data-testid="meal-detail-total-kcal"
                className="text-[26px] font-extrabold text-[#111214] tabular-nums leading-none"
              >
                {formatNumber(computed.totalKcal)}
              </span>
              <span className="text-[12px] font-semibold text-[#525B69]">kcal</span>
            </div>
            <div className="flex items-center gap-2.5 text-[12px] font-medium text-[#525B69] tabular-nums">
              <span>蛋白 {computed.proteinG}g</span>
              <span>碳水 {computed.carbsG}g</span>
              <span>脂肪 {computed.fatG}g</span>
            </div>
          </div>

          {/* Editable Items with Per-Item Protein / Carbs / Fat Breakdown */}
          <div className="flex flex-col gap-2.5">
            {computed.items.map((item) => {
              const oilItem = isCookingOilItem(item);
              const stepG = oilItem ? 5 : 10;
              return (
                <div
                  key={item.id}
                  data-testid="meal-detail-item-row"
                  className="flex items-center justify-between gap-2 py-1.5"
                >
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[14px] font-semibold text-[#111214] truncate">
                        {item.name}
                      </span>
                      {oilItem ? (
                        <span className="rounded-full bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309] shrink-0">
                          烹调油
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-[#8E96A3] shrink-0">
                          {formatFoodStateLabel(item.state)}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-[#525B69] tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-semibold text-[#111214]">{Math.round(item.kcal)} kcal</span>
                      <span className="inline-flex items-center gap-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                        蛋{item.proteinG}g
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                        碳{item.carbsG}g
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                        脂{item.fatG}g
                      </span>
                      {item.absorbedOilG > 0 && (
                        <span className="text-[#B45309]">含油{item.absorbedOilG}g</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 -mr-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`减少${item.name}克重`}
                      onClick={() => adjustItemGrams(item.id, -stepG)}
                      className="w-11 h-11 flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
                    >
                      <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center">
                        <Minus className="w-3.5 h-3.5" />
                      </span>
                    </button>
                    <span className="min-w-[40px] text-center text-[13px] font-bold text-[#111214] tabular-nums">
                      {item.grams}g
                    </span>
                    <button
                      type="button"
                      aria-label={`增加${item.name}克重`}
                      onClick={() => adjustItemGrams(item.id, stepG)}
                      className="w-11 h-11 flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
                    >
                      <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center">
                        <Plus className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 4-Way Oil Selector with Live Recalculation Note */}
          <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
              {OIL_OPTIONS.map((opt) => {
                const active = oilChoice === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setOilChoice(opt.id)}
                    className={`min-h-11 rounded-xl text-[12px] transition-colors ${
                      active
                        ? opt.id === "heavy"
                          ? "bg-[#FEF3C7] text-[#B45309] font-bold"
                          : "bg-white text-[#111214] font-bold shadow-sm"
                        : "text-[#525B69] font-semibold"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <span
              data-testid="meal-detail-oil-note"
              className="text-[12px] font-medium text-[#525B69] tabular-nums px-1"
            >
              {formatOilNote(oilChoice, computed.absorbedOilG, computed.oilKcal)}
            </span>
          </div>

          {/* Collapsible Provenance */}
          <div>
            <button
              type="button"
              onClick={() => setShowProvenance((v) => !v)}
              className="flex items-center gap-1 min-h-11 text-[12px] font-medium text-[#525B69]"
            >
              <span>{showProvenance ? "收起生熟折算与成分依据" : "查看生熟折算与成分依据"}</span>
              {showProvenance ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {showProvenance && (
              <div className="mt-1.5 rounded-2xl bg-[#F3F4F6] p-3 text-[12px] leading-relaxed text-[#525B69] tabular-nums space-y-1">
                {computed.items.map((item) => (
                  <div key={item.id}>
                    {item.name}：{formatFoodStateLabel(item.state)} {item.grams}g
                    {item.rawEquivG ? `（折生重约 ${item.rawEquivG}g）` : ""}
                    {item.sourceLabel ? ` · ${item.sourceLabel}` : ""}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              disabled={updateMutation.isPending}
              onClick={() => updateMutation.mutate()}
              className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              {updateMutation.isPending ? "保存中…" : "保存修改"}
            </button>

            <button
              type="button"
              disabled={saveTemplateMutation.isPending}
              onClick={() => saveTemplateMutation.mutate()}
              className="w-full h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              <Bookmark className="w-4 h-4" />
              <span>{saveTemplateMutation.isPending ? "保存中…" : "存为常吃模板"}</span>
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="w-full h-[44px] rounded-2xl bg-[#F3F4F6] text-[#DC2626] text-[14px] font-semibold flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>删除这一餐</span>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate()}
                  className="h-[44px] rounded-2xl bg-[#DC2626] text-white text-[14px] font-semibold"
                >
                  确认删除
                </button>
              </div>
            )}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
