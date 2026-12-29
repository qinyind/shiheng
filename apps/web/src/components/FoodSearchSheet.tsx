import { useMemo, useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Minus, Plus, Search, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import type { FoodSearchItem, MealSlot } from "../api/types";
import {
  calculateDraftNutrition,
  formatFoodStateLabel,
  formatOilNote,
  mapOilChoiceToDomain,
  type EditableDraftItem,
  type FoodState,
  type OilUiChoice,
} from "../lib/nutritionCalc";
import { formatMealSlotLabel, formatNumber, inferCurrentMealSlot } from "../lib/format";

const STATE_FILTERS: Array<{ id: string; label: string }> = [
  { id: "all", label: "全部" },
  { id: "raw", label: "生重" },
  { id: "cooked_steamed", label: "蒸煮" },
  { id: "cooked_boiled", label: "水煮" },
  { id: "cooked_baked", label: "烘烤" },
  { id: "ready_to_eat", label: "即食" },
];

const OIL_OPTIONS: Array<{ id: OilUiChoice; label: string }> = [
  { id: "light", label: "少油" },
  { id: "normal", label: "常规" },
  { id: "heavy", label: "重油" },
  { id: "rinsed", label: "过水" },
];

function foodToEditableItem(food: FoodSearchItem, grams: number): EditableDraftItem {
  return {
    id: `food-${food.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name: food.name,
    grams: Math.max(5, Math.min(2000, Math.round(grams))),
    state: food.state as FoodState,
    weightBasis: food.weightBasis ?? "edible",
    ediblePct: food.ediblePct ?? 100,
    yieldFactor: food.yieldFactor && food.yieldFactor > 0 ? food.yieldFactor : 1,
    porosityClass: food.porosityClass ?? "none",
    basePer100g: {
      kcal: food.kcalPer100g,
      proteinG: food.proteinPer100g,
      carbsG: food.carbsPer100g,
      fatG: food.fatPer100g,
    },
    sourceLabel: food.source,
  };
}

export function FoodSearchSheet() {
  const { foodSearchOpen, setFoodSearchOpen, api, selectedDate, showToast } = useApp();
  const queryClient = useQueryClient();

  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [selectedFood, setSelectedFood] = useState<FoodSearchItem | null>(null);
  const [grams, setGrams] = useState(150);
  const [mealSlot, setMealSlot] = useState<MealSlot>(inferCurrentMealSlot);
  const [basket, setBasket] = useState<EditableDraftItem[]>([]);
  const [oilChoice, setOilChoice] = useState<OilUiChoice>("light");

  const { data: foods = [], isLoading } = useQuery({
    queryKey: ["foods-search", query, stateFilter],
    queryFn: () => api.searchFoods(query, stateFilter),
    enabled: foodSearchOpen,
  });

  const basketTotals = useMemo(
    () => calculateDraftNutrition(basket, oilChoice),
    [basket, oilChoice]
  );

  const addMealMutation = useMutation({
    mutationFn: () => {
      if (!selectedFood) throw new Error("请先选择食物");
      const scale = grams / 100;
      return api.createMeal({
        date: selectedDate,
        mealSlot,
        title: selectedFood.name,
        oilTier: "light",
        rinsed: false,
        items: [
          {
            id: `food-${Date.now()}`,
            name: selectedFood.name,
            grams,
            state: selectedFood.state as FoodState,
            weightBasis: selectedFood.weightBasis ?? "edible",
            ediblePct: selectedFood.ediblePct,
            yieldFactor: selectedFood.yieldFactor,
            porosityClass: selectedFood.porosityClass,
            kcal: Math.round(selectedFood.kcalPer100g * scale),
            proteinG: Number((selectedFood.proteinPer100g * scale).toFixed(1)),
            carbsG: Number((selectedFood.carbsPer100g * scale).toFixed(1)),
            fatG: Number((selectedFood.fatPer100g * scale).toFixed(1)),
            source: selectedFood.source,
          },
        ],
      });
    },
    onSuccess: (meal) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast(`已记入「${meal.title}」`, "success");
      setSelectedFood(null);
      setBasket([]);
      setFoodSearchOpen(false);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "记录失败", "amber");
    },
  });

  const addBasketMutation = useMutation({
    mutationFn: () => {
      if (basket.length === 0) throw new Error("请先添加食材");
      const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
      const title = basket.map((i) => i.name).slice(0, 3).join(" + ");
      return api.createMeal({
        date: selectedDate,
        mealSlot,
        title,
        oilTier,
        rinsed,
        items: basketTotals.items.map((item) => ({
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
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast(`已合并记入「${meal.title}」`, "success");
      setBasket([]);
      setSelectedFood(null);
      setFoodSearchOpen(false);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "合并记入失败", "amber");
    },
  });

  const handleClose = (open: boolean) => {
    setFoodSearchOpen(open);
    if (!open) setSelectedFood(null);
  };

  const handleAddToBasket = () => {
    if (!selectedFood) return;
    setBasket((prev) => [...prev, foodToEditableItem(selectedFood, grams)]);
    setSelectedFood(null);
    setQuery("");
    showToast(`已加入「${selectedFood.name}」`);
  };

  return (
    <Drawer.Root open={foodSearchOpen} onOpenChange={handleClose}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] h-[85dvh] rounded-t-[32px] bg-[#F3F4F6] px-5 pt-3 pb-6 safe-pb sheet-shadow flex flex-col gap-4 outline-none"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-center justify-between shrink-0">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              搜索食物库
            </Drawer.Title>
            <button
              type="button"
              onClick={() => handleClose(false)}
              aria-label="关闭食物库"
              className="w-11 h-11 -mr-1.5 flex items-center justify-center text-[#525B69]"
            >
              <span className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center">
                <X className="w-4 h-4" />
              </span>
            </button>
          </div>

          {/* Search Bar */}
          <div className="rounded-full bg-white px-4 min-h-11 diffuse-shadow flex items-center gap-2.5 shrink-0">
            <Search className="w-4 h-4 text-[#525B69] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜食材名、品牌或条码…"
              className="flex-1 h-full min-h-11 bg-transparent text-[14px] text-[#111214] placeholder-[#8E96A3] outline-none"
            />
          </div>

          {/* Strict State Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 shrink-0">
            {STATE_FILTERS.map((sf) => (
              <button
                key={sf.id}
                type="button"
                onClick={() => setStateFilter(sf.id)}
                className={`min-h-11 min-w-11 rounded-full px-3.5 text-[12px] font-semibold shrink-0 transition-colors ${
                  stateFilter === sf.id
                    ? "bg-[#111214] text-white"
                    : "bg-white text-[#525B69] diffuse-shadow"
                }`}
              >
                {sf.label}
              </button>
            ))}
          </div>

          {/* Selected Food Quick Log / Add-to-Basket Panel */}
          {selectedFood ? (
            <div className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-[17px] font-bold text-[#111214]">{selectedFood.name}</h3>
                  <p className="text-[12px] font-medium text-[#525B69] mt-0.5">
                    {formatFoodStateLabel(selectedFood.state)} · {selectedFood.source}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFood(null)}
                  className="min-h-11 min-w-11 -my-2 -mr-2 px-2 text-[12px] font-semibold text-[#525B69]"
                >
                  重选
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
                {(["breakfast", "lunch", "dinner", "snack"] as MealSlot[]).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setMealSlot(slot)}
                    className={`min-h-11 rounded-xl text-[12px] font-semibold ${
                      mealSlot === slot ? "bg-white text-[#111214] shadow-sm" : "text-[#525B69]"
                    }`}
                  >
                    {formatMealSlotLabel(slot)}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-[#F7F8FA] px-4 py-2">
                <span className="text-[13px] font-semibold text-[#525B69]">重量（克）</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="减少克重"
                    onClick={() => setGrams((g) => Math.max(10, g - 20))}
                    className="w-11 h-11 flex items-center justify-center text-[#111214]"
                  >
                    <span className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center">
                      <Minus className="w-4 h-4" />
                    </span>
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={2000}
                    value={grams}
                    onChange={(e) => setGrams(Math.max(1, Number(e.target.value) || 0))}
                    className="w-16 min-h-11 text-center text-[18px] font-extrabold text-[#111214] bg-transparent outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label="增加克重"
                    onClick={() => setGrams((g) => Math.min(2000, g + 20))}
                    className="w-11 h-11 flex items-center justify-center text-[#111214]"
                  >
                    <span className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                  </button>
                </div>
              </div>

              {selectedFood.servingSizeG &&
                (Math.abs(selectedFood.servingSizeG - 100) > 0.1 ||
                  (selectedFood.servingUnit && selectedFood.servingUnit !== "份")) && (
                  <div className="flex items-center gap-1.5 flex-wrap px-1">
                    {[0.5, 1, 1.5, 2].map((mult) => {
                      const unitLabel = selectedFood.servingUnit || "份";
                      const targetG = Math.max(5, Math.round((selectedFood.servingSizeG || 100) * mult));
                      return (
                        <button
                          key={mult}
                          type="button"
                          onClick={() => setGrams(targetG)}
                          className={`min-h-11 min-w-11 rounded-full px-3 text-[11px] font-semibold tabular-nums ${
                            grams === targetG ? "bg-[#111214] text-white" : "bg-[#F3F4F6] text-[#525B69]"
                          }`}
                        >
                          {mult}
                          {unitLabel} ({targetG}g)
                        </button>
                      );
                    })}
                  </div>
                )}

              <div className="grid grid-cols-4 gap-2 text-center rounded-2xl bg-[#F3F4F6] p-3 tabular-nums">
                <div>
                  <div className="text-[11px] text-[#525B69]">热量</div>
                  <div className="text-[16px] font-extrabold text-[#111214]">
                    {Math.round((selectedFood.kcalPer100g * grams) / 100)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#525B69]">蛋白</div>
                  <div className="text-[16px] font-extrabold text-[#10B981]">
                    {Math.round((selectedFood.proteinPer100g * grams) / 100)}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#525B69]">碳水</div>
                  <div className="text-[16px] font-extrabold text-[#F59E0B]">
                    {Math.round((selectedFood.carbsPer100g * grams) / 100)}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#525B69]">脂肪</div>
                  <div className="text-[16px] font-extrabold text-[#6366F1]">
                    {Math.round((selectedFood.fatPer100g * grams) / 100)}g
                  </div>
                </div>
              </div>

              {basket.length === 0 ? (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={addMealMutation.isPending}
                    onClick={() => addMealMutation.mutate()}
                    className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-transform"
                  >
                    <Check className="w-4 h-4" />
                    <span>{addMealMutation.isPending ? "记录中…" : `记入${formatMealSlotLabel(mealSlot)}`}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddToBasket}
                    className="w-full h-[44px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>加入本餐（继续加菜）</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleAddToBasket}
                  className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-transform"
                >
                  <Plus className="w-4 h-4" />
                  <span>加入本餐（当前已有 {basket.length} 项）</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto flex flex-col gap-2.5 pr-0.5">
                {isLoading ? (
                  <div className="rounded-[22px] bg-white p-6 text-center text-[13px] text-[#525B69]">
                    正在检索食物库…
                  </div>
                ) : foods.length === 0 ? (
                  <div className="rounded-[22px] bg-white p-6 text-center text-[13px] text-[#525B69]">
                    没有找到匹配食材，试试换个关键词或切换生熟态。
                  </div>
                ) : (
                  foods.map((food) => (
                    <button
                      key={food.id}
                      type="button"
                      onClick={() => {
                        setSelectedFood(food);
                        setGrams(
                          food.servingSizeG &&
                            (Math.abs(food.servingSizeG - 100) > 0.1 ||
                              (food.servingUnit && food.servingUnit !== "份"))
                            ? Math.round(food.servingSizeG)
                            : food.state === "dried"
                              ? 50
                              : 150
                        );
                      }}
                      className="w-full rounded-[22px] bg-white p-4 diffuse-shadow flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
                    >
                      <div className="min-w-0 flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[15px] font-bold text-[#111214] truncate">
                            {food.name}
                          </span>
                          {food.tier === 0 && (
                            <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#047857] shrink-0">
                              常用库
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[12px] font-medium text-[#525B69] tabular-nums">
                          <span>{formatFoodStateLabel(food.state)}</span>
                          <span>·</span>
                          <span>每 100g 含蛋白 {food.proteinPer100g}g</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-[16px] font-extrabold text-[#111214]">
                          {Math.round(food.kcalPer100g)}
                        </div>
                        <div className="text-[11px] font-medium text-[#525B69]">kcal</div>
                      </div>
                    </button>
                  ))
                )}
              </div>

              {/* Multi-item Meal Basket Summary Card */}
              {basket.length > 0 && (
                <div
                  data-testid="food-search-basket"
                  className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-3 shrink-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-bold text-[#111214]">
                      本餐已选（{basket.length} 项）
                    </span>
                    <span className="text-[13px] font-extrabold text-[#111214] tabular-nums">
                      {formatNumber(basketTotals.totalKcal)} kcal · 蛋白 {basketTotals.proteinG}g
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {basket.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => setBasket((prev) => prev.filter((x) => x.id !== it.id))}
                        className="min-h-11 inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-3 text-[11px] font-semibold text-[#111214] tabular-nums"
                      >
                        <span>
                          {it.name} {it.grams}g
                        </span>
                        <X className="w-3 h-3 text-[#525B69]" />
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#F3F4F6] p-0.5">
                    {OIL_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setOilChoice(opt.id)}
                        className={`min-h-11 rounded-lg text-[11px] font-semibold ${
                          oilChoice === opt.id
                            ? opt.id === "heavy"
                              ? "bg-[#FEF3C7] text-[#B45309]"
                              : "bg-white text-[#111214] shadow-xs"
                            : "text-[#525B69]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#525B69] tabular-nums px-0.5">
                    <span className="truncate">{formatOilNote(oilChoice, basketTotals.absorbedOilG, basketTotals.oilKcal)}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {(["breakfast", "lunch", "dinner", "snack"] as MealSlot[]).map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setMealSlot(slot)}
                          className={`min-h-11 min-w-11 rounded-lg text-[11px] font-semibold ${
                            mealSlot === slot ? "bg-[#111214] text-white" : "text-[#525B69]"
                          }`}
                        >
                          {formatMealSlotLabel(slot).slice(0, 1)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={addBasketMutation.isPending}
                    onClick={() => addBasketMutation.mutate()}
                    className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                  >
                    {addBasketMutation.isPending
                      ? "正在合并记入…"
                      : `合并记入${formatMealSlotLabel(mealSlot)}`}
                  </button>
                </div>
              )}
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
