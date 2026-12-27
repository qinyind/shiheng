import { useEffect, useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useApp } from "../state/AppContext";

interface WeightLogSheetProps {
  defaultWeightKg?: number;
}

export function WeightLogSheet({ defaultWeightKg }: WeightLogSheetProps) {
  const { weightSheetOpen, setWeightSheetOpen, api, selectedDate, showToast } = useApp();
  const queryClient = useQueryClient();

  const { data: trend } = useQuery({
    queryKey: ["trend", 20],
    queryFn: () => api.getTrend(20),
    enabled: weightSheetOpen,
  });

  const { data: profile } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile(),
    enabled: weightSheetOpen,
  });

  const resolvedDefaultWeight =
    defaultWeightKg ?? trend?.latestWeightKg ?? profile?.profile?.weightKg ?? 70;

  const [weight, setWeight] = useState(String(resolvedDefaultWeight));
  const [bodyFat, setBodyFat] = useState("");

  useEffect(() => {
    if (!weightSheetOpen) return;
    if (Number.isFinite(resolvedDefaultWeight)) {
      setWeight(String(resolvedDefaultWeight));
    }
    setBodyFat("");
  }, [weightSheetOpen, resolvedDefaultWeight]);

  const mutation = useMutation({
    mutationFn: () =>
      api.logWeight({
        weightKg: Number(weight),
        date: selectedDate,
        bodyFatPct: bodyFat.trim() ? Number(bodyFat) : undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["trend"] });
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      showToast("今早体重已记录，趋势线已更新", "success");
      setWeightSheetOpen(false);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "记录体重失败", "amber");
    },
  });

  return (
    <Drawer.Root open={weightSheetOpen} onOpenChange={setWeightSheetOpen}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-5 outline-none"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto" />

          <div className="flex items-center justify-between">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              记录晨起体重
            </Drawer.Title>
            <button
              type="button"
              onClick={() => setWeightSheetOpen(false)}
              aria-label="关闭体重录入"
              className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#525B69]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const num = Number(weight);
              if (Number.isFinite(num) && num >= 25 && num <= 250) {
                mutation.mutate();
              }
            }}
            className="flex flex-col gap-4"
          >
            <div className="rounded-[24px] bg-[#F7F8FA] p-5 flex items-baseline justify-center gap-2">
              <input
                type="number"
                step="0.1"
                min="25"
                max="250"
                required
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                aria-label="体重公斤数"
                className="w-32 bg-transparent text-center text-[44px] font-extrabold text-[#111214] outline-none tabular-nums"
              />
              <span className="text-[16px] font-bold text-[#525B69]">kg</span>
            </div>

            <label className="rounded-2xl bg-[#F3F4F6] px-4 py-3 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[#525B69]">体脂率（选填）</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="0.1"
                  min="4"
                  max="60"
                  value={bodyFat}
                  onChange={(e) => setBodyFat(e.target.value)}
                  placeholder="如 16.5"
                  className="w-20 bg-transparent text-right text-[14px] font-bold text-[#111214] outline-none tabular-nums"
                />
                <span className="text-[12px] text-[#525B69]">%</span>
              </div>
            </label>

            <button
              type="submit"
              disabled={mutation.isPending}
              className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold"
            >
              {mutation.isPending ? "保存中…" : "保存今早体重"}
            </button>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
