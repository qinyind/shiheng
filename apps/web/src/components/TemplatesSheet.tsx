import { useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Plus, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { formatMealSlotLabel, formatNumber } from "../lib/format";
import type { MealSlot } from "../api/types";

export function TemplatesSheet() {
  const { templatesOpen, setTemplatesOpen, api, selectedDate, showToast } = useApp();
  const queryClient = useQueryClient();

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [mealSlot, setMealSlot] = useState<MealSlot>("lunch");
  const [kcal, setKcal] = useState("520");
  const [proteinG, setProteinG] = useState("42");
  const [carbsG, setCarbsG] = useState("56");
  const [fatG, setFatG] = useState("12");

  const { data: templates = [], isLoading } = useQuery({
    queryKey: ["templates"],
    queryFn: () => api.getTemplates(),
    enabled: templatesOpen,
  });

  const applyMutation = useMutation({
    mutationFn: (id: string) => api.applyTemplate(id, selectedDate),
    onSuccess: (meal) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      showToast(`已套用「${meal.title}」`, "success");
      setTemplatesOpen(false);
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "套用模板失败", "amber");
    },
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const k = Math.max(10, Number(kcal) || 0);
      const p = Math.max(0, Number(proteinG) || 0);
      const c = Math.max(0, Number(carbsG) || 0);
      const f = Math.max(0, Number(fatG) || 0);
      return api.createTemplate({
        name: name.trim(),
        mealSlot,
        oilTier: "light",
        rinsed: false,
        kcal: k,
        proteinG: p,
        carbsG: c,
        fatG: f,
        items: [
          {
            id: `custom-tpl-${Date.now()}`,
            name: name.trim(),
            grams: 250,
            state: "ready_to_eat",
            weightBasis: "edible",
            ediblePct: 100,
            kcal: k,
            proteinG: p,
            carbsG: c,
            fatG: f,
          },
        ],
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["templates"] });
      setCreating(false);
      setName("");
      showToast("已保存为常吃模板", "success");
    },
  });

  return (
    <Drawer.Root open={templatesOpen} onOpenChange={setTemplatesOpen}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] h-[82dvh] rounded-t-[32px] bg-[#F3F4F6] px-5 pt-3 pb-6 safe-pb sheet-shadow flex flex-col gap-4 outline-none"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-center justify-between shrink-0">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              常吃模板
            </Drawer.Title>
            <div className="flex items-center gap-1 -mr-1.5">
              <button
                type="button"
                onClick={() => setCreating((v) => !v)}
                className="min-h-11 min-w-11 inline-flex items-center justify-center"
              >
                <span className="rounded-full bg-white px-3.5 py-2 diffuse-shadow text-[12px] font-semibold text-[#111214] flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5" />
                  <span>{creating ? "返回列表" : "新建"}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTemplatesOpen(false)}
                aria-label="关闭模板"
                className="w-11 h-11 flex items-center justify-center text-[#525B69]"
              >
                <span className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center">
                  <X className="w-4 h-4" />
                </span>
              </button>
            </div>
          </div>

          {creating ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) createMutation.mutate();
              }}
              className="rounded-[24px] bg-white p-5 diffuse-shadow flex flex-col gap-3.5"
            >
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="模板名称，例如：练后鸡胸土豆泥"
                className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[14px] font-semibold text-[#111214] outline-none"
              />
              <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F3F4F6] p-1">
                {(["breakfast", "lunch", "dinner", "snack"] as MealSlot[]).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setMealSlot(slot)}
                    className={`min-h-11 rounded-xl text-[12px] font-semibold ${
                      mealSlot === slot ? "bg-white text-[#111214] shadow-sm" : "text-[#525B69]"
                    }`}
                  >
                    {formatMealSlotLabel(slot)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#525B69]">总热量 (kcal)</span>
                  <input
                    type="number"
                    value={kcal}
                    onChange={(e) => setKcal(e.target.value)}
                    className="bg-transparent text-[16px] font-bold text-[#111214] outline-none tabular-nums"
                  />
                </label>
                <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#525B69]">蛋白质 (g)</span>
                  <input
                    type="number"
                    value={proteinG}
                    onChange={(e) => setProteinG(e.target.value)}
                    className="bg-transparent text-[16px] font-bold text-[#111214] outline-none tabular-nums"
                  />
                </label>
                <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#525B69]">碳水 (g)</span>
                  <input
                    type="number"
                    value={carbsG}
                    onChange={(e) => setCarbsG(e.target.value)}
                    className="bg-transparent text-[16px] font-bold text-[#111214] outline-none tabular-nums"
                  />
                </label>
                <label className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#525B69]">脂肪 (g)</span>
                  <input
                    type="number"
                    value={fatG}
                    onChange={(e) => setFatG(e.target.value)}
                    className="bg-transparent text-[16px] font-bold text-[#111214] outline-none tabular-nums"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="w-full h-[50px] rounded-2xl bg-[#111214] text-white text-[15px] font-semibold mt-1"
              >
                {createMutation.isPending ? "保存中…" : "保存模板"}
              </button>
            </form>
          ) : (
            <div className="flex-1 overflow-y-auto flex flex-col gap-2.5 pr-0.5">
              {isLoading ? (
                <div className="rounded-[22px] bg-white p-6 text-center text-[13px] text-[#525B69]">
                  加载中…
                </div>
              ) : templates.length === 0 ? (
                <div className="rounded-[24px] bg-white p-6 diffuse-shadow flex flex-col items-center text-center gap-3">
                  <span className="w-11 h-11 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111214]">
                    <Bookmark className="w-5 h-5" />
                  </span>
                  <div className="flex flex-col gap-1">
                    <div className="text-[15px] font-bold text-[#111214]">还没有常吃模板</div>
                    <p className="text-[12px] leading-relaxed text-[#525B69]">
                      常吃搭配可存为模板一键快记，也可以在已记餐次详情里点击「存为常吃模板」。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreating(true)}
                    className="min-h-11 px-5 rounded-full bg-[#111214] text-white text-[13px] font-semibold active:scale-95 transition-transform"
                  >
                    新建第一个模板
                  </button>
                </div>
              ) : (
                templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-[22px] bg-white p-4 diffuse-shadow flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-2xl bg-[#F3F4F6] flex items-center justify-center text-[#111214] shrink-0">
                        <Bookmark className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[15px] font-bold text-[#111214] truncate">
                          {tpl.name}
                        </div>
                        <div className="text-[12px] font-medium text-[#525B69] tabular-nums">
                          {formatMealSlotLabel(tpl.mealSlot)} · {formatNumber(tpl.kcal)} kcal · 蛋白 {Math.round(tpl.proteinG)}g
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={applyMutation.isPending}
                      onClick={() => applyMutation.mutate(tpl.id)}
                      className="min-h-11 min-w-11 rounded-full bg-[#111214] px-4 text-[12px] font-semibold text-white shrink-0 active:scale-95 transition-transform"
                    >
                      记一笔
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
