import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Check, ScanBarcode } from "lucide-react";
import { useApp } from "../state/AppContext";
import { FloatingNav } from "../components/FloatingNav";
import { WeightLogSheet } from "../components/WeightLogSheet";
import { formatNumber, formatSigned, parseMemorySummary, serializeMemorySummary } from "../lib/format";
import type { TrendPoint } from "../api/types";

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
    user,
    setScannedFoodsOpen,
    setTemplatesOpen,
    setWeightSheetOpen,
    showToast,
  } = useApp();
  const queryClient = useQueryClient();

  const [editingMemory, setEditingMemory] = useState(false);
  const [showSpikeNote, setShowSpikeNote] = useState(false);
  const [utensils, setUtensils] = useState("");
  const [staples, setStaples] = useState("");
  const [preferences, setPreferences] = useState("");

  const { data: trend } = useQuery({
    queryKey: ["trend", 20],
    queryFn: () => api.getTrend(20),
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

  const { data: teamFoods = [] } = useQuery({
    queryKey: ["team-foods-count"],
    queryFn: async () => {
      const list = await api.searchFoods("", "all");
      return list.filter((f) => f.tier === 0 || Boolean(f.barcode));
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
  const avatarChar = (profile?.profile.displayName || user?.displayName || "陈").slice(0, 1);

  const startEditingMemory = () => {
    setUtensils(parsedMemory.utensils);
    setStaples(parsedMemory.staples);
    setPreferences(parsedMemory.preferences);
    setEditingMemory(true);
  };

  return (
    <div className="relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pt-5 pb-28 flex flex-col gap-4">
      {/* 1. Minimal Header */}
      <header className="flex items-center justify-between pt-1 pb-1">
        <h1 className="text-[28px] font-extrabold tracking-tight text-[#111214] leading-none">
          趋势
        </h1>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setWeightSheetOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 diffuse-shadow text-[12px] font-medium text-[#525B69] active:scale-95 transition-transform"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span>{trend?.syncedToday ? "今早体重已同步" : "记录今早体重"}</span>
          </button>

          <button
            type="button"
            onClick={() => navigate("profile")}
            aria-label="个人主页"
            className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[13px] font-bold text-[#111214] active:scale-95 transition-transform"
          >
            {avatarChar}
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
            <span className="text-[12px] font-medium text-[#525B69]">每日消耗</span>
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
                className="absolute right-2 top-0 rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-semibold text-[#525B69] tabular-nums active:scale-95 transition-transform"
              >
                {trend.fluctuation.label}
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
              className="rounded-full bg-[#111214] px-4 py-1.5 text-[12px] font-semibold text-white"
            >
              记一次今早体重
            </button>
          </div>
        )}

        {/* Quiet Bottom Status Line */}
        <div className="text-[12px] font-medium text-[#525B69] tabular-nums pt-0.5">
          {trend?.calibration.statusNote ?? "连续记录饮食与体重后，每周自动微调消耗估算"}
        </div>
      </section>

      {/* 3. Second Section: 饮食记忆 */}
      <section className="rounded-[24px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-bold text-[#111214]">饮食记忆</h2>
          {!editingMemory ? (
            <button
              type="button"
              onClick={startEditingMemory}
              className="text-[13px] font-semibold text-[#525B69] active:text-[#111214]"
            >
              编辑
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setEditingMemory(false)}
              className="text-[13px] font-semibold text-[#525B69]"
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
                className="rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] font-medium text-[#111214] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#525B69]">常备食材</span>
              <input
                type="text"
                value={staples}
                onChange={(e) => setStaples(e.target.value)}
                className="rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] font-medium text-[#111214] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#525B69]">习惯口味</span>
              <input
                type="text"
                value={preferences}
                onChange={(e) => setPreferences(e.target.value)}
                className="rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] font-medium text-[#111214] outline-none"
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

      {/* 4. Bottom 2-Column Borderless White Bento Mini-Cards */}
      <section className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setScannedFoodsOpen(true)}
          className="rounded-[22px] bg-white p-4 diffuse-shadow flex flex-col items-start gap-2.5 text-left active:scale-[0.99] transition-transform"
        >
          <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
            <ScanBarcode className="w-4 h-4" strokeWidth={2} />
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-bold text-[#111214]">扫码食物库</span>
            <span className="text-[12px] font-medium text-[#525B69] tabular-nums">
              {teamFoods.length} 项已存
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTemplatesOpen(true)}
          className="rounded-[22px] bg-white p-4 diffuse-shadow flex flex-col items-start gap-2.5 text-left active:scale-[0.99] transition-transform"
        >
          <span className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
            <Bookmark className="w-4 h-4" strokeWidth={2} />
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-bold text-[#111214]">常吃模板</span>
            <span className="text-[12px] font-medium text-[#525B69] tabular-nums">
              {templates.length} 套快记
            </span>
          </div>
        </button>
      </section>

      <FloatingNav activeTab="trend" />
      <WeightLogSheet defaultWeightKg={trend?.latestWeightKg ?? profile?.profile.weightKg ?? 70} />
    </div>
  );
}
