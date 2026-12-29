import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronUp } from "lucide-react";
import { useApp } from "../state/AppContext";
import type { RemediationOptionCode } from "../api/types";
import { formatNumber } from "../lib/format";

export function RecoveryPage() {
  const { api, mode, selectedDate, navigate, showToast } = useApp();
  const queryClient = useQueryClient();

  const [selectedOption, setSelectedOption] = useState<RemediationOptionCode>("A");
  const [showSafety, setShowSafety] = useState(false);
  const [customExcessKcal, setCustomExcessKcal] = useState<number | undefined>(
    mode === "demo" ? 560 : undefined
  );

  const { data: preview, isLoading } = useQuery({
    queryKey: ["remediation-preview", selectedDate, mode, customExcessKcal ?? "auto"],
    queryFn: () =>
      api.previewRemediation({
        date: selectedDate,
        ...(typeof customExcessKcal === "number" ? { excessKcal: customExcessKcal } : {}),
        spreadDays: 3,
      }),
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      api.applyRemediation({
        date: selectedDate,
        optionCode: selectedOption,
        ...(typeof preview?.excessKcal === "number" && preview.excessKcal > 0
          ? { excessKcal: preview.excessKcal }
          : {}),
        spreadDays: 3,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      const chosen = preview?.options.find((o) => o.code === selectedOption);
      showToast(`已采用「${chosen?.title ?? "恢复方案"}」`, "success");
      navigate("today");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "应用恢复方案失败", "amber");
    },
  });

  const excessKcal = preview?.excessKcal ?? 0;
  const noExcessYet = !isLoading && preview !== undefined && excessKcal <= 0;

  return (
    <div className="relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pt-5 pb-8 safe-pb flex flex-col justify-between gap-5">
      <div className="flex flex-col gap-4">
        {/* 1. Minimal Header */}
        <header className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => navigate("today")}
            aria-label="返回今日"
            className="w-11 h-11 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
          >
            <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>
          <h1 className="text-[22px] font-bold tracking-tight text-[#111214] leading-none">
            聚餐恢复
          </h1>
        </header>

        {/* 2. Top Calm Anti-Guilt Soft-Apricot Squircle Card (or Zero-Excess Calm State) */}
        {noExcessYet ? (
          <section className="rounded-[26px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[19px] font-extrabold tracking-tight text-[#111214]">
                今日热量仍在预算内
              </h2>
              <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-bold text-[#047857] shrink-0">
                节奏很稳
              </span>
            </div>
            <p className="text-[13px] leading-[1.55] font-medium text-[#525B69] text-pretty">
              目前尚未超出今日预算，无需任何扣减或补救；如果刚结束一顿还没记账的聚餐，可以先估算超额预览温和方案。
            </p>
            <button
              type="button"
              onClick={() => setCustomExcessKcal(560)}
              className="self-start min-h-11 rounded-full bg-[#F3F4F6] px-4 py-2 text-[12px] font-semibold text-[#111214] active:scale-95 transition-transform"
            >
              按聚餐多吃约 560 kcal 预览方案
            </button>
          </section>
        ) : (
          <section className="rounded-[26px] bg-[#FEF7EC] p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[20px] font-extrabold tracking-tight text-[#111214] tabular-nums">
                全周预算仅多出 {preview?.weeklyImpactPct ?? 0}%
              </h2>
              <span className="inline-flex items-center rounded-full bg-[#FDE8C8] px-2.5 py-1 text-[11px] font-bold text-[#92400E] tabular-nums shrink-0">
                +{formatNumber(excessKcal)} kcal
              </span>
            </div>

            {/* Compact 7-day horizontal budget bar */}
            <div className="w-full h-2.5 rounded-full bg-[#F5E6CE] overflow-hidden flex items-center">
              <div className="h-full rounded-l-full bg-[#D97706]" style={{ width: "78%" }} />
              <div
                className="h-full rounded-r-full bg-[#F59E0B]"
                style={{
                  width: `${Math.min(22, Math.max(4, Math.round((preview?.weeklyImpactPct ?? 0) * 1.6)))}%`,
                }}
              />
            </div>

            <p className="text-[13px] leading-[1.55] font-medium text-[#78350F] text-pretty">
              今晚约多吃 {formatNumber(excessKcal)} kcal，次日体重上涨多为水分，不必节食。
            </p>
          </section>
        )}

        {/* Optional Protein Rescue Hint (only when protein deficit > 15g) */}
        {preview?.proteinRescue?.triggered && (
          <div className="rounded-[20px] bg-white px-4 py-3 diffuse-shadow text-[13px] font-medium text-[#525B69]">
            {preview.proteinRescue.suggestion}
          </div>
        )}

        {/* 3. Three Borderless Pure-White Selectable Radio Cards */}
        <section className="flex flex-col gap-3" role="radiogroup" aria-label="选择恢复方案">
          {isLoading
            ? [1, 2, 3].map((k) => (
                <div key={k} className="h-[88px] rounded-[24px] bg-white/70 animate-pulse" />
              ))
            : (preview?.options ?? []).map((opt) => {
                const isSelected = selectedOption === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelectedOption(opt.code)}
                    className={`w-full text-left rounded-[24px] bg-white p-4 flex items-start justify-between gap-3 transition-shadow ${
                      isSelected ? "ring-2 ring-[#111214]" : "diffuse-shadow"
                    }`}
                  >
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[16px] font-bold text-[#111214]">{opt.title}</span>
                        {opt.recommended && (
                          <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#047857]">
                            推荐
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] leading-[1.5] text-[#525B69] text-pretty">
                        {opt.description}
                      </p>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected ? "bg-[#111214]" : "bg-[#ECEEF2]"
                      }`}
                    >
                      {isSelected && <span className="w-2 h-2 rounded-full bg-white" />}
                    </span>
                  </button>
                );
              })}
        </section>

        {/* 4. Progressive Disclosure Link */}
        <div className="flex flex-col items-center">
          <button
            type="button"
            onClick={() => setShowSafety((v) => !v)}
            className="inline-flex items-center gap-1 min-h-11 px-3 text-[12px] font-medium text-[#525B69]"
          >
            <span>{showSafety ? "收起安全底线与折算说明" : "查看安全底线与折算说明"}</span>
            {showSafety ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          {showSafety && (
            <div className="w-full mt-2 rounded-2xl bg-white p-4 diffuse-shadow text-[12px] leading-relaxed text-[#525B69] text-pretty tabular-nums flex flex-col gap-1.5">
              <p>
                所有微调方案均自动锁死最低蛋白与健康脂肪底线，不会触发过低热量限制；聚餐日权重会在 20 日趋势线中自动平滑。
              </p>
              {preview?.safetyFloors && (
                <p className="text-[#8E96A3]">
                  当前底线：热量 ≥ {formatNumber(preview.safetyFloors.minKcal)} kcal · 蛋白 ≥{" "}
                  {preview.safetyFloors.minProteinG}g · 脂肪 ≥{" "}
                  {preview.safetyFloors.minFatRegularG}g · 单日扣减封顶{" "}
                  {preview.safetyFloors.maxDailyDeductionKcal ?? 300} kcal（运动净耗按代谢代偿系数 0.72 折算）。
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 5. Clean Single Bottom CTA Area */}
      <div className="flex flex-col gap-2 pt-2">
        {noExcessYet ? (
          <button
            type="button"
            onClick={() => navigate("today")}
            className="w-full h-[50px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform"
          >
            返回今日
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={applyMutation.isPending || isLoading}
              onClick={() => applyMutation.mutate()}
              className="w-full h-[50px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              {applyMutation.isPending ? "正在应用…" : "采用此方案"}
            </button>
            <button
              type="button"
              onClick={() => navigate("today")}
              className="w-full min-h-11 rounded-2xl text-[#525B69] text-[14px] font-medium"
            >
              先这样
            </button>
          </>
        )}
      </div>
    </div>
  );
}
