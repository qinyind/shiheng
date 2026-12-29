import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Check, MapPin, ScanBarcode, Sparkles, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { FloatingNav } from "../components/FloatingNav";
import { formatNumber, formatSigned, parseMemorySummary, serializeMemorySummary } from "../lib/format";
import type { TrendPoint, WeeklyInsightsResponse } from "../api/types";

const ISO_WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"] as const;

function buildSmoothSvgChart(series: TrendPoint[]) {
  const validEmaEntries = series
    .map((pt, idx) => ({ pt, idx }))
    .filter(
      (entry): entry is { pt: TrendPoint & { emaWeightKg: number }; idx: number } =>
        typeof entry.pt.emaWeightKg === "number" && Number.isFinite(entry.pt.emaWeightKg)
    );

  if (validEmaEntries.length === 0) {
    return {
      hasChart: false,
      linePath: "",
      areaPath: "",
      dots: [] as Array<{ x: number; y: number; spike: boolean; date: string; kg: number }>,
      endPoint: null as { x: number; y: number } | null,
      spikeAnchorX: 255,
    };
  }

  const width = 310;
  const padX = 10;
  const topY = 16;
  const bottomY = 86;

  const allValues: number[] = [];
  for (const { pt } of validEmaEntries) {
    allValues.push(pt.emaWeightKg);
    if (typeof pt.rawWeightKg === "number" && Number.isFinite(pt.rawWeightKg)) {
      allValues.push(pt.rawWeightKg);
    }
  }
  const minVal = Math.min(...allValues) - 0.25;
  const maxVal = Math.max(...allValues) + 0.25;
  const span = Math.max(0.5, maxVal - minVal);

  const totalLen = Math.max(1, validEmaEntries.length);
  const mapX = (pos: number) =>
    totalLen === 1 ? width / 2 : padX + (pos / (totalLen - 1)) * (width - padX * 2);
  const mapY = (val: number) => bottomY - ((val - minVal) / span) * (bottomY - topY);

  const emaCoords = validEmaEntries.map(({ pt }, pos) => ({
    x: mapX(pos),
    y: mapY(pt.emaWeightKg),
  }));

  // Catmull-Rom 转平滑三次贝塞尔路径
  let linePath = `M ${emaCoords[0].x.toFixed(1)} ${emaCoords[0].y.toFixed(1)}`;
  for (let i = 0; i < emaCoords.length - 1; i += 1) {
    const p0 = emaCoords[Math.max(0, i - 1)];
    const p1 = emaCoords[i];
    const p2 = emaCoords[i + 1];
    const p3 = emaCoords[Math.min(emaCoords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    linePath += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  const last = emaCoords[emaCoords.length - 1];
  const areaPath =
    emaCoords.length >= 2
      ? `${linePath} L ${last.x.toFixed(1)} 96 L ${emaCoords[0].x.toFixed(1)} 96 Z`
      : "";

  const dots: Array<{ x: number; y: number; spike: boolean; date: string; kg: number }> = [];
  let spikeAnchorX = 255;
  validEmaEntries.forEach(({ pt }, pos) => {
    if (typeof pt.rawWeightKg !== "number" || !Number.isFinite(pt.rawWeightKg)) return;
    const isSpike = Boolean(pt.winsorized);
    const keep = isSpike || pos === 0 || pos === validEmaEntries.length - 1 || pos % 3 === 0;
    if (!keep) return;
    const x = mapX(pos);
    const y = mapY(pt.rawWeightKg);
    if (isSpike) spikeAnchorX = x;
    dots.push({ x, y, spike: isSpike, date: pt.date, kg: pt.rawWeightKg });
  });

  return {
    hasChart: validEmaEntries.length >= 2,
    linePath: validEmaEntries.length >= 2 ? linePath : "",
    areaPath,
    dots,
    endPoint: last,
    spikeAnchorX,
  };
}

export function TrendPage() {
  const {
    api,
    navigate,
    openAssistant,
    selectedDate,
    user,
    setScannedFoodsOpen,
    setTemplatesOpen,
    setSavedPlacesOpen,
    setWeightSheetOpen,
    showToast,
  } = useApp();
  const queryClient = useQueryClient();

  const [editingMemory, setEditingMemory] = useState(false);
  const [showSpikeNote, setShowSpikeNote] = useState(false);
  const [insightsDismissedLocal, setInsightsDismissedLocal] = useState(false);
  const [utensils, setUtensils] = useState("");
  const [staples, setStaples] = useState("");
  const [preferences, setPreferences] = useState("");

  const { data: trend } = useQuery({
    queryKey: ["trend", 20],
    queryFn: () => api.getTrend(20),
  });

  const { data: insights } = useQuery<WeeklyInsightsResponse>({
    queryKey: ["weekly-insights", selectedDate],
    queryFn: () => api.getWeeklyInsights(selectedDate),
  });

  const { data: memory } = useQuery({
    queryKey: ["memory"],
    queryFn: () => api.getMemory(),
  });

  const { data: profile } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile(),
  });

  const { data: templates = [] } = useQuery({
    queryKey: ["templates"],
    queryFn: () => api.getTemplates(),
  });

  const { data: savedPlaces = [] } = useQuery({
    queryKey: ["saved-places"],
    queryFn: () => api.getSavedPlaces(),
  });

  const { data: teamFoods = [] } = useQuery({
    queryKey: ["team-foods-count"],
    queryFn: async () => {
      const list = await api.searchFoods("", "all");
      return list.filter((f) => f.tier === 0 || Boolean(f.barcode));
    },
  });

  const applyCalibrationMutation = useMutation({
    mutationFn: () => api.applyTrendCalibration(),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      showToast(`已采纳新基准 ${formatNumber(res.targets.tdeeKcal)} kcal/日`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "采纳校准失败", "amber");
    },
  });

  const dismissInsightsMutation = useMutation({
    mutationFn: () =>
      api.dismissWeeklyInsights({ weekKey: insights?.weekKey, date: selectedDate }),
    onSuccess: () => {
      setInsightsDismissedLocal(true);
      void queryClient.invalidateQueries({ queryKey: ["weekly-insights", selectedDate] });
      showToast("已忽略本周复盘，下周日再见");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "操作失败", "amber");
    },
  });

  const saveMemoryMutation = useMutation({
    mutationFn: () =>
      api.updateMemory({
        summaryText: serializeMemorySummary({ utensils, staples, preferences }),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["memory"], updated);
      setEditingMemory(false);
      showToast("饮食记忆已更新，下次识餐自动生效", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存失败", "amber");
    },
  });

  const parsedMemory = useMemo(
    () => parseMemorySummary(memory?.summaryText ?? ""),
    [memory?.summaryText]
  );
  const chart = useMemo(() => buildSmoothSvgChart(trend?.series ?? []), [trend?.series]);
  const avatarChar = (profile?.profile.displayName || user?.displayName || "我").slice(0, 1);

  const startEditingMemory = () => {
    const clean = (v: string) => (v === "未填写" ? "" : v);
    setUtensils(clean(parsedMemory.utensils));
    setStaples(clean(parsedMemory.staples));
    setPreferences(clean(parsedMemory.preferences));
    setEditingMemory(true);
  };

  return (
    <div className="relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pt-5 pb-28 flex flex-col gap-4">
      {/* 1. Minimal Header */}
      <header className="flex items-center justify-between pt-1 pb-1">
        <h1 className="text-[28px] font-extrabold tracking-tight text-[#111214] leading-none">
          趋势
        </h1>

        <div className="flex items-center gap-1.5 -mr-1">
          <button
            type="button"
            onClick={() => setWeightSheetOpen(true)}
            className="min-h-11 min-w-11 inline-flex items-center justify-center active:scale-95 transition-transform"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 diffuse-shadow text-[12px] font-medium text-[#525B69]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
              <span>{trend?.syncedToday ? "今早体重已同步" : "记录今早体重"}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigate("profile")}
            aria-label="个人主页"
            className="w-11 h-11 flex items-center justify-center active:scale-95 transition-transform"
          >
            <span className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[13px] font-bold text-[#111214]">
              {avatarChar}
            </span>
          </button>
        </div>
      </header>

      {/* 2. Hero Borderless Pure-White 28px Squircle Card */}
      <section className="rounded-[28px] bg-white p-5 diffuse-shadow flex flex-col gap-4">
        {/* Top 2-Column Metric Anchor */}
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-[#525B69]">趋势体重</span>
            <div className="flex items-baseline gap-1">
              <span className="text-[32px] font-extrabold tracking-tight text-[#111214] tabular-nums leading-none">
                {typeof trend?.latestEmaKg === "number" ? trend.latestEmaKg.toFixed(1) : "—"}
              </span>
              <span className="text-[13px] font-semibold text-[#525B69]">kg</span>
            </div>
            <span className="inline-flex items-center self-start rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#047857] tabular-nums mt-0.5">
              {typeof trend?.weeklyDeltaKg === "number"
                ? formatSigned(trend.weeklyDeltaKg, " kg")
                : "待累计"}
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] font-medium text-[#525B69]">每日消耗</span>
              {trend?.calibration.tdeeSource && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    trend.calibration.tdeeSource === "calibrated"
                      ? "bg-[#ECFDF5] text-[#047857]"
                      : "bg-[#F3F4F6] text-[#525B69]"
                  }`}
                >
                  {trend.calibration.tdeeSource === "calibrated" ? "已校准" : "公式估算"}
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-[32px] font-extrabold tracking-tight text-[#111214] tabular-nums leading-none">
                {typeof trend?.calibration.estimatedTdeeKcal === "number"
                  ? formatNumber(trend.calibration.estimatedTdeeKcal)
                  : "—"}
              </span>
              <span className="text-[13px] font-semibold text-[#525B69]">kcal</span>
            </div>
            <span className="text-[11px] font-semibold text-[#525B69] tabular-nums mt-1">
              {trend?.calibration.nextAdjustLabel ?? "冷启动观察中"}
            </span>
          </div>
        </div>

        {/* Ultra-clean Modern SVG Smooth 20-Day EMA Curve + Annotation Pill */}
        {chart.hasChart ? (
          <div className="relative pt-7 pb-1">
            {trend?.fluctuation && (
              <button
                type="button"
                onClick={() => setShowSpikeNote((v) => !v)}
                className="absolute right-0 -top-2 min-h-11 min-w-11 inline-flex items-center justify-center active:scale-95 transition-transform"
              >
                <span className="rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-semibold text-[#525B69] tabular-nums">
                  {trend.fluctuation.label}
                </span>
              </button>
            )}

            <svg
              className="w-full h-[108px] overflow-visible"
              viewBox="0 0 310 100"
              fill="none"
              role="img"
              aria-label="20日平滑趋势体重曲线"
            >
              <defs>
                <linearGradient id="trendFade" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10B981" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
                </linearGradient>
              </defs>

              {chart.areaPath && <path d={chart.areaPath} fill="url(#trendFade)" />}

              {chart.dots.map((dot) =>
                dot.spike ? (
                  <g key={dot.date}>
                    <circle cx={dot.x} cy={dot.y} r="8" fill="#F59E0B" fillOpacity="0.16" />
                    <circle cx={dot.x} cy={dot.y} r="4.5" fill="#F59E0B" />
                  </g>
                ) : (
                  <circle key={dot.date} cx={dot.x} cy={dot.y} r="3.2" fill="#CBD5E1" />
                )
              )}

              {chart.linePath && (
                <path
                  d={chart.linePath}
                  stroke="#10B981"
                  strokeWidth="2.75"
                  strokeLinecap="round"
                />
              )}

              {chart.endPoint && (
                <circle
                  cx={chart.endPoint.x}
                  cy={chart.endPoint.y}
                  r="4.5"
                  fill="#10B981"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              )}
            </svg>

            {showSpikeNote && trend?.fluctuation && (
              <div className="mt-2 rounded-2xl bg-[#FEF7EC] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#78350F]">
                {trend.fluctuation.explanation}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#F7F8FA] p-5 flex flex-col items-center gap-2 text-center">
            <span className="text-[13px] font-semibold text-[#111214]">
              记录满 2 天晨起体重后自动生成平滑曲线
            </span>
            <button
              type="button"
              onClick={() => setWeightSheetOpen(true)}
              className="min-h-11 rounded-full bg-[#111214] px-5 text-[12px] font-semibold text-white"
            >
              记一次今早体重
            </button>
          </div>
        )}

        {/* Quiet Bottom Status Line + Calibration Apply / AI CTA */}
        {trend?.calibration.canApplyCalibration &&
          typeof trend.calibration.recommendedTdeeKcal === "number" && (
            <div
              data-testid="trend-apply-calibration"
              className="rounded-2xl bg-[#ECFDF5] px-3.5 py-2.5 flex items-center justify-between gap-2"
            >
              <span className="text-[12px] font-semibold text-[#065F46] tabular-nums">
                建议调至 {formatNumber(trend.calibration.recommendedTdeeKcal)} kcal
                {typeof trend.calibration.weeklyDeltaKcal === "number"
                  ? `（${trend.calibration.weeklyDeltaKcal > 0 ? `+${trend.calibration.weeklyDeltaKcal}` : trend.calibration.weeklyDeltaKcal}）`
                  : ""}
              </span>
              <button
                type="button"
                disabled={applyCalibrationMutation.isPending}
                onClick={() => applyCalibrationMutation.mutate()}
                className="min-h-11 min-w-11 -my-2 -mr-1 inline-flex items-center justify-center shrink-0 active:scale-95 transition-transform disabled:opacity-50"
              >
                <span className="rounded-full bg-[#111214] px-3 py-1.5 text-[11px] font-semibold text-white">
                  {applyCalibrationMutation.isPending ? "更新中…" : "采纳新基准"}
                </span>
              </button>
            </div>
          )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[12px] font-medium text-[#525B69] tabular-nums truncate">
            {trend?.calibration.statusNote ?? "连续记录饮食与体重后，每周自动微调消耗估算"}
          </span>
          <button
            type="button"
            onClick={() =>
              openAssistant({
                tab: "log",
                focusInput: true,
                prefillPrompt: "帮我结合档案和最近体重饮食复盘并校准每日热量基准",
              })
            }
            className="min-h-11 min-w-11 -my-2.5 -mr-2 px-2 inline-flex items-center justify-end text-[11px] font-semibold text-[#111214] shrink-0 active:opacity-70"
          >
            AI 帮我定标 ›
          </button>
        </div>
      </section>

      {/* 2.5 Low-Pressure Weekly Flexible Adherence & Hidden Patterns Card */}
      {insights &&
        insights.adherence &&
        insights.patternAnalysis &&
        !insights.dismissed &&
        !insightsDismissedLocal && (
        <section
          data-testid="weekly-insights-card"
          className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-1 min-w-0">
              <h2 className="text-[16px] font-bold text-[#111214]">本周节奏与发现</h2>
              <span
                className={`inline-flex items-center self-start rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  insights.adherence.achieved
                    ? "bg-[#ECFDF5] text-[#047857]"
                    : "bg-[#F3F4F6] text-[#525B69]"
                }`}
              >
                {insights.adherence.headline}
              </span>
            </div>

            <button
              type="button"
              disabled={dismissInsightsMutation.isPending}
              onClick={() => dismissInsightsMutation.mutate()}
              aria-label="忽略本周复盘"
              className="w-11 h-11 -mr-2 -mt-2 flex items-center justify-center text-[#525B69] shrink-0 active:scale-95 transition-transform"
            >
              <span className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center">
                <X className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>

          {/* 7 Minimalist Flexible Adherence Dots (Mon..Sun, non-punitive feast amber) */}
          <div className="grid grid-cols-7 gap-1 pt-0.5" aria-label="本周弹性达标七日点阵">
            {insights.adherence.days.slice(0, 7).map((day, idx) => {
              const label = ISO_WEEKDAY_LABELS[(day.weekday || idx + 1) - 1] ?? ISO_WEEKDAY_LABELS[idx];
              const dotClass =
                day.status === "green"
                  ? "bg-[#10B981]"
                  : day.status === "feast"
                    ? "bg-[#F59E0B]"
                    : day.status === "missed"
                      ? "bg-[#CBD5E1]"
                      : "bg-[#E5E7EB]";
              const statusText =
                day.status === "green"
                  ? "达标"
                  : day.status === "feast"
                    ? "聚餐翻篇"
                    : day.status === "missed"
                      ? "小幅偏离"
                      : "未记录";
              return (
                <div
                  key={day.date || idx}
                  title={`周${label} · ${statusText}`}
                  className="flex flex-col items-center gap-1.5"
                >
                  <span className="text-[11px] font-medium text-[#525B69]">{label}</span>
                  <span className={`w-3.5 h-3.5 rounded-full ${dotClass}`} />
                </div>
              );
            })}
          </div>

          {/* Cross-Week Deterministic Insights OR 14-Day Gentle Unlock Bar */}
          {insights.patternAnalysis.status === "insufficient_data" ? (
            <div className="rounded-[18px] bg-[#F3F4F6] px-3.5 py-3 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px] font-semibold text-[#525B69] tabular-nums">
                <span>跨周隐形漏洞归因</span>
                <span>
                  已累计 {insights.patternAnalysis.daysTracked}/
                  {insights.patternAnalysis.minRequiredDays} 天，满两周自动开启
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[#E5E7EB] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#111214] transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (insights.patternAnalysis.daysTracked /
                          Math.max(1, insights.patternAnalysis.minRequiredDays)) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          ) : insights.patternAnalysis.patterns.length > 0 ? (
            <div className="flex flex-col gap-2">
              {insights.patternAnalysis.patterns.slice(0, 2).map((pattern) => (
                <div
                  key={pattern.code}
                  className={`rounded-[18px] px-3.5 py-3 flex flex-col gap-1 ${
                    pattern.severity === "warning" ? "bg-[#FEF7EC]" : "bg-[#F7F8FA]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <Sparkles
                      className={`w-3.5 h-3.5 shrink-0 ${
                        pattern.severity === "warning" ? "text-[#B45309]" : "text-[#10B981]"
                      }`}
                    />
                    <span className="text-[13px] font-bold text-[#111214]">{pattern.title}</span>
                  </div>
                  <p className="text-[12px] leading-relaxed text-[#525B69]">{pattern.detail}</p>
                  {pattern.suggestion && (
                    <p className="text-[11px] font-semibold text-[#111214] pt-0.5">
                      下周建议：{pattern.suggestion}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            insights.summaryLines.length > 0 && (
              <p className="rounded-[18px] bg-[#F7F8FA] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#525B69]">
                {insights.summaryLines[0]}
              </p>
            )
          )}
        </section>
      )}

      {/* 3. Second Section: 饮食记忆 */}
      <section className="rounded-[24px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-bold text-[#111214]">饮食记忆</h2>
          {!editingMemory ? (
            <button
              type="button"
              onClick={startEditingMemory}
              className="min-h-11 min-w-11 -my-2.5 -mr-2 px-2 inline-flex items-center justify-end text-[13px] font-semibold text-[#525B69] active:text-[#111214]"
            >
              编辑
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setEditingMemory(false)}
              className="min-h-11 min-w-11 -my-2.5 -mr-2 px-2 inline-flex items-center justify-end text-[13px] font-semibold text-[#525B69]"
            >
              取消
            </button>
          )}
        </div>

        {editingMemory ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMemoryMutation.mutate();
            }}
            className="flex flex-col gap-3"
          >
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#525B69]">常用餐具</span>
              <input
                type="text"
                value={utensils}
                onChange={(e) => setUtensils(e.target.value)}
                placeholder="例如：家用小碗装满约 150g 熟米饭"
                className="min-h-11 rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#525B69]">常备食材</span>
              <input
                type="text"
                value={staples}
                onChange={(e) => setStaples(e.target.value)}
                placeholder="例如：鸡胸肉、全麦吐司、无糖豆浆"
                className="min-h-11 rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#525B69]">习惯口味</span>
              <input
                type="text"
                value={preferences}
                onChange={(e) => setPreferences(e.target.value)}
                placeholder="例如：外食偏爱少油、不吃香菜"
                className="min-h-11 rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={saveMemoryMutation.isPending}
              className="h-[44px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>{saveMemoryMutation.isPending ? "保存中…" : "保存记忆"}</span>
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-2.5 text-[13px]">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium text-[#525B69] shrink-0">常用餐具</span>
              <span className="font-semibold text-[#111214] text-right">
                {parsedMemory.utensils}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium text-[#525B69] shrink-0">常备食材</span>
              <span className="font-semibold text-[#111214] text-right">
                {parsedMemory.staples}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium text-[#525B69] shrink-0">习惯口味</span>
              <span className="font-semibold text-[#111214] text-right">
                {parsedMemory.preferences}
              </span>
            </div>
          </div>
        )}
      </section>

      {/* 4. Bottom 3-Column Borderless White Bento Mini-Cards */}
      <section className="grid grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => setScannedFoodsOpen(true)}
          className="rounded-[22px] bg-white p-3.5 diffuse-shadow flex flex-col items-start gap-2.5 text-left active:scale-[0.99] transition-transform"
        >
          <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
            <ScanBarcode className="w-4 h-4" strokeWidth={2} />
          </span>
          <div className="flex flex-col gap-0.5 min-w-0 w-full">
            <span className="text-[13px] font-bold text-[#111214] truncate">扫码食物库</span>
            <span className="text-[11px] font-medium text-[#525B69] tabular-nums truncate">
              {teamFoods.length} 项已存
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTemplatesOpen(true)}
          className="rounded-[22px] bg-white p-3.5 diffuse-shadow flex flex-col items-start gap-2.5 text-left active:scale-[0.99] transition-transform"
        >
          <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
            <Bookmark className="w-4 h-4" strokeWidth={2} />
          </span>
          <div className="flex flex-col gap-0.5 min-w-0 w-full">
            <span className="text-[13px] font-bold text-[#111214] truncate">常吃模板</span>
            <span className="text-[11px] font-medium text-[#525B69] tabular-nums truncate">
              {templates.length} 套快记
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSavedPlacesOpen(true)}
          className="rounded-[22px] bg-white p-3.5 diffuse-shadow flex flex-col items-start gap-2.5 text-left active:scale-[0.99] transition-transform"
        >
          <span className="w-8 h-8 rounded-full bg-[#ECFDF5] flex items-center justify-center text-[#047857]">
            <MapPin className="w-4 h-4" strokeWidth={2} />
          </span>
          <div className="flex flex-col gap-0.5 min-w-0 w-full">
            <span className="text-[13px] font-bold text-[#111214] truncate">好店白名单</span>
            <span className="text-[11px] font-medium text-[#525B69] tabular-nums truncate">
              {savedPlaces.length} 家好店
            </span>
          </div>
        </button>
      </section>

      <FloatingNav activeTab="trend" />
    </div>
  );
}
