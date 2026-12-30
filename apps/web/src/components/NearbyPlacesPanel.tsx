import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LocateFixed, MapPin, Plus, Sparkles, Utensils } from "lucide-react";
import { useApp } from "../state/AppContext";
import { formatNumber, inferCurrentMealSlot } from "../lib/format";
import { formatDistanceLabel } from "../lib/weekUtils";
import { PlaceDishDrawer } from "./PlaceDishDrawer";
import type { NearbyPlaceRecord, NearbyPlacesResponse } from "../api/types";

const BUDGET_PILLS: Array<{ label: string; value: number | undefined }> = [
  { label: "不限人均", value: undefined },
  { label: "¥35内", value: 35 },
  { label: "¥60内", value: 60 },
  { label: "¥100内", value: 100 },
];

const DEMO_COORDS = { lat: 31.2304, lng: 121.4737 };

export function NearbyPlacesPanel() {
  const { api, mode, selectedDate, nearbyCoords, setNearbyCoords, navigate, showToast } = useApp();
  const queryClient = useQueryClient();
  const isDemo = mode === "demo";

  const coords = nearbyCoords ?? (isDemo ? DEMO_COORDS : null);
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [budgetCny, setBudgetCny] = useState<number | undefined>(undefined);
  const [radiusM, setRadiusM] = useState<number>(1500);
  const [dishDrawerPlace, setDishDrawerPlace] = useState<NearbyPlaceRecord | null>(null);

  // Saved places always load independently so even without GPS/Amap key user sees their whitelist
  const { data: savedFallback = [] } = useQuery({
    queryKey: ["saved-places"],
    queryFn: () => api.getSavedPlaces(),
  });

  const {
    data: nearby,
    isLoading: nearbyLoading,
    isFetching: nearbyFetching,
    refetch: refetchNearby,
  } = useQuery<NearbyPlacesResponse>({
    queryKey: [
      "nearby-places",
      coords?.lat,
      coords?.lng,
      radiusM,
      budgetCny ?? "all",
      selectedDate,
    ],
    queryFn: () =>
      api.searchNearbyPlaces({
        lat: coords!.lat,
        lng: coords!.lng,
        radiusM,
        budgetCny,
        mealSlot: inferCurrentMealSlot(),
        date: selectedDate,
      }),
    enabled: Boolean(coords),
  });

  useEffect(() => {
    if (isDemo && !nearbyCoords) {
      setNearbyCoords(DEMO_COORDS);
    }
  }, [isDemo, nearbyCoords, setNearbyCoords]);

  const requestCurrentLocation = () => {
    if (isDemo) {
      setNearbyCoords(DEMO_COORDS);
      setGeoNotice(null);
      showToast("已使用演示定位刷新周边好店");
      void refetchNearby();
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoNotice("当前浏览器不支持定位，仍可随时查看并复点你已沉淀的好店白名单。");
      return;
    }

    setLocating(true);
    setGeoNotice(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const nextCoords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        const sameCoords =
          coords !== null && coords.lat === nextCoords.lat && coords.lng === nextCoords.lng;
        setNearbyCoords(nextCoords);
        if (sameCoords) {
          void refetchNearby();
        }
      },
      () => {
        setLocating(false);
        setGeoNotice("未开启定位权限，已为你保留已存好店白名单；开启定位后可探索附近门店。");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  };

  const quickLogDishMutation = useMutation({
    mutationFn: ({ poiId, dishId }: { poiId: string; dishId: string }) =>
      api.logPlaceDish(poiId, dishId, {
        logDate: selectedDate,
        mealSlot: inferCurrentMealSlot(),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      void queryClient.invalidateQueries({ queryKey: ["saved-places"] });
      void queryClient.invalidateQueries({ queryKey: ["nearby-places"] });
      showToast(`已复点记入「${res.meal.title}」`, "success");
      navigate("today");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "一键复点失败", "amber");
    },
  });

  const savedPlaces = nearby ? nearby.savedPlaces : savedFallback;
  const discoveredPlaces = nearby?.discoveredPlaces ?? [];
  const showAmapNotice = nearby && !nearby.amapConfigured;

  return (
    <div className="flex flex-col gap-3.5">
      {/* Location & Per-capita Budget Control Card */}
      <section className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214] shrink-0">
              <MapPin className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-[#111214] truncate">
                {coords
                  ? isDemo
                    ? "已定位 · 演示商圈周边"
                    : "已获取当前定位"
                  : "开启定位探索周边好店"}
              </div>
              <div className="text-[11px] font-medium text-[#525B69] tabular-nums">
                {coords
                  ? `搜索半径 ${radiusM >= 1000 ? `${(radiusM / 1000).toFixed(1)}km` : `${radiusM}m`}${
                      nearby?.cacheHit ? " · 周边已缓存" : ""
                    }`
                  : "支持高德周边识别与实地沉淀复用"}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={locating || nearbyFetching}
            onClick={requestCurrentLocation}
            className="rounded-full bg-[#111214] px-3 py-1.5 text-[12px] font-semibold text-white flex items-center gap-1 shrink-0 active:scale-95 transition-transform disabled:opacity-50"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>
              {locating
                ? "定位中…"
                : nearbyFetching
                  ? "刷新中…"
                  : coords
                    ? "重新定位"
                    : "使用当前定位"}
            </span>
          </button>
        </div>

        {/* Budget & Radius Pill Strip */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {BUDGET_PILLS.map((pill) => {
              const active = budgetCny === pill.value;
              return (
                <button
                  key={pill.label}
                  type="button"
                  onClick={() => setBudgetCny(pill.value)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors tabular-nums ${
                    active ? "bg-[#111214] text-white" : "bg-[#F3F4F6] text-[#525B69]"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setRadiusM((r) => (r === 1500 ? 3000 : r === 3000 ? 1000 : 1500))}
            className="rounded-full bg-[#ECEEF2] px-2.5 py-1 text-[11px] font-semibold text-[#111214] tabular-nums shrink-0"
          >
            {radiusM / 1000}km
          </button>
        </div>

        {(geoNotice || showAmapNotice || nearby?.notice) && (
          <div className="rounded-2xl bg-[#FEF7EC] px-3.5 py-2.5 text-[12px] leading-relaxed font-medium text-[#92400E]">
            {geoNotice ||
              nearby?.notice ||
              "当前服务端未配置高德地图 Key，仍可随时查看并一键复点你已存的好店。"}
          </div>
        )}
      </section>

      {/* Pinned Section: 去过的好店 */}
      {savedPlaces.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981]" />
              <h2 className="text-[14px] font-bold text-[#111214]">去过的好店</h2>
            </div>
            <span className="text-[12px] font-medium text-[#525B69] tabular-nums">
              {savedPlaces.length} 家已验证
            </span>
          </div>

          {savedPlaces.map((place) => (
            <div
              key={place.poiId}
              className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="text-[15px] font-bold text-[#111214] truncate">{place.name}</h3>
                  <div className="flex items-center flex-wrap gap-1.5 text-[12px] font-medium text-[#525B69] tabular-nums mt-1">
                    <span>
                      {formatDistanceLabel(place.distanceM)}
                      {typeof place.avgCostCny === "number" ? ` · 人均 ¥${place.avgCostCny}` : ""}
                      {place.visitCount > 0 ? ` · 去过 ${place.visitCount} 次` : ""}
                    </span>
                    {typeof place.fitScore === "number" && (
                      <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#047857] shrink-0">
                        贴合 {Math.round(place.fitScore)}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setDishDrawerPlace(place)}
                  className="rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-semibold text-[#111214] flex items-center gap-1 shrink-0 active:scale-95 transition-transform"
                >
                  <Plus className="w-3 h-3" />
                  <span>新增实测菜</span>
                </button>
              </div>

              {place.dishes.length > 0 && (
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
                        <div className="text-[11px] font-medium text-[#525B69] tabular-nums mt-0.5">
                          {formatNumber(dish.kcal)} kcal · 蛋白 {Math.round(dish.proteinG)}g · 脂肪{" "}
                          {Math.round(dish.fatG)}g
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={quickLogDishMutation.isPending}
                        onClick={() =>
                          quickLogDishMutation.mutate({ poiId: place.poiId, dishId: dish.id })
                        }
                        className="rounded-full bg-[#111214] px-3 py-1.5 text-[11px] font-semibold text-white shrink-0 active:scale-95 transition-transform disabled:opacity-50"
                      >
                        一键复点记账
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Explore Section: 附近发现 */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[14px] font-bold text-[#111214]">附近发现</h2>
          {discoveredPlaces.length > 0 && (
            <span className="text-[12px] font-medium text-[#525B69] tabular-nums">
              {discoveredPlaces.length} 家高蛋白友好
            </span>
          )}
        </div>

        {nearbyLoading ? (
          <div className="flex flex-col gap-2.5">
            {[1, 2].map((k) => (
              <div key={k} className="h-[132px] rounded-[24px] bg-white/75 animate-pulse" />
            ))}
          </div>
        ) : !coords ? (
          <div className="rounded-[24px] bg-white p-5 diffuse-shadow flex flex-col items-center text-center gap-2.5">
            <span className="w-10 h-10 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]">
              <Utensils className="w-5 h-5" />
            </span>
            <p className="text-[13px] font-medium text-[#525B69] leading-relaxed">
              点击上方「使用当前定位」，按今晚剩余热量与蛋白缺口筛选附近可点的餐厅与便利店。
            </p>
          </div>
        ) : discoveredPlaces.length === 0 ? (
          <div className="rounded-[24px] bg-white p-5 diffuse-shadow text-center text-[13px] font-medium text-[#525B69]">
            {showAmapNotice
              ? "未启用周边探索，你仍可直接复用上方已存好店。"
              : "当前范围与预算内暂无更多新店，试试放宽人均预算或切换搜索半径。"}
          </div>
        ) : (
          discoveredPlaces.map((place) => {
            const chainItem = place.chainMatches?.[0];
            const score = place.fitnessScore ?? place.fitScore;
            return (
              <div
                key={place.poiId}
                className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-bold text-[#111214] truncate">{place.name}</h3>
                    <div className="text-[12px] font-medium text-[#525B69] tabular-nums mt-0.5 truncate">
                      {formatDistanceLabel(place.distanceM)}
                      {place.category ? ` · ${place.category}` : ""}
                      {typeof place.avgCostCny === "number" ? ` · 人均 ¥${place.avgCostCny}` : ""}
                    </div>
                  </div>
                  {typeof score === "number" && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums shrink-0 ${
                        score >= 85 ? "bg-[#ECFDF5] text-[#047857]" : "bg-[#F3F4F6] text-[#525B69]"
                      }`}
                    >
                      友好度 {Math.round(score)}
                    </span>
                  )}
                </div>

                {/* Matched evergreen chain dish OR AI recommendation */}
                {chainItem && (
                  <div className="rounded-2xl bg-[#ECFDF5] px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12px] font-bold text-[#047857] truncate">
                        长青单品 · {chainItem.name}
                      </div>
                      <div className="text-[11px] font-medium text-[#065F46] tabular-nums mt-0.5">
                        {formatNumber(chainItem.kcal)} kcal · 蛋白 {Math.round(chainItem.proteinG)}g
                        · 脂肪 {Math.round(chainItem.fatG)}g
                      </div>
                    </div>
                  </div>
                )}

                {place.aiSuggestion && (
                  <div className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex flex-col gap-1.5">
                    <div className="flex items-start gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
                      <p className="text-[12px] leading-relaxed font-medium text-[#111214]">
                        {place.aiSuggestion.summary}
                      </p>
                    </div>
                    {place.aiSuggestion.avoidTips.length > 0 && (
                      <p className="text-[11px] leading-relaxed font-medium text-[#B45309] pl-5">
                        避坑：{place.aiSuggestion.avoidTips[0]}
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setDishDrawerPlace(place)}
                  className="w-full h-[42px] rounded-2xl bg-[#ECEEF2] hover:bg-[#E2E5EC] text-[#111214] text-[13px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>去过了 · 记录实测菜</span>
                </button>
              </div>
            );
          })
        )}
      </section>

      <PlaceDishDrawer place={dishDrawerPlace} onClose={() => setDishDrawerPlace(null)} />
    </div>
  );
}
