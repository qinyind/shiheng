import { useEffect, useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Minus, Plus, Trash2, X } from "lucide-react";
import type { MealItemRecord, MealRecord, MealSlot } from "../api/types";
import { useApp } from "../state/AppContext";
import { formatMealSlotLabel, formatNumber } from "../lib/format";
import {
  formatFoodStateLabel,
  mapDomainOilToChoice,
  mapOilChoiceToDomain,
  type OilUiChoice,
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

export function MealDetailSheet({ meal, onClose }: MealDetailSheetProps) {
  const { api, selectedDate, showToast } = useApp();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("");
  const [mealSlot, setMealSlot] = useState<MealSlot>("lunch");
  const [oilChoice, setOilChoice] = useState<OilUiChoice>("normal");
  const [items, setItems] = useState<MealItemRecord[]>([]);
  const [showProvenance, setShowProvenance] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!meal) return;
    setTitle(meal.title);
    setMealSlot(meal.mealSlot);
    setOilChoice(mapDomainOilToChoice(meal.oilTier, meal.rinsed));
    setItems(meal.items.map((item) => ({ ...item })));
    setShowProvenance(false);
    setConfirmDelete(false);
  }, [meal]);

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!meal) throw new Error("无选中餐次");
      const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
      return api.updateMeal(meal.id, {
        title: title.trim() || meal.title,
        mealSlot,
        oilTier,
        rinsed,
        items,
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
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const oldGrams = Math.max(1, item.grams);
        const nextGrams = Math.max(10, Math.round(item.grams + delta));
        const ratio = nextGrams / oldGrams;
        return {
          ...item,
          grams: nextGrams,
          kcal: Math.round(item.kcal * ratio),
          proteinG: Number((item.proteinG * ratio).toFixed(1)),
          carbsG: Number((item.carbsG * ratio).toFixed(1)),
          fatG: Number((item.fatG * ratio).toFixed(1)),
        };
      })
    );
  };

  const totals = items.reduce(
    (acc, item) => ({
      kcal: acc.kcal + Math.round(item.kcal),
      proteinG: acc.proteinG + item.proteinG,
      carbsG: acc.carbsG + item.carbsG,
      fatG: acc.fatG + item.fatG,
    }),
    { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }
  );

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
              className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#525B69]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col gap-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="餐次名称"
              className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[15px] font-bold text-[#111214] outline-none"
            />

            <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
              {SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setMealSlot(slot)}
                  className={`rounded-xl py-2 text-[12px] font-semibold transition-colors ${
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

          {/* Totals bar */}
          <div className="rounded-[22px] bg-[#F7F8FA] p-4 flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span className="text-[26px] font-extrabold text-[#111214] tabular-nums leading-none">
                {formatNumber(totals.kcal)}
              </span>
              <span className="text-[12px] font-semibold text-[#525B69]">kcal</span>
            </div>
            <div className="flex items-center gap-2.5 text-[12px] font-medium text-[#525B69] tabular-nums">
              <span>蛋白 {Math.round(totals.proteinG)}g</span>
              <span>碳水 {Math.round(totals.carbsG)}g</span>
              <span>脂肪 {Math.round(totals.fatG)}g</span>
            </div>
          </div>

          {/* Editable Items */}
          <div className="flex flex-col gap-2.5">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 py-1.5"
              >
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-[#111214] truncate">{item.name}</div>
                  <div className="text-[11px] font-medium text-[#525B69] tabular-nums">
                    {formatFoodStateLabel(item.state)} · {Math.round(item.kcal)} kcal · 蛋白 {Math.round(item.proteinG)}g
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label={`减少${item.name}克重`}
                    onClick={() => adjustItemGrams(item.id, -10)}
                    className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="min-w-[48px] text-center text-[13px] font-bold text-[#111214] tabular-nums">
                    {item.grams}g
                  </span>
                  <button
                    type="button"
                    aria-label={`增加${item.name}克重`}
                    onClick={() => adjustItemGrams(item.id, 10)}
                    className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* 4-Way Oil Selector */}
          <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
            {OIL_OPTIONS.map((opt) => {
              const active = oilChoice === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOilChoice(opt.id)}
                  className={`rounded-xl py-2 text-[12px] transition-colors ${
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

          {/* Collapsible Provenance */}
          <div>
            <button
              type="button"
              onClick={() => setShowProvenance((v) => !v)}
              className="flex items-center gap-1 text-[12px] font-medium text-[#525B69] py-1"
            >
              <span>{showProvenance ? "收起生熟折算与成分依据" : "查看生熟折算与成分依据"}</span>
              {showProvenance ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {showProvenance && (
              <div className="mt-1.5 rounded-2xl bg-[#F3F4F6] p-3 text-[12px] leading-relaxed text-[#525B69] tabular-nums space-y-1">
                {items.map((item) => (
                  <div key={item.id}>
                    {item.name}：{formatFoodStateLabel(item.state)} {item.grams}g
                    {item.rawEquivGrams ? `（折生重约 ${item.rawEquivGrams}g）` : ""}
                    {item.source ? ` · ${item.source}` : ""}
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
