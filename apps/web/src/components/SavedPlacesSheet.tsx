import { useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Compass, MapPin, Plus, Trash2, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { formatNumber, inferCurrentMealSlot } from "../lib/format";
import { PlaceDishDrawer } from "./PlaceDishDrawer";
import type { NearbyPlaceRecord } from "../api/types";

export function SavedPlacesSheet() {
  const { savedPlacesOpen, setSavedPlacesOpen, openAssistant, api, selectedDate, showToast } =
    useApp();
  const queryClient = useQueryClient();
  const [dishTargetPlace, setDishTargetPlace] = useState<NearbyPlaceRecord | null>(null);

  const { data: places = [], isLoading } = useQuery({
    queryKey: ["saved-places"],
    queryFn: () => api.getSavedPlaces(),
    enabled: savedPlacesOpen,
  });

  const logDishMutation = useMutation({
    mutationFn: ({ poiId, dishId }: { poiId: string; dishId: string }) =>
      api.logPlaceDish(poiId, dishId, {
        logDate: selectedDate,
        mealSlot: inferCurrentMealSlot(),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      showToast(`已记入「${res.meal.title}」`, "success");
      setSavedPlacesOpen(false);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "复点记账失败", "amber");
    },
  });

  const deleteDishMutation = useMutation({
    mutationFn: ({ poiId, dishId }: { poiId: string; dishId: string }) =>
      api.deletePlaceDish(poiId, dishId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      void queryClient.invalidateQueries({ queryKey: ["nearby-places"] });
      showToast("已删除该实测菜品");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "删除失败", "amber");
    },
  });

  const deletePlaceMutation = useMutation({
    mutationFn: (poiId: string) => api.deleteSavedPlace(poiId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      void queryClient.invalidateQueries({ queryKey: ["nearby-places"] });
      showToast("已移出好店白名单");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "移除门店失败", "amber");
    },
  });

  return (
    <>
      <Drawer.Root open={savedPlacesOpen} onOpenChange={setSavedPlacesOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
          <Drawer.Content
            aria-describedby={undefined}
            className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] h-[84dvh] rounded-t-[32px] bg-[#F3F4F6] px-5 pt-3 pb-6 safe-pb sheet-shadow flex flex-col gap-4 outline-none"
          >
            <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

            <div className="flex items-center justify-between shrink-0">
              <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
                好店白名单
              </Drawer.Title>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSavedPlacesOpen(false);
                    openAssistant({ tab: "decide", decideMode: "nearby" });
                  }}
                  className="rounded-full bg-[#111214] px-3 py-1.5 text-[12px] font-semibold text-white flex items-center gap-1 active:scale-95 transition-transform"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>附近找店</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSavedPlacesOpen(false)}
                  aria-label="关闭好店白名单"
                  className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#525B69]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto flex flex-col gap-3 pr-0.5">
              {isLoading ? (
                <div className="rounded-[24px] bg-white p-6 diffuse-shadow text-center text-[13px] text-[#525B69]">
                  加载好店列表…
                </div>
              ) : places.length === 0 ? (
                <div className="rounded-[26px] bg-white p-6 diffuse-shadow flex flex-col items-center text-center gap-3">
                  <span className="w-11 h-11 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
                    <MapPin className="w-5 h-5" />
                  </span>
                  <div className="flex flex-col gap-1">
                    <span className="text-[15px] font-bold text-[#111214]">
                      还没有沉淀过的外食好店
                    </span>
                    <span className="text-[12px] leading-relaxed text-[#525B69]">
                      在「助手 ·
                      附近找店」里挑一家店吃过之后记录实测菜品，下次路过即可一键复点记账。
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSavedPlacesOpen(false);
                      openAssistant({ tab: "decide", decideMode: "nearby" });
                    }}
                    className="rounded-full bg-[#111214] px-4 py-2 text-[13px] font-semibold text-white"
                  >
                    去附近找一家好店
                  </button>
                </div>
              ) : (
                places.map((place) => (
                  <div
                    key={place.poiId}
                    className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
                          <h3 className="text-[15px] font-bold text-[#111214] truncate">
                            {place.name}
                          </h3>
                        </div>
                        <p className="text-[12px] font-medium text-[#525B69] tabular-nums mt-0.5 truncate">
                          {place.category || "外食好店"}
                          {typeof place.avgCostCny === "number"
                            ? ` · 人均 ¥${place.avgCostCny}`
                            : ""}
                          {place.visitCount > 0 ? ` · 去过 ${place.visitCount} 次` : ""}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setDishTargetPlace(place)}
                          className="rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-semibold text-[#111214] flex items-center gap-1 active:scale-95 transition-transform"
                        >
                          <Plus className="w-3 h-3" />
                          <span>加菜</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletePlaceMutation.isPending}
                          onClick={() => deletePlaceMutation.mutate(place.poiId)}
                          aria-label={`移出${place.name}`}
                          className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#DC2626] active:scale-95 transition-transform"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {place.dishes.length === 0 ? (
                      <div className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 text-[12px] text-[#525B69]">
                        暂无绑定菜品，点右上角「加菜」沉淀吃过的高蛋白菜。
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {place.dishes.map((dish) => (
                          <div
                            key={dish.id}
                            className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-bold text-[#111214] truncate">
                                {dish.name}
                              </div>
                              <div className="text-[11px] font-medium text-[#525B69] tabular-nums mt-0.5 truncate">
                                {formatNumber(dish.kcal)} kcal · 蛋白 {Math.round(dish.proteinG)}g ·
                                脂肪 {Math.round(dish.fatG)}g
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={logDishMutation.isPending}
                                onClick={() =>
                                  logDishMutation.mutate({ poiId: place.poiId, dishId: dish.id })
                                }
                                className="rounded-full bg-[#111214] px-3 py-1.5 text-[11px] font-semibold text-white active:scale-95 transition-transform disabled:opacity-50"
                              >
                                一键记今日
                              </button>
                              <button
                                type="button"
                                disabled={deleteDishMutation.isPending}
                                onClick={() =>
                                  deleteDishMutation.mutate({ poiId: place.poiId, dishId: dish.id })
                                }
                                aria-label={`删除${dish.name}`}
                                className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-[#DC2626] active:scale-95 transition-transform"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      <PlaceDishDrawer place={dishTargetPlace} onClose={() => setDishTargetPlace(null)} />
    </>
  );
}
