import { useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Camera, ChevronRight, Mic, Scale, ScanBarcode, Search, Utensils, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { formatNumber } from "../lib/format";

export function QuickLogSheet() {
  const {
    quickLogOpen,
    setQuickLogOpen,
    setFoodSearchOpen,
    setScannedFoodsOpen,
    setTemplatesOpen,
    setWeightSheetOpen,
    openAssistant,
    navigate,
    selectedDate,
    api,
    showToast,
  } = useApp();

  const queryClient = useQueryClient();
  const [cameraChooser, setCameraChooser] = useState(false);
  const [yesterdayPhotoBroken, setYesterdayPhotoBroken] = useState(false);

  const { data: today } = useQuery({
    queryKey: ["today", selectedDate],
    queryFn: () => api.getToday(selectedDate),
    enabled: quickLogOpen,
  });

  const { data: templates } = useQuery({
    queryKey: ["templates"],
    queryFn: () => api.getTemplates(),
    enabled: quickLogOpen,
  });

  const repeatMutation = useMutation({
    mutationFn: () => api.repeatYesterday({ date: selectedDate, mealSlot: "lunch" }),
    onSuccess: (meal) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      setQuickLogOpen(false);
      showToast(`已复用「${meal.title}」`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "复用失败，请稍后重试", "amber");
    },
  });

  const yesterdayLunch = today?.yesterdayLunch ?? null;

  const handleOpenChange = (open: boolean) => {
    setQuickLogOpen(open);
    if (!open) setCameraChooser(false);
  };

  return (
    <Drawer.Root open={quickLogOpen} onOpenChange={handleOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[88dvh] overflow-y-auto rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-5 outline-none"
        >
          {/* Grab Handle */}
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto" />

          {/* Sheet Header */}
          <div className="flex items-center justify-between">
            <Drawer.Title className="text-[22px] font-extrabold tracking-tight text-[#111214] leading-none">
              记一笔
            </Drawer.Title>
            <button
              type="button"
              onClick={() => handleOpenChange(false)}
              aria-label="关闭面板"
              className="w-11 h-11 -mr-1.5 flex items-center justify-center text-[#525B69] active:scale-95 transition-transform"
            >
              <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center">
                <X className="w-4 h-4" strokeWidth={2.2} />
              </span>
            </button>
          </div>

          {/* Primary 2-Column Bento Action Tiles */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setCameraChooser((v) => !v)}
              className="rounded-[22px] bg-[#111214] p-4 text-left flex flex-col justify-between min-h-[118px] active:scale-[0.98] transition-transform"
            >
              <span className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white">
                <Camera className="w-5 h-5" strokeWidth={2} />
              </span>
              <div className="flex flex-col gap-1 pt-3">
                <span className="text-[16px] font-bold text-white leading-tight">拍照识餐</span>
                <span className="text-[12px] font-medium text-[#D1D5DB]">拍饭菜或包装标签</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                handleOpenChange(false);
                openAssistant({ tab: "log", focusInput: true, dictationHint: true });
              }}
              className="rounded-[22px] bg-[#F2F3F6] p-4 text-left flex flex-col justify-between min-h-[118px] active:scale-[0.98] transition-transform"
            >
              <span className="w-9 h-9 rounded-full bg-white flex items-center justify-center text-[#111214]">
                <Mic className="w-5 h-5" strokeWidth={2} />
              </span>
              <div className="flex flex-col gap-1 pt-3">
                <span className="text-[16px] font-bold text-[#111214] leading-tight">说一句记账</span>
                <span className="text-[12px] font-medium text-[#525B69]">听写或文字拆解</span>
              </div>
            </button>
          </div>

          {/* Inline Photo Mode Switcher (Dish vs Label OCR) */}
          {cameraChooser && (
            <div className="grid grid-cols-2 gap-2.5 rounded-[20px] bg-[#F7F8FA] p-2">
              <button
                type="button"
                onClick={() => {
                  handleOpenChange(false);
                  openAssistant({ tab: "log", autoPickPhotoMode: "dish" });
                }}
                className="rounded-2xl bg-white px-3 py-2.5 diffuse-shadow flex items-center gap-2 text-left active:scale-[0.98] transition-transform"
              >
                <Utensils className="w-4 h-4 text-[#111214] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#111214]">拍饭菜</div>
                  <div className="text-[11px] text-[#525B69]">自动估克重与油量</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleOpenChange(false);
                  openAssistant({ tab: "log", autoPickPhotoMode: "label_ocr" });
                }}
                className="rounded-2xl bg-white px-3 py-2.5 diffuse-shadow flex items-center gap-2 text-left active:scale-[0.98] transition-transform"
              >
                <ScanBarcode className="w-4 h-4 text-[#10B981] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#111214]">包装营养表</div>
                  <div className="text-[11px] text-[#525B69]">高清识别并自动换算</div>
                </div>
              </button>
            </div>
          )}

          {/* Full-Width One-Tap Repeat Row (shown only when yesterday lunch exists) */}
          {yesterdayLunch && (
            <div className="rounded-[20px] bg-[#F7F8FA] p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {yesterdayLunch.photoUrl && !yesterdayPhotoBroken ? (
                  <img
                    src={yesterdayLunch.photoUrl}
                    alt={yesterdayLunch.title}
                    onError={() => setYesterdayPhotoBroken(true)}
                    className="w-11 h-11 rounded-xl object-cover shrink-0 bg-[#E5E7EB]"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-xl bg-white flex items-center justify-center text-[#525B69] shrink-0">
                    <Utensils className="w-5 h-5" />
                  </div>
                )}
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-[13px] font-bold text-[#111214] truncate">复用昨天午饭</span>
                  <span className="text-[12px] font-medium text-[#525B69] tabular-nums truncate">
                    {yesterdayLunch.title} · {formatNumber(yesterdayLunch.kcal)} kcal
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={repeatMutation.isPending}
                onClick={() => repeatMutation.mutate()}
                className="min-h-11 min-w-11 rounded-full bg-[#111214] px-4 text-[12px] font-semibold text-white shrink-0 active:scale-95 transition-transform disabled:opacity-50"
              >
                {repeatMutation.isPending ? "记录中" : "复用"}
              </button>
            </div>
          )}

          {/* Clean Borderless Quick Links List */}
          <div className="flex flex-col gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => {
                handleOpenChange(false);
                setTemplatesOpen(true);
              }}
              className="w-full rounded-2xl px-2 py-3 flex items-center justify-between text-left active:bg-[#F3F4F6] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#111214]">
                  <Bookmark className="w-4 h-4" strokeWidth={2} />
                </span>
                <span className="text-[14px] font-semibold text-[#111214]">从常吃模板选</span>
              </div>
              <div className="flex items-center gap-1.5 text-[#525B69]">
                <span className="text-[12px] font-medium tabular-nums">
                  {templates?.length ?? 0} 套
                </span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                handleOpenChange(false);
                setFoodSearchOpen(true);
              }}
              className="w-full rounded-2xl px-2 py-3 flex items-center justify-between text-left active:bg-[#F3F4F6] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#111214]">
                  <Search className="w-4 h-4" strokeWidth={2} />
                </span>
                <span className="text-[14px] font-semibold text-[#111214]">搜索食物库</span>
              </div>
              <div className="flex items-center gap-1.5 text-[#525B69]">
                <span className="text-[12px] font-medium">生熟精准算</span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                handleOpenChange(false);
                setScannedFoodsOpen(true);
              }}
              className="w-full rounded-2xl px-2 py-3 flex items-center justify-between text-left active:bg-[#F3F4F6] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#111214]">
                  <ScanBarcode className="w-4 h-4" strokeWidth={2} />
                </span>
                <span className="text-[14px] font-semibold text-[#111214]">扫码食物库</span>
              </div>
              <div className="flex items-center gap-1.5 text-[#525B69]">
                <span className="text-[12px] font-medium">包装规格与快记</span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                handleOpenChange(false);
                setWeightSheetOpen(true);
              }}
              className="w-full rounded-2xl px-2 py-3 flex items-center justify-between text-left active:bg-[#F3F4F6] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#ECFDF5] flex items-center justify-center text-[#047857]">
                  <Scale className="w-4 h-4" strokeWidth={2} />
                </span>
                <span className="text-[14px] font-semibold text-[#111214]">记录今早体重</span>
              </div>
              <div className="flex items-center gap-1.5 text-[#525B69]">
                <span className="text-[12px] font-medium">同步 20 日趋势线</span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                handleOpenChange(false);
                navigate("recovery");
              }}
              className="w-full rounded-2xl px-2 py-3 flex items-center justify-between text-left active:bg-[#F3F4F6] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#FEF7EC] flex items-center justify-center">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
                </span>
                <span className="text-[14px] font-semibold text-[#111214]">聚餐吃超了？去恢复</span>
              </div>
              <ChevronRight className="w-4 h-4 text-[#525B69]" />
            </button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
