import { useEffect, useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, MapPin, Sparkles, Utensils, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import type { NearbyPlaceRecord } from "../api/types";

interface PlaceDishDrawerProps {
  place: NearbyPlaceRecord | null;
  onClose: () => void;
  onSaved?: (updatedPlace: NearbyPlaceRecord) => void;
}

export function PlaceDishDrawer({ place, onClose, onSaved }: PlaceDishDrawerProps) {
  const { api, selectedDate, showToast } = useApp();
  const queryClient = useQueryClient();

  const { data: todayData } = useQuery({
    queryKey: ["today", selectedDate],
    queryFn: () => api.getToday(selectedDate),
    enabled: Boolean(place),
  });
  const recentMeals = todayData?.meals ?? [];

  const [dishName, setDishName] = useState("");
  const [grams, setGrams] = useState("320");
  const [kcal, setKcal] = useState("480");
  const [proteinG, setProteinG] = useState("42");
  const [carbsG, setCarbsG] = useState("45");
  const [fatG, setFatG] = useState("13");
  const [oilNote, setOilNote] = useState("清淡控油");

  useEffect(() => {
    if (!place) return;
    const firstChain = place.chainMatches?.[0];
    const firstRec = place.aiSuggestion?.recommendedDishes?.[0];
    if (firstChain) {
      setDishName(firstChain.name);
      setGrams(String(firstChain.grams ?? 320));
      setKcal(String(Math.round(firstChain.kcal)));
      setProteinG(String(Math.round(firstChain.proteinG)));
      setCarbsG(String(Math.round(firstChain.carbsG)));
      setFatG(String(Math.round(firstChain.fatG)));
      setOilNote(firstChain.tip || "去酱控油");
    } else {
      setDishName(firstRec || "");
      setGrams("320");
      setKcal("480");
      setProteinG("42");
      setCarbsG("45");
      setFatG("13");
      setOilNote(
        place.oilRating === "light"
          ? "少油清淡"
          : place.oilRating === "heavy"
            ? "偏油注意控量"
            : "常规控油",
      );
    }
  }, [place]);

  const saveDishMutation = useMutation({
    mutationFn: () => {
      if (!place) throw new Error("未选择门店");
      return api.addPlaceDish(place.poiId, {
        name: dishName.trim(),
        grams: Math.max(20, Number(grams) || 300),
        kcal: Math.max(10, Number(kcal) || 0),
        proteinG: Math.max(0, Number(proteinG) || 0),
        carbsG: Math.max(0, Number(carbsG) || 0),
        fatG: Math.max(0, Number(fatG) || 0),
        oilNote: oilNote.trim() || undefined,
        place: {
          poiId: place.poiId,
          name: place.name,
          category: place.category ?? undefined,
          address: place.address ?? undefined,
          lat: place.lat ?? undefined,
          lng: place.lng ?? undefined,
          avgCostCny: place.avgCostCny ?? undefined,
          businessHours: place.businessHours ?? undefined,
          fitnessScore: place.fitnessScore ?? undefined,
          oilRating: place.oilRating ?? undefined,
        },
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      void queryClient.invalidateQueries({ queryKey: ["nearby-places"] });
      showToast(`已记录「${res.dish.name}」并绑定到该好店`, "success");
      onSaved?.(res.place);
      onClose();
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存实测菜品失败", "amber");
    },
  });

  const chainPresets = (place?.chainMatches ?? []).map((item) => ({
    label: item.name,
    grams: item.grams ?? 320,
    kcal: item.kcal,
    proteinG: item.proteinG,
    carbsG: item.carbsG,
    fatG: item.fatG,
    oilNote: item.tip || "控油推荐",
  }));
  const seenPresetKeys = new Set(chainPresets.map((p) => p.label.trim().toLowerCase()));
  const aiPresets =
    place?.aiSuggestion?.source === "chain_db"
      ? []
      : (place?.aiSuggestion?.recommendedDishes ?? [])
          .filter((title) => {
            const key = title.trim().toLowerCase();
            if (!key || seenPresetKeys.has(key)) return false;
            seenPresetKeys.add(key);
            return true;
          })
          .slice(0, 2)
          .map((title) => ({
            label: title,
            grams: 320,
            kcal: 480,
            proteinG: 40,
            carbsG: 46,
            fatG: 13,
            oilNote: "实测控油",
          }));
  const quickPresets = [...chainPresets, ...aiPresets].slice(0, 3);

  return (
    <Drawer.Root open={Boolean(place)} onOpenChange={(open) => !open && onClose()}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[88dvh] rounded-t-[32px] bg-[#F3F4F6] px-5 pt-3 pb-7 safe-pb sheet-shadow flex flex-col gap-4 outline-none overflow-y-auto"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Drawer.Title className="text-[20px] font-extrabold text-[#111214] leading-tight">
                记录实测菜品
              </Drawer.Title>
              {place && (
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#525B69] mt-1 truncate">
                  <MapPin className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  <span className="truncate">{place.name}</span>
                  {typeof place.avgCostCny === "number" && (
                    <span className="tabular-nums shrink-0">· 人均 ¥{place.avgCostCny}</span>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭记录实测菜"
              className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#525B69] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* One-tap import from today's logged meals (no manual macro typing!) */}
          {recentMeals.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-[#525B69] px-0.5">
                从今日已记餐食一键填入
              </span>
              <div className="flex flex-wrap gap-1.5">
                {recentMeals.slice(0, 4).map((meal) => (
                  <button
                    key={meal.id}
                    type="button"
                    onClick={() => {
                      setDishName(meal.title);
                      const sumG =
                        meal.totalGrams ||
                        meal.items.reduce((s, it) => s + (it.grams || 0), 0) ||
                        320;
                      setGrams(String(Math.round(sumG)));
                      setKcal(String(Math.round(meal.kcal)));
                      setProteinG(String(Math.round(meal.proteinG)));
                      setCarbsG(String(Math.round(meal.carbsG)));
                      setFatG(String(Math.round(meal.fatG)));
                      setOilNote(
                        meal.rinsed
                          ? "过水去油"
                          : meal.oilTier === "light"
                            ? "少油清淡"
                            : meal.oilTier === "heavy"
                              ? "偏油注意控量"
                              : "常规控油",
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 diffuse-shadow text-[12px] font-semibold text-[#111214] active:scale-95 transition-transform"
                  >
                    <Utensils className="w-3 h-3 text-[#525B69]" />
                    <span className="truncate max-w-[160px]">{meal.title}</span>
                    <span className="text-[11px] text-[#525B69] tabular-nums">
                      {Math.round(meal.kcal)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Quick-fill chips from chain DB / AI recommendation */}
          {quickPresets.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {quickPresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setDishName(preset.label);
                    setGrams(String(preset.grams));
                    setKcal(String(Math.round(preset.kcal)));
                    setProteinG(String(Math.round(preset.proteinG)));
                    setCarbsG(String(Math.round(preset.carbsG)));
                    setFatG(String(Math.round(preset.fatG)));
                    setOilNote(preset.oilNote);
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 diffuse-shadow text-[12px] font-semibold text-[#111214] active:scale-95 transition-transform"
                >
                  <Sparkles className="w-3 h-3 text-[#10B981]" />
                  <span className="truncate max-w-[220px]">{preset.label}</span>
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (dishName.trim()) saveDishMutation.mutate();
            }}
            className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
          >
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#525B69]">菜品名称</span>
              <input
                type="text"
                required
                value={dishName}
                onChange={(e) => setDishName(e.target.value)}
                placeholder="例如：吊龙+匙仁清汤拼盘、板烧鸡腿堡去酱"
                className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[14px] font-semibold text-[#111214] placeholder-[#8E96A3] outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-2.5 tabular-nums">
              <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#525B69]">总热量 (kcal)</span>
                <input
                  type="number"
                  required
                  min={10}
                  value={kcal}
                  onChange={(e) => setKcal(e.target.value)}
                  className="bg-transparent text-[18px] font-extrabold text-[#111214] outline-none"
                />
              </label>

              <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#525B69]">份量估算 (g)</span>
                <input
                  type="number"
                  min={20}
                  value={grams}
                  onChange={(e) => setGrams(e.target.value)}
                  className="bg-transparent text-[18px] font-extrabold text-[#111214] outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2.5 tabular-nums">
              <label className="rounded-2xl bg-[#ECFDF5] px-3 py-2.5 flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-[#047857]">蛋白 (g)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={proteinG}
                  onChange={(e) => setProteinG(e.target.value)}
                  className="bg-transparent text-[16px] font-extrabold text-[#111214] outline-none"
                />
              </label>

              <label className="rounded-2xl bg-[#FEF7EC] px-3 py-2.5 flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-[#B45309]">碳水 (g)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={carbsG}
                  onChange={(e) => setCarbsG(e.target.value)}
                  className="bg-transparent text-[16px] font-extrabold text-[#111214] outline-none"
                />
              </label>

              <label className="rounded-2xl bg-[#EEF2FF] px-3 py-2.5 flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-[#4338CA]">脂肪 (g)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={fatG}
                  onChange={(e) => setFatG(e.target.value)}
                  className="bg-transparent text-[16px] font-extrabold text-[#111214] outline-none"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#525B69]">控油与点单备注</span>
              <input
                type="text"
                value={oilNote}
                onChange={(e) => setOilNote(e.target.value)}
                placeholder="例如：去皮去酱、少放半碗饭"
                className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-2.5 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
              />
            </label>

            <button
              type="submit"
              disabled={saveDishMutation.isPending}
              className="w-full h-[50px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[15px] font-semibold flex items-center justify-center gap-1.5 mt-1 active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{saveDishMutation.isPending ? "保存中…" : "绑定至该门店白名单"}</span>
            </button>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
