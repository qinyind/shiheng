import { useEffect, useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApp } from "../state/AppContext";
import { goalLabel } from "../lib/format";
import type { GoalType } from "../api/types";

export function OnboardingSheet() {
  const { api, mode, showToast } = useApp();
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState(false);

  const { data: profileData } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile(),
    enabled: mode === "live",
  });

  const shouldShow =
    mode === "live" &&
    !dismissed &&
    profileData?.profile?.onboardingCompleted === false;

  const [sex, setSex] = useState<"male" | "female">("male");
  const [age, setAge] = useState("28");
  const [heightCm, setHeightCm] = useState("175");
  const [weightKg, setWeightKg] = useState("70");
  const [activityLevel, setActivityLevel] = useState<
    "sedentary" | "light" | "moderate" | "active" | "very_active"
  >("moderate");
  const [goal, setGoal] = useState<GoalType>("cut");

  useEffect(() => {
    const p = profileData?.profile;
    if (!p || !shouldShow) return;
    setSex(p.sex);
    setAge(String(p.age));
    setHeightCm(String(p.heightCm));
    setWeightKg(String(p.weightKg));
    setActivityLevel(p.activityLevel);
    setGoal(p.goal);
  }, [profileData?.profile, shouldShow]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.updateProfile({
        sex,
        age: Math.max(14, Math.min(95, Math.round(Number(age) || 28))),
        heightCm: Math.max(120, Math.min(230, Number(heightCm) || 175)),
        weightKg: Math.max(30, Math.min(250, Number(weightKg) || 70)),
        activityLevel,
        goal,
        onboardingCompleted: true,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["profile"], updated);
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["weekly-plan"] });
      setDismissed(true);
      showToast("个人代谢目标已就绪", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存失败，请重试", "amber");
    },
  });

  return (
    <Drawer.Root
      open={shouldShow}
      onOpenChange={(open) => {
        if (!open) setDismissed(true);
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/30 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[88dvh] overflow-y-auto rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-4 outline-none"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />
          <div className="flex flex-col gap-1">
            <Drawer.Title className="text-[21px] font-extrabold text-[#111214]">
              30 秒设定基础档案
            </Drawer.Title>
            <p className="text-[13px] text-[#525B69]">
              用于精准计算冷启动每日热量与蛋白质目标，之后随时可在「我的」调整。
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
            className="flex flex-col gap-3.5"
          >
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

            <div className="grid grid-cols-2 gap-2.5 tabular-nums">
              <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5">
                <div className="text-[11px] text-[#525B69]">身高 cm</div>
                <input
                  type="number"
                  min="120"
                  max="230"
                  value={heightCm}
                  onChange={(e) => setHeightCm(e.target.value)}
                  className="w-full bg-transparent text-[16px] font-bold text-[#111214] outline-none"
                />
              </label>
              <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5">
                <div className="text-[11px] text-[#525B69]">体重 kg</div>
                <input
                  type="number"
                  step="0.1"
                  min="30"
                  max="250"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="w-full bg-transparent text-[16px] font-bold text-[#111214] outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
              {(["cut", "maintain", "gain"] as GoalType[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGoal(g)}
                  className={`rounded-xl py-2 text-[12px] font-semibold ${
                    goal === g ? "bg-white text-[#111214] shadow-xs" : "text-[#525B69]"
                  }`}
                >
                  {goalLabel(g)}
                </button>
              ))}
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-[#525B69]">日常活动水平</span>
              <select
                value={activityLevel}
                onChange={(e) =>
                  setActivityLevel(
                    e.target.value as "sedentary" | "light" | "moderate" | "active" | "very_active"
                  )
                }
                className="rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[13px] font-semibold text-[#111214] outline-none"
              >
                <option value="sedentary">久坐办公（日常走动较少）</option>
                <option value="light">轻度活动（每周运动 1-2 次）</option>
                <option value="moderate">中度活动（每周运动 3-4 次）</option>
                <option value="active">活跃运动（每周运动 5-6 次）</option>
                <option value="very_active">高强度训练 / 体力劳动</option>
              </select>
            </label>

            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold mt-1"
            >
              {saveMutation.isPending ? "正在计算目标…" : "完成并开始记录"}
            </button>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="w-full h-[40px] rounded-2xl text-[13px] font-medium text-[#525B69]"
            >
              稍后再填
            </button>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
