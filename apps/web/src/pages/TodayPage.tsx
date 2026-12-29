import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Dumbbell, Moon, Sparkles, Utensils, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { FloatingNav } from "../components/FloatingNav";
import { HeroCalorieRing, MiniMacroRing } from "../components/ProgressRing";
import { MealDetailSheet } from "../components/MealDetailSheet";
import { formatChineseMonthDay, formatNumber, formatTimeHm } from "../lib/format";
import { formatLocalIsoDate, parseIsoDateLocal } from "../lib/weekUtils";
import type { MealRecord, TodayHandoffAction } from "../api/types";

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = parseIsoDateLocal(isoDate);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalIsoDate(dt);
}

export function TodayPage() {
  const {
    api,
    todayDate,
    selectedDate,
    setSelectedDate,
    setPlanWeekStart,
    navigate,
    openAssistant,
    setQuickLogOpen,
    user,
    showToast,
  } = useApp();
  const queryClient = useQueryClient();
  const [selectedMeal, setSelectedMeal] = useState<MealRecord | null>(null);
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<Set<string>>(() => new Set());

  const isToday = selectedDate === todayDate;
  const isYesterday = selectedDate === shiftIsoDate(todayDate, -1);
  const canGoNext = selectedDate < todayDate;

  const { data: today, isLoading } = useQuery({
    queryKey: ["today", selectedDate],
    queryFn: () => api.getToday(selectedDate),
  });

  const { data: profile } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile(),
  });

  const toggleDayTypeMutation = useMutation({
    mutationFn: () => {
      const next = today?.dayType === "training" ? "rest" : "training";
      return api.updateDayStatus(selectedDate, { dayType: next });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["today", selectedDate], updated);
      showToast(
        updated.dayType === "training"
          ? "已切换为力训日，已提高碳水配额"
          : "已切换为休息日，已调整当日预算"
      );
    },
  });

  const handoffMutation = useMutation({
    mutationFn: (action: TodayHandoffAction) =>
      api.resolveTodayHandoff({ date: selectedDate, action }),
    onSuccess: (updated, action) => {
      queryClient.setQueryData(["today", selectedDate], updated);
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      if (action === "mark_rough") {
        showToast("昨日已标为漏记，不计入 14 天代谢定标", "success");
      } else if (action === "flip_page") {
        showToast("昨日已直接翻篇，今日按常规节奏执行", "success");
      } else if (action === "gentle_spread") {
        showToast("已开启 3 天温和微调，严守蛋白与代谢底线", "success");
      } else if (action === "confirm_trained") {
        showToast("已确认昨日完训", "success");
      } else if (action === "defer_training_to_today") {
        showToast("已将力训顺延至今日，碳水配额已同步上调", "success");
      }
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "处理失败，请重试", "amber");
    },
  });

  const avatarChar = (profile?.profile?.displayName || user?.displayName || "我").slice(0, 1);
  const isTraining = (today?.dayType ?? "training") === "training";
  const remainingKcal = today?.remaining.kcal ?? 0;
  const overBudget = Boolean(today) && remainingKcal < 0;
  const dayLabel = isToday ? "今天" : isYesterday ? "昨天" : formatChineseMonthDay(selectedDate);

  return (
    <div className="relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pt-5 pb-28 flex flex-col gap-4">
      {/* 1. Ultra-clean minimal top bar with date stepper */}
      <header className="flex items-center justify-between gap-1 pt-1 pb-1">
        <div className="flex items-center gap-0 min-w-0 -ml-2">
          <button
            type="button"
            onClick={() => setSelectedDate(shiftIsoDate(selectedDate, -1))}
            aria-label="前一天"
            className="w-11 h-11 flex items-center justify-center text-[#525B69] active:scale-95 transition-transform shrink-0"
          >
            <span className="w-8 h-8 rounded-full bg-white/85 diffuse-shadow flex items-center justify-center">
              <ChevronLeft className="w-4 h-4" strokeWidth={2.2} />
            </span>
          </button>

          <div className="flex flex-col items-center justify-center leading-tight min-w-[48px]">
            <h1
              className={`${
                isToday || isYesterday ? "text-[22px]" : "text-[18px]"
              } font-extrabold tracking-tight text-[#111214] leading-none whitespace-nowrap`}
            >
              {dayLabel}
            </h1>
            {isToday ? (
              <span className="mt-1 text-[10px] font-medium text-[#525B69] tabular-nums leading-none whitespace-nowrap">
                {formatChineseMonthDay(selectedDate)}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setSelectedDate(todayDate)}
                className="-my-2.5 min-h-11 min-w-11 inline-flex items-center justify-center active:scale-95 transition-transform whitespace-nowrap"
              >
                <span className="rounded-full bg-[#111214] px-2 py-0.5 text-[10px] font-semibold text-white leading-none">
                  回今天
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={!canGoNext}
            onClick={() => setSelectedDate(shiftIsoDate(selectedDate, 1))}
            aria-label="后一天"
            className="w-11 h-11 flex items-center justify-center text-[#525B69] active:scale-95 transition-transform disabled:opacity-35 shrink-0"
          >
            <span className="w-8 h-8 rounded-full bg-white/85 diffuse-shadow flex items-center justify-center">
              <ChevronRight className="w-4 h-4" strokeWidth={2.2} />
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0 -mr-1">
          <button
            type="button"
            onClick={() => navigate("plan")}
            aria-label="周计划"
            className="min-h-11 min-w-11 inline-flex items-center justify-center active:scale-95 transition-transform shrink-0 whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1.5 diffuse-shadow text-[12px] font-semibold text-[#111214]">
              <CalendarDays className="w-3.5 h-3.5 text-[#111214]" strokeWidth={2.1} />
              <span>周计划</span>
            </span>
          </button>

          <button
            type="button"
            disabled={toggleDayTypeMutation.isPending}
            onClick={() => toggleDayTypeMutation.mutate()}
            aria-label="切换力训日或休息日"
            className="min-h-11 min-w-11 inline-flex items-center justify-center active:scale-95 transition-transform shrink-0 whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E8EAEE] px-2.5 py-1.5 text-[12px] font-semibold text-[#111214]">
              {isTraining ? (
                <Dumbbell className="w-3.5 h-3.5 text-[#111214]" strokeWidth={2.1} />
              ) : (
                <Moon className="w-3.5 h-3.5 text-[#525B69]" strokeWidth={2.1} />
              )}
              <span>{isTraining ? "力训日" : "休息日"}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigate("profile")}
            aria-label="个人主页"
            className="w-11 h-11 flex items-center justify-center active:scale-95 transition-transform shrink-0"
          >
            <span className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[13px] font-bold text-[#111214]">
              {avatarChar}
            </span>
          </button>
        </div>
      </header>

      {/* 2. Hero Energy + 3-Column Macro Bento */}
      <section className="flex flex-col gap-3">
        <div className="rounded-[28px] bg-white p-6 diffuse-shadow flex items-center justify-between gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-[12px] font-medium text-[#525B69] tracking-wide">
              {overBudget
                ? isToday
                  ? "今日超出预算"
                  : "当日超出预算"
                : isToday
                  ? "今日剩余热量"
                  : "当日剩余热量"}
            </span>
            <div className="flex items-baseline gap-1.5">
              <span
                className={`text-[54px] font-extrabold tracking-[-0.04em] leading-none tabular-nums ${
                  overBudget ? "text-[#B45309]" : "text-[#111214]"
                }`}
              >
                {isLoading ? "—" : formatNumber(Math.abs(remainingKcal))}
              </span>
              <span className="text-[14px] font-semibold text-[#525B69]">kcal</span>
            </div>
            <span className="text-[12px] font-medium text-[#525B69] tabular-nums mt-0.5">
              目标 {today ? formatNumber(today.targets.kcal) : "—"} · 已摄入{" "}
              {today ? formatNumber(today.consumed.kcal) : "—"}
            </span>
            {today?.activeRemediation && (
              <button
                type="button"
                onClick={() => navigate("recovery")}
                className="-my-1.5 self-start min-h-11 inline-flex items-center"
              >
                <span className="inline-flex items-center rounded-full bg-[#FEF7EC] px-2.5 py-1 text-[11px] font-semibold text-[#92400E] tabular-nums">
                  {today.activeRemediation.title}（{today.activeRemediation.dailyDeltaKcal} kcal/日）
                </span>
              </button>
            )}
            {today?.schedule?.eventType === "feast" && today.schedule.preFeastBuffer && (
              <button
                type="button"
                onClick={() => navigate("plan")}
                className="-my-1.5 self-start min-h-11 inline-flex items-center"
              >
                <span className="inline-flex items-center rounded-full bg-[#FEF7EC] px-2.5 py-1 text-[11px] font-semibold text-[#92400E] tabular-nums">
                  聚餐已预留 {today.schedule.preFeastBuffer.cappedBufferKcal} kcal 缓冲
                </span>
              </button>
            )}
          </div>

          <HeroCalorieRing
            percent={today?.progress.kcalPct ?? 0}
            overBudget={overBudget}
          />
        </div>

        {/* Pre-Feast Daytime Quota Strip (when today has feast buffer) */}
        {today?.schedule?.eventType === "feast" && today.schedule.preFeastBuffer && (
          <button
            type="button"
            onClick={() => {
              const dt = parseIsoDateLocal(selectedDate);
              const dow = dt.getDay();
              dt.setDate(dt.getDate() + (dow === 0 ? -6 : 1 - dow));
              setPlanWeekStart(formatLocalIsoDate(dt));
              navigate("plan");
            }}
            className="w-full rounded-[22px] bg-[#FEF7EC] px-4 py-3 flex items-center justify-between gap-2 text-left active:scale-[0.99] transition-transform"
          >
            <div className="min-w-0 flex flex-col gap-0.5">
              <span className="text-[13px] font-bold text-[#92400E]">
                今晚聚餐 · 已预留 {today.schedule.preFeastBuffer.cappedBufferKcal} kcal 缓冲
              </span>
              <span className="text-[12px] font-medium text-[#78350F] tabular-nums">
                早饭约 {today.schedule.preFeastBuffer.breakfastTargetKcal} · 午饭约{" "}
                {today.schedule.preFeastBuffer.lunchTargetKcal}，留{" "}
                {formatNumber(today.schedule.preFeastBuffer.dinnerBudgetKcal)} kcal 给晚宴
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-[#92400E] shrink-0" />
          </button>
        )}

        {/* 3-Column Macro Bento Mini-Cards */}
        <div className="grid grid-cols-3 gap-3">
          {/* Protein */}
          <div className="rounded-[22px] bg-white p-3.5 diffuse-shadow flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[#525B69]">蛋白质</span>
              <MiniMacroRing
                percent={today?.progress.proteinPct ?? 0}
                trackColor="#E5F7F0"
                strokeColor="#10B981"
              />
            </div>
            <div className="flex items-baseline gap-0.5">
              <span className="text-[11px] font-medium text-[#525B69] mr-1">
                {(today?.remaining.proteinG ?? 0) < 0 ? "超" : "剩"}
              </span>
              <span className="text-[22px] font-extrabold text-[#111214] tabular-nums leading-none tracking-tight">
                {Math.abs(today?.remaining.proteinG ?? 0)}
              </span>
              <span className="text-[12px] font-semibold text-[#525B69]">g</span>
            </div>
          </div>

          {/* Carbs */}
          <div className="rounded-[22px] bg-white p-3.5 diffuse-shadow flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[#525B69]">碳水</span>
              <MiniMacroRing
                percent={today?.progress.carbsPct ?? 0}
                trackColor="#FEF3C7"
                strokeColor="#F59E0B"
              />
            </div>
            <div className="flex items-baseline gap-0.5">
              <span className="text-[11px] font-medium text-[#525B69] mr-1">
                {(today?.remaining.carbsG ?? 0) < 0 ? "超" : "剩"}
              </span>
              <span className="text-[22px] font-extrabold text-[#111214] tabular-nums leading-none tracking-tight">
                {Math.abs(today?.remaining.carbsG ?? 0)}
              </span>
              <span className="text-[12px] font-semibold text-[#525B69]">g</span>
            </div>
          </div>

          {/* Fat */}
          <div className="rounded-[22px] bg-white p-3.5 diffuse-shadow flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[#525B69]">脂肪</span>
              <MiniMacroRing
                percent={today?.progress.fatPct ?? 0}
                trackColor="#E0E7FF"
                strokeColor="#6366F1"
              />
            </div>
            <div className="flex items-baseline gap-0.5">
              <span className="text-[11px] font-medium text-[#525B69] mr-1">
                {(today?.remaining.fatG ?? 0) < 0 ? "超" : "剩"}
              </span>
              <span className="text-[22px] font-extrabold text-[#111214] tabular-nums leading-none tracking-tight">
                {Math.abs(today?.remaining.fatG ?? 0)}
              </span>
              <span className="text-[12px] font-semibold text-[#525B69]">g</span>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Morning Adaptive Handoff + Single-Line AI Whisper Card + Meal List */}
      <section className="flex flex-col gap-3 mt-1">
        {isToday && today?.yesterdayHandoff && (
          <div
            data-testid="morning-handoff-card"
            className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    today.yesterdayHandoff.kind === "training_check"
                      ? "bg-[#10B981]"
                      : "bg-[#F59E0B]"
                  }`}
                />
                <h2 className="text-[14px] font-bold text-[#111214] tabular-nums leading-snug">
                  {today.yesterdayHandoff.headline}
                </h2>
              </div>
              <button
                type="button"
                aria-label="忽略昨日衔接提示"
                disabled={handoffMutation.isPending}
                onClick={() => handoffMutation.mutate("dismiss")}
                className="w-11 h-11 -mr-2 -mt-2 flex items-center justify-center text-[#525B69] shrink-0 active:scale-95 transition-transform"
              >
                <span className="w-7 h-7 rounded-full bg-[#F3F4F6] flex items-center justify-center">
                  <X className="w-3.5 h-3.5" />
                </span>
              </button>
            </div>

            <p className="text-[12px] text-[#525B69] leading-relaxed tabular-nums">
              {today.yesterdayHandoff.description}
            </p>

            {today.yesterdayHandoff.kind === "incomplete_log" && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={handoffMutation.isPending}
                  onClick={() => handoffMutation.mutate("mark_rough")}
                  className="min-h-11 rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  标为漏记
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const yd = today.yesterdayHandoff!.yesterdayDate;
                    openAssistant({
                      tab: "log",
                      focusInput: true,
                      prefillPrompt: `补记昨天（${yd}）漏记的餐食：`,
                    });
                  }}
                  className="min-h-11 rounded-2xl bg-[#111214] text-white text-[13px] font-semibold active:scale-[0.99] transition-transform"
                >
                  去助手补记
                </button>
              </div>
            )}

            {today.yesterdayHandoff.kind === "excess_budget" && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={handoffMutation.isPending}
                  onClick={() => handoffMutation.mutate("flip_page")}
                  className="min-h-11 rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  直接翻篇
                </button>
                <button
                  type="button"
                  disabled={handoffMutation.isPending}
                  onClick={() => handoffMutation.mutate("gentle_spread")}
                  className="min-h-11 rounded-2xl bg-[#111214] text-white text-[13px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  分 3 天温和摊平
                </button>
              </div>
            )}

            {today.yesterdayHandoff.kind === "training_check" && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={handoffMutation.isPending}
                  onClick={() => handoffMutation.mutate("confirm_trained")}
                  className="min-h-11 rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  已练完
                </button>
                <button
                  type="button"
                  disabled={handoffMutation.isPending}
                  onClick={() => handoffMutation.mutate("defer_training_to_today")}
                  className="min-h-11 rounded-2xl bg-[#111214] text-white text-[13px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  没练，顺延到今天
                </button>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            if (overBudget) {
              navigate("recovery");
            } else {
              openAssistant({
                tab: "decide",
                decideMode: today?.suggestion?.targetMode ?? "fridge",
              });
            }
          }}
          className="w-full rounded-[20px] bg-white/85 px-4 py-3.5 diffuse-shadow flex items-center justify-between text-left active:scale-[0.99] transition-transform"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                overBudget ? "bg-[#FEF7EC]" : "bg-[#ECFDF5]"
              }`}
            >
              <Sparkles
                className={`w-3.5 h-3.5 ${overBudget ? "text-[#D97706]" : "text-[#10B981]"}`}
                strokeWidth={2.2}
              />
            </span>
            <span className="text-[13px] font-medium text-[#374151] truncate">
              {today?.suggestion?.text ?? "按今日剩余预算 · 看看此刻吃什么"}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-[#525B69] shrink-0 ml-2" />
        </button>

        {/* Section Label */}
        <div className="flex items-center justify-between px-1 pt-1">
          <span className="text-[13px] font-semibold text-[#525B69]">
            {isToday ? "今日已记" : "当日已记"}
          </span>
          <span className="text-[12px] font-medium text-[#525B69] tabular-nums">
            {today?.meals.length ?? 0} 餐
          </span>
        </div>

        {/* Meal Photo Rows */}
        {!isLoading && (today?.meals.length ?? 0) === 0 ? (
          <button
            type="button"
            onClick={() => setQuickLogOpen(true)}
            className="rounded-[24px] bg-white p-6 diffuse-shadow flex flex-col items-center gap-2 text-center active:scale-[0.99] transition-transform"
          >
            <span className="w-11 h-11 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
              <Utensils className="w-5 h-5" />
            </span>
            <span className="text-[15px] font-bold text-[#111214]">
              {isToday ? "还没有记录今天的餐食" : "这一天还没有记录餐食"}
            </span>
            <span className="text-[12px] font-medium text-[#525B69]">
              {isToday ? "点右下角 + 拍照、说一句或复用昨天的午饭" : "点右下角 + 补记这一天的餐食"}
            </span>
          </button>
        ) : (
          <div className="flex flex-col gap-3">
            {(today?.meals ?? []).map((meal) => (
              <button
                key={meal.id}
                type="button"
                onClick={() => setSelectedMeal(meal)}
                className="w-full rounded-[24px] bg-white p-3.5 diffuse-shadow flex items-center gap-3.5 text-left active:scale-[0.99] transition-transform"
              >
                {meal.photoUrl && !brokenPhotoIds.has(meal.id) ? (
                  <img
                    src={meal.photoUrl}
                    alt={meal.title}
                    onError={() =>
                      setBrokenPhotoIds((prev) => {
                        const next = new Set(prev);
                        next.add(meal.id);
                        return next;
                      })
                    }
                    className="w-16 h-16 rounded-[18px] object-cover shrink-0 bg-[#E5E7EB]"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-[18px] bg-[#F3F4F6] flex items-center justify-center text-[#525B69] shrink-0">
                    <Utensils className="w-6 h-6" strokeWidth={1.8} />
                  </div>
                )}

                <div className="flex-1 min-w-0 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[#111214] truncate">{meal.title}</h2>
                    <span className="text-[12px] font-medium text-[#525B69] tabular-nums shrink-0">
                      {formatTimeHm(meal.loggedAt)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[13px] text-[#6B7280] tabular-nums">
                    <span className="font-semibold text-[#111214]">
                      {formatNumber(meal.kcal)} kcal
                    </span>
                    {meal.oilTier === "heavy" && !meal.rinsed && (
                      <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                        偏油
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 text-[11px] font-medium text-[#5C6470] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                      蛋 {Math.round(meal.proteinG)}g
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                      碳 {Math.round(meal.carbsG)}g
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                      脂 {Math.round(meal.fatG)}g
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <FloatingNav activeTab="today" />
      <MealDetailSheet meal={selectedMeal} onClose={() => setSelectedMeal(null)} />
    </div>
  );
}
