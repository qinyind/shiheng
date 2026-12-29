import { useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, ShieldCheck, Target, Trash2, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { IosSwitch } from "../components/IosSwitch";
import { ShortcutModal } from "../components/ShortcutModal";
import { RomGuideSheet } from "../components/RomGuideSheet";
import { goalLabel } from "../lib/format";
import {
  ACTIVITY_LEVEL_OPTIONS,
  estimatePreviewTargets,
  type ActivityLevel,
} from "../lib/targetPreview";
import {
  detectRuntimePlatform,
  subscribeWebPush,
  syncAndroidLocalAlarms,
} from "../lib/nativeBridge";
import type { BmrFormula, GoalType } from "../api/types";

export function ProfilePage() {
  const { api, mode, navigate, openAssistant, signOut, showToast } = useApp();
  const queryClient = useQueryClient();

  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [shortcutOpen, setShortcutOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [romGuideOpen, setRomGuideOpen] = useState(false);

  const { data: profileData } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile(),
  });

  const { data: reminders } = useQuery({
    queryKey: ["reminders"],
    queryFn: () => api.getReminders(),
  });

  const { data: aiStatus } = useQuery({
    queryKey: ["ai-status"],
    queryFn: () => api.getAiStatus(),
  });

  // Profile edit form state
  const [displayName, setDisplayName] = useState("");
  const [sex, setSex] = useState<"male" | "female">("male");
  const [age, setAge] = useState("28");
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>("light");
  const [goal, setGoal] = useState<GoalType>("cut");
  const [goalRatePct, setGoalRatePct] = useState("-15");
  const [currentTdeeKcal, setCurrentTdeeKcal] = useState("");
  const [heightCm, setHeightCm] = useState("180");
  const [weightKg, setWeightKg] = useState("72.4");
  const [bodyFatPct, setBodyFatPct] = useState("");
  const [bmrFormula, setBmrFormula] = useState<BmrFormula>("mifflin_st_jeor");

  // Safety floor edit state
  const [proteinPerKg, setProteinPerKg] = useState("2.0");
  const [fatPerKg, setFatPerKg] = useState("0.65");

  const openProfileEditor = () => {
    if (profileData) {
      setDisplayName(profileData.profile.displayName);
      setSex(profileData.profile.sex);
      setAge(String(profileData.profile.age));
      setActivityLevel(profileData.profile.activityLevel);
      setGoal(profileData.profile.goal);
      setGoalRatePct(String(profileData.profile.goalRatePct ?? (profileData.profile.goal === "cut" ? -15 : profileData.profile.goal === "gain" ? 10 : 0)));
      setCurrentTdeeKcal(
        profileData.profile.currentTdeeKcal != null && profileData.profile.currentTdeeKcal > 0
          ? String(Math.round(profileData.profile.currentTdeeKcal))
          : ""
      );
      setHeightCm(String(profileData.profile.heightCm));
      setWeightKg(String(profileData.profile.weightKg));
      setBodyFatPct(
        profileData.profile.bodyFatPct !== null ? String(profileData.profile.bodyFatPct) : ""
      );
      setBmrFormula(profileData.profile.bmrFormula);
    }
    setEditProfileOpen(true);
  };

  const openSafetyEditor = () => {
    if (profileData) {
      setProteinPerKg(String(profileData.profile.proteinGPerKg ?? 2.0));
      setFatPerKg(String(profileData.profile.fatGPerKg ?? 0.65));
    }
    setSafetyOpen(true);
  };

  const updateProfileMutation = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateProfile>[0]) => api.updateProfile(patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(["profile"], updated);
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      setEditProfileOpen(false);
      setSafetyOpen(false);
      showToast("个人设置已更新", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存失败", "amber");
    },
  });

  const rotateTokenMutation = useMutation({
    mutationFn: () => api.rotateWebhookToken(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      showToast("同步令牌已重置，请更新快捷指令链接", "success");
    },
  });

  const updateRemindersMutation = useMutation({
    mutationFn: (patch: { enabled?: boolean; lunchTime?: string; dinnerTime?: string }) =>
      api.updateReminders(patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reminders"] });
    },
  });

  const clearCacheMutation = useMutation({
    mutationFn: () => api.clearAiCache(),
    onSuccess: (res) => {
      showToast(`已清理 ${res.analysesCleared ?? 0} 条 AI 识别缓存`, "success");
    },
  });

  const handleToggleReminders = async (next: boolean) => {
    const platform = detectRuntimePlatform();
    const lunch = reminders?.rule.lunchTime || "12:30";
    const dinner = reminders?.rule.dinnerTime || "19:30";

    if (platform === "android_capacitor") {
      const [lh, lm] = lunch.split(":").map(Number);
      const [dh, dm] = dinner.split(":").map(Number);
      const result = await syncAndroidLocalAlarms(next, [
        { id: 101, title: "食衡 · 午饭轻提醒", body: "午饭还没记录？拍一张 3 秒搞定。", hour: lh || 12, minute: lm || 30, mealSlot: "lunch" },
        { id: 102, title: "食衡 · 晚饭轻提醒", body: "看看今晚剩余蛋白与热量预算。", hour: dh || 19, minute: dm || 30, mealSlot: "dinner" },
      ]);
      showToast(result.message);
    } else if (next) {
      const pushRes = await subscribeWebPush(reminders?.vapidPublicKey ?? "");
      if (pushRes.ok) {
        await api.subscribePush(pushRes.subscription);
        showToast("智能提醒已开启并绑定推送", "success");
      } else {
        showToast(pushRes.message);
      }
    } else {
      showToast("已关闭智能提醒");
    }

    updateRemindersMutation.mutate({ enabled: next });
  };

  const handleExportJson = async () => {
    try {
      const data = await api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `meal-meter-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("JSON 备份已开始下载", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导出失败", "amber");
    }
  };

  const p = profileData?.profile;
  const floors = profileData?.safetyFloors;
  const avatarChar = (p?.displayName || "我").slice(0, 1);
  const livePreview = estimatePreviewTargets({
    sex,
    age: Number(age) || 28,
    heightCm: Number(heightCm) || 175,
    weightKg: Number(weightKg) || 72,
    bodyFatPct: bodyFatPct.trim() ? Number(bodyFatPct) : null,
    activityLevel,
    goal,
    goalRatePct: goal === "cut" ? Number(goalRatePct) || -15 : goal === "gain" ? Number(goalRatePct) || 10 : 0,
    bmrFormula,
    trainingDayCarbSplit: p?.trainingDayCarbSplit ?? true,
    proteinGPerKg: p?.proteinGPerKg ?? 2.0,
    fatGPerKg: p?.fatGPerKg ?? 0.75,
    currentTdeeKcal: currentTdeeKcal.trim() ? Number(currentTdeeKcal) : null,
  });

  return (
    <div className="relative mx-auto min-h-dvh w-full max-w-[430px] bg-[#F3F4F6] px-5 pt-5 pb-10 safe-pb flex flex-col gap-5">
      {/* 1. Minimal Header */}
      <header className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => navigate("today")}
          aria-label="返回今日"
          className="w-11 h-11 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214] active:scale-95 transition-transform"
        >
          <ChevronLeft className="w-4 h-4" strokeWidth={2.2} />
        </button>
        <h1 className="text-[22px] font-bold tracking-tight text-[#111214] leading-none">我的</h1>
      </header>

      {/* 2. Top Borderless Pure-White 26px Profile Card */}
      <section className="rounded-[26px] bg-white p-4 diffuse-shadow flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-full bg-[#111214] text-white text-[17px] font-bold flex items-center justify-center shrink-0">
            {avatarChar}
          </div>
          <div className="flex flex-col gap-0.5 min-w-0">
            <h2 className="text-[17px] font-bold text-[#111214] leading-tight">
              {p?.displayName ?? "加载中…"}
            </h2>
            <p className="text-[12px] font-medium text-[#525B69] tabular-nums truncate">
              {p
                ? `${goalLabel(p.goal)} · ${p.heightCm} cm · ${p.weightKg.toFixed(1)} kg`
                : "正在读取个人档案…"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openProfileEditor}
          className="min-h-11 min-w-11 inline-flex items-center justify-center shrink-0 active:scale-95 transition-transform"
        >
          <span className="rounded-full bg-[#ECEEF2] px-3.5 py-1.5 text-[12px] font-semibold text-[#111214]">
            编辑
          </span>
        </button>
      </section>

      <button
        type="button"
        data-testid="profile-ai-goal-plan-btn"
        onClick={() =>
          openAssistant({
            tab: "log",
            deepThink: true,
            focusInput: true,
            prefillPrompt:
              "结合我现在的身高体重、体脂和日常作息，帮我判断该减脂、身体重组还是增肌，并制定一套阶段目标计划",
          })
        }
        className="rounded-[22px] bg-white px-4 py-3.5 diffuse-shadow flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214] shrink-0">
            <Target className="w-[18px] h-[18px]" strokeWidth={2} />
          </div>
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[15px] font-semibold text-[#111214]">AI 协助定目标计划</span>
            <span className="text-[12px] font-medium text-[#525B69] truncate">
              判断减脂/重组/增肌，定热量与周期
            </span>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-[#525B69] shrink-0" />
      </button>

      {/* 3. Group 1: 提醒与同步 */}
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[12px] font-semibold text-[#525B69] px-2">提醒与同步</h3>
        <div className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-4">
          {/* Row 1: 智能提醒 */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setRomGuideOpen(true)}
              className="flex flex-col justify-center gap-0.5 min-h-11 min-w-0 text-left"
            >
              <span className="text-[15px] font-semibold text-[#111214]">智能提醒</span>
              <span className="text-[12px] font-medium text-[#525B69]">
                每天最多 {reminders?.rule.maxPerDay ?? 2} 次 · 已记自动跳过
              </span>
            </button>
            <IosSwitch
              checked={reminders?.rule.enabled ?? true}
              onChange={(next) => void handleToggleReminders(next)}
              label="智能提醒"
            />
          </div>

          {/* Row 2: 体重自动同步 */}
          <button
            type="button"
            onClick={() => setShortcutOpen(true)}
            className="w-full min-h-11 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[15px] font-semibold text-[#111214]">体重自动同步</span>
              <span className="text-[12px] font-medium text-[#525B69]">
                iOS 快捷指令 · 点此配置链接
              </span>
            </div>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold shrink-0 ${
                Boolean(profileData?.webhookConnected)
                  ? "bg-[#ECFDF5] text-[#047857]"
                  : "bg-[#F3F4F6] text-[#525B69]"
              }`}
            >
              {Boolean(profileData?.webhookConnected) ? "已连接" : "去配置"}
            </span>
          </button>

          {/* Row 3: 训练日分餐 */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[15px] font-semibold text-[#111214]">训练日分餐</span>
              <span className="text-[12px] font-medium text-[#525B69]">
                练前后略增碳水，不硬性禁食
              </span>
            </div>
            <IosSwitch
              checked={p?.trainingDayCarbSplit ?? true}
              onChange={(next) => updateProfileMutation.mutate({ trainingDayCarbSplit: next })}
              label="训练日分餐"
            />
          </div>
        </div>
      </section>

      {/* 4. Group 2: 安全与数据 */}
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[12px] font-semibold text-[#525B69] px-2">安全与数据</h3>
        <div className="rounded-[24px] bg-white p-4 diffuse-shadow flex flex-col gap-4">
          {/* Row 1: 恢复安全底线 */}
          <button
            type="button"
            onClick={openSafetyEditor}
            className="w-full min-h-11 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[15px] font-semibold text-[#111214]">恢复安全底线</span>
              <span className="text-[12px] font-medium text-[#525B69]">
                自动保护蛋白质与健康脂肪
              </span>
            </div>
            <span className="text-[12px] font-semibold text-[#525B69] tabular-nums shrink-0">
              {floors ? `≥${floors.minProteinG}g / ≥${floors.minFatRegularG}g` : "—"}
            </span>
          </button>

          {/* Row 2: 今日 AI 额度 */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[15px] font-semibold text-[#111214]">今日 AI 额度</span>
              <span className="text-[12px] font-medium text-[#525B69]">
                识别缓存命中不消耗每日次数
              </span>
            </div>
            <span className="inline-flex items-center rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-semibold text-[#525B69] tabular-nums shrink-0">
              {aiStatus ? `剩 ${aiStatus.remaining} / ${aiStatus.dailyLimit}` : "—"}
            </span>
          </div>

          {/* Row 3: 导出与隐私 */}
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            className="w-full min-h-11 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[15px] font-semibold text-[#111214]">导出与隐私</span>
              <span className="text-[12px] font-medium text-[#525B69]">
                JSON 完整备份与缓存清理
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-[#525B69] shrink-0" />
          </button>
        </div>
      </section>

      {/* 5. Quiet Bottom Text Button */}
      <div className="pt-2 flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void signOut()}
          className="min-h-11 px-6 text-[14px] font-medium text-[#525B69] active:text-[#111214]"
        >
          退出登录
        </button>
        {mode === "demo" && (
          <span className="text-[11px] font-medium text-[#8E96A3]">
            当前处于本地演示数据模式
          </span>
        )}
      </div>

      {/* Profile Edit Drawer */}
      <Drawer.Root open={editProfileOpen} onOpenChange={setEditProfileOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
          <Drawer.Content
            aria-describedby={undefined}
            className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[90dvh] overflow-hidden rounded-t-[32px] bg-white pt-3 sheet-shadow flex flex-col outline-none"
          >
            <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0 mb-3" />
            <div className="flex items-center justify-between px-5 pb-3 shrink-0">
              <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
                编辑个人资料
              </Drawer.Title>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                aria-label="关闭编辑资料"
                className="w-11 h-11 -mr-1.5 flex items-center justify-center text-[#525B69]"
              >
                <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center">
                  <X className="w-4 h-4" />
                </span>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateProfileMutation.mutate({
                  displayName: displayName.trim() || profileData?.profile.displayName || "我",
                  sex,
                  age: Math.max(14, Math.min(95, Math.round(Number(age) || 28))),
                  activityLevel,
                  goal,
                  goalRatePct:
                    goal === "cut"
                      ? Math.max(-25, Math.min(-5, Number(goalRatePct) || -15))
                      : goal === "gain"
                        ? Math.max(5, Math.min(15, Number(goalRatePct) || 10))
                        : 0,
                  currentTdeeKcal: currentTdeeKcal.trim()
                    ? Math.max(1000, Math.min(6000, Math.round(Number(currentTdeeKcal))))
                    : null,
                  heightCm: Number(heightCm) || 180,
                  weightKg: Number(weightKg) || 72,
                  bodyFatPct: bodyFatPct.trim() ? Number(bodyFatPct) : null,
                  bmrFormula,
                  onboardingCompleted: true,
                });
              }}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#525B69]">昵称</span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[14px] font-semibold text-[#111214] outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <span className="text-[12px] font-semibold text-[#525B69]">性别</span>
                  <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[#F3F4F6] p-1 h-[44px]">
                    {(
                      [
                        { id: "male", label: "男" },
                        { id: "female", label: "女" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSex(opt.id)}
                        className={`rounded-xl text-[13px] font-semibold ${
                          sex === opt.id ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-semibold text-[#525B69]">年龄</span>
                  <input
                    type="number"
                    min="14"
                    max="95"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    className="h-[44px] rounded-2xl bg-[#F3F4F6] px-4 text-[14px] font-bold text-[#111214] tabular-nums outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
                {(["cut", "maintain", "gain"] as GoalType[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setGoal(g);
                      setGoalRatePct(g === "cut" ? "-15" : g === "gain" ? "10" : "0");
                    }}
                    className={`min-h-11 rounded-xl text-[12px] font-semibold ${
                      goal === g ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                    }`}
                  >
                    {goalLabel(g)}
                  </button>
                ))}
              </div>

              {goal === "cut" && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[#525B69]">缺口幅度</span>
                    <label className="flex items-center gap-1 tabular-nums">
                      <input
                        type="number"
                        aria-label="自定义缺口百分比"
                        min={-25}
                        max={-5}
                        step={1}
                        value={goalRatePct}
                        onChange={(e) => setGoalRatePct(e.target.value)}
                        className="w-14 min-h-11 rounded-xl bg-[#F3F4F6] px-2 text-center text-[12px] font-bold text-[#111214] outline-none"
                      />
                      <span className="text-[#525B69]">%</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { label: "温和重组", rate: "-10" },
                      { label: "标准减脂", rate: "-15" },
                      { label: "积极减脂", rate: "-20" },
                    ].map((opt) => (
                      <button
                        key={opt.rate}
                        type="button"
                        onClick={() => setGoalRatePct(opt.rate)}
                        className={`min-h-11 rounded-xl text-[11px] font-semibold tabular-nums ${
                          String(Number(goalRatePct)) === opt.rate
                            ? "bg-[#111214] text-white"
                            : "bg-[#F3F4F6] text-[#525B69]"
                        }`}
                      >
                        {opt.label} {opt.rate}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 tabular-nums">
                <label className="rounded-2xl bg-[#F3F4F6] px-3 py-2.5">
                  <div className="text-[11px] text-[#525B69]">身高 cm</div>
                  <input
                    type="number"
                    value={heightCm}
                    onChange={(e) => setHeightCm(e.target.value)}
                    className="w-full bg-transparent text-[15px] font-bold text-[#111214] outline-none"
                  />
                </label>
                <label className="rounded-2xl bg-[#F3F4F6] px-3 py-2.5">
                  <div className="text-[11px] text-[#525B69]">体重 kg</div>
                  <input
                    type="number"
                    step="0.1"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="w-full bg-transparent text-[15px] font-bold text-[#111214] outline-none"
                  />
                </label>
                <label className="rounded-2xl bg-[#F3F4F6] px-3 py-2.5">
                  <div className="text-[11px] text-[#525B69]">体脂 %</div>
                  <input
                    type="number"
                    step="0.1"
                    value={bodyFatPct}
                    onChange={(e) => setBodyFatPct(e.target.value)}
                    placeholder="选填"
                    className="w-full bg-transparent text-[15px] font-bold text-[#111214] outline-none"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#525B69]">日常活动水平</span>
                <select
                  value={activityLevel}
                  onChange={(e) => setActivityLevel(e.target.value as ActivityLevel)}
                  className="rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] font-semibold text-[#111214] outline-none"
                >
                  {ACTIVITY_LEVEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#525B69]">每日消耗基准 (kcal)</span>
                  {currentTdeeKcal.trim() && (
                    <button
                      type="button"
                      onClick={() => setCurrentTdeeKcal("")}
                      className="text-[11px] font-semibold text-[#047857]"
                    >
                      恢复公式
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  aria-label="每日消耗基准"
                  min={1000}
                  max={6000}
                  step={10}
                  value={currentTdeeKcal}
                  onChange={(e) => setCurrentTdeeKcal(e.target.value)}
                  placeholder="留空按公式估算"
                  className="rounded-2xl bg-[#F3F4F6] px-4 py-2.5 text-[14px] font-bold text-[#111214] placeholder-[#8E96A3] outline-none tabular-nums"
                />
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-semibold text-[#525B69]">冷启动代谢估算方式</span>
                <select
                  value={bmrFormula}
                  onChange={(e) => setBmrFormula(e.target.value as BmrFormula)}
                  className="rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] font-semibold text-[#111214] outline-none"
                >
                  <option value="mifflin_st_jeor">常规推荐（均衡稳健）</option>
                  <option value="tinsley_bw">力量训练者专用</option>
                  <option value="katch_mcardle">按去脂体重估算（需填体脂）</option>
                </select>
              </label>
              </div>

              <div className="shrink-0 bg-white px-5 pt-3 pb-6 safe-pb flex flex-col gap-2 shadow-[0_-8px_24px_rgba(15,23,42,0.05)]">
                <div
                  data-testid="profile-live-target-preview"
                  className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 flex items-center justify-between gap-2 tabular-nums"
                >
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-[11px] font-medium text-[#525B69]">
                      预计日均目标（{livePreview.source === "calibrated" ? "已定标" : "公式"}）
                    </span>
                    <div className="flex items-center gap-2 text-[11px] font-semibold">
                      <span className="text-[#047857]">蛋白 {livePreview.proteinG}g</span>
                      <span className="text-[#B45309]">碳水 {livePreview.carbsG}g</span>
                      <span className="text-[#4F46E5]">脂肪 {livePreview.fatG}g</span>
                    </div>
                  </div>
                  <span className="text-[18px] font-extrabold text-[#111214] shrink-0">
                    {livePreview.baseKcal} kcal
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditProfileOpen(false);
                      openAssistant({
                        tab: "log",
                        focusInput: true,
                        prefillPrompt: "帮我根据日常步数、每周训练次数和体感重新定标每日热量基准",
                      });
                    }}
                    className="h-[46px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[13px] font-semibold"
                  >
                    让 AI 帮我重新定标
                  </button>
                  <button
                    type="submit"
                    disabled={updateProfileMutation.isPending}
                    className="h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold"
                  >
                    {updateProfileMutation.isPending ? "保存中…" : "保存资料"}
                  </button>
                </div>
              </div>
            </form>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Safety Floors Drawer */}
      <Drawer.Root open={safetyOpen} onOpenChange={setSafetyOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
          <Drawer.Content
            aria-describedby={undefined}
            className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-4 outline-none"
          >
            <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto" />
            <div className="flex items-center justify-between">
              <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
                恢复安全底线
              </Drawer.Title>
              <button
                type="button"
                onClick={() => setSafetyOpen(false)}
                aria-label="关闭安全底线"
                className="w-11 h-11 -mr-1.5 flex items-center justify-center text-[#525B69]"
              >
                <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center">
                  <X className="w-4 h-4" />
                </span>
              </button>
            </div>

            <div className="rounded-[22px] bg-[#ECFDF5] p-4 flex items-start gap-2.5 text-[12px] leading-relaxed text-[#065F46]">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#047857]" />
              <span>
                无论减脂或聚餐恢复，系统都锁定热量下限（≥{floors?.minKcal ?? 1715} kcal）、蛋白下限与脂肪底线，防止过度节食流失肌肉与激素紊乱。
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateProfileMutation.mutate({
                  proteinGPerKg: Math.max(1.6, Math.min(2.6, Number(proteinPerKg) || 2.0)),
                  fatGPerKg: Math.max(0.6, Math.min(1.2, Number(fatPerKg) || 0.65)),
                });
              }}
              className="flex flex-col gap-3"
            >
              <label className="rounded-2xl bg-[#F3F4F6] px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="text-[14px] font-semibold text-[#111214]">蛋白质目标系数</div>
                  <div className="text-[11px] text-[#525B69]">安全范围 1.6 – 2.6 g/kg</div>
                </div>
                <input
                  type="number"
                  step="0.1"
                  min="1.6"
                  max="2.6"
                  value={proteinPerKg}
                  onChange={(e) => setProteinPerKg(e.target.value)}
                  className="w-20 rounded-xl bg-white px-2.5 py-1.5 text-center text-[14px] font-bold text-[#111214] tabular-nums outline-none"
                />
              </label>

              <label className="rounded-2xl bg-[#F3F4F6] px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="text-[14px] font-semibold text-[#111214]">健康脂肪底线系数</div>
                  <div className="text-[11px] text-[#525B69]">安全范围 0.6 – 1.2 g/kg</div>
                </div>
                <input
                  type="number"
                  step="0.05"
                  min="0.6"
                  max="1.2"
                  value={fatPerKg}
                  onChange={(e) => setFatPerKg(e.target.value)}
                  className="w-20 rounded-xl bg-white px-2.5 py-1.5 text-center text-[14px] font-bold text-[#111214] tabular-nums outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={updateProfileMutation.isPending}
                className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold mt-1"
              >
                保存底线偏好
              </button>
            </form>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Export & Privacy Drawer */}
      <Drawer.Root open={privacyOpen} onOpenChange={setPrivacyOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
          <Drawer.Content
            aria-describedby={undefined}
            className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-3.5 outline-none"
          >
            <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto" />
            <div className="flex items-center justify-between">
              <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
                导出与隐私
              </Drawer.Title>
              <button
                type="button"
                onClick={() => setPrivacyOpen(false)}
                aria-label="关闭导出与隐私"
                className="w-11 h-11 -mr-1.5 flex items-center justify-center text-[#525B69]"
              >
                <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center">
                  <X className="w-4 h-4" />
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleExportJson()}
              className="w-full rounded-[22px] bg-[#F7F8FA] p-4 flex items-center justify-between text-left active:scale-[0.99]"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214]">
                  <Download className="w-4 h-4" />
                </span>
                <div>
                  <div className="text-[14px] font-bold text-[#111214]">导出 JSON 完整备份</div>
                  <div className="text-[12px] text-[#525B69]">包含餐次、体重、模板与饮食记忆</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#525B69]" />
            </button>

            <button
              type="button"
              disabled={clearCacheMutation.isPending}
              onClick={() => clearCacheMutation.mutate()}
              className="w-full rounded-[22px] bg-[#F7F8FA] p-4 flex items-center justify-between text-left active:scale-[0.99]"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#111214]">
                  <Trash2 className="w-4 h-4" />
                </span>
                <div>
                  <div className="text-[14px] font-bold text-[#111214]">清除 AI 识别缓存</div>
                  <div className="text-[12px] text-[#525B69]">不影响已入账的餐食与体重数据</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#525B69]" />
            </button>

            <button
              type="button"
              onClick={() => {
                setPrivacyOpen(false);
                setRomGuideOpen(true);
              }}
              className="w-full rounded-[22px] bg-[#F7F8FA] p-4 flex items-center justify-between text-left active:scale-[0.99]"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#10B981]">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                <div>
                  <div className="text-[14px] font-bold text-[#111214]">通知与后台保活引导</div>
                  <div className="text-[12px] text-[#525B69]">Android 省电白名单与 iOS 桌面推送</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#525B69]" />
            </button>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      <ShortcutModal
        open={shortcutOpen}
        onOpenChange={setShortcutOpen}
        webhookToken={profileData?.webhookToken ?? ""}
        onRotateToken={async () => {
          await rotateTokenMutation.mutateAsync();
        }}
        rotating={rotateTokenMutation.isPending}
      />

      <RomGuideSheet open={romGuideOpen} onOpenChange={setRomGuideOpen} />
    </div>
  );
}
