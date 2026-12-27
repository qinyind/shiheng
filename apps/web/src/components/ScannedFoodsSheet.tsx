import { useState } from "react";
import { Drawer } from "vaul";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Pencil, Plus, ScanBarcode, Search, Trash2, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { inferCurrentMealSlot } from "../lib/format";
import type { FoodSearchItem } from "../api/types";

const QUICK_GRAMS = [50, 100, 150, 200] as const;
const SERVING_UNIT_OPTIONS = ["片", "盒", "瓶", "袋", "个", "根", "勺", "杯", "罐", "份"] as const;

export function ScannedFoodsSheet() {
  const { scannedFoodsOpen, setScannedFoodsOpen, openAssistant, api, selectedDate, showToast } =
    useApp();
  const queryClient = useQueryClient();

  const [barcodeInput, setBarcodeInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [editingFood, setEditingFood] = useState<FoodSearchItem | null>(null);
  const [loggingFoodId, setLoggingFoodId] = useState<string | null>(null);
  const [logGrams, setLogGrams] = useState("100");
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [barcode, setBarcode] = useState("");
  const [servingUnit, setServingUnit] = useState("份");
  const [servingSizeG, setServingSizeG] = useState("100");
  const [packageNetG, setPackageNetG] = useState("");
  const [servingNote, setServingNote] = useState("");
  const [kcal, setKcal] = useState("120");
  const [proteinG, setProteinG] = useState("22");
  const [carbsG, setCarbsG] = useState("2");
  const [fatG, setFatG] = useState("2.5");

  const resetForm = () => {
    setAdding(false);
    setEditingFood(null);
    setName("");
    setBrand("");
    setBarcode("");
    setServingUnit("份");
    setServingSizeG("100");
    setPackageNetG("");
    setServingNote("");
    setKcal("120");
    setProteinG("22");
    setCarbsG("2");
    setFatG("2.5");
  };

  const startAdding = () => {
    resetForm();
    setLoggingFoodId(null);
    setAdding(true);
  };

  const startEditing = (item: FoodSearchItem) => {
    setAdding(false);
    setLoggingFoodId(null);
    setEditingFood(item);
    setName(item.name);
    setBrand(item.brand ?? "");
    setBarcode(item.barcode ?? "");
    setServingUnit(item.servingUnit || "份");
    setServingSizeG(String(item.servingSizeG ?? 100));
    setPackageNetG(
      item.packageNetG != null && item.packageNetG > 0 ? String(item.packageNetG) : ""
    );
    setServingNote(item.servingNote ?? "");
    setKcal(String(item.kcalPer100g));
    setProteinG(String(item.proteinPer100g));
    setCarbsG(String(item.carbsPer100g));
    setFatG(String(item.fatPer100g));
  };

  const handleOpenChange = (open: boolean) => {
    setScannedFoodsOpen(open);
    if (!open) {
      resetForm();
      setLoggingFoodId(null);
    }
  };

  const { data: foods = [] } = useQuery({
    queryKey: ["team-foods-list"],
    queryFn: async () => {
      const list = await api.searchFoods("", "all");
      return list.filter((f) => f.tier === 0 || Boolean(f.barcode));
    },
    enabled: scannedFoodsOpen,
  });

  const lookupMutation = useMutation({
    mutationFn: (code: string) => api.getFoodByBarcode(code),
    onSuccess: (found) => {
      if (found) {
        showToast(`找到「${found.name}」· ${found.kcalPer100g} kcal/100g`, "success");
      } else {
        startAdding();
        setBarcode(barcodeInput.trim());
        showToast("库中暂无此条码，可直接建档或拍包装营养表");
      }
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.addTeamFood({
        name: name.trim(),
        brand: brand.trim() || undefined,
        barcode: barcode.trim() || undefined,
        state: "ready_to_eat",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        servingUnit: servingUnit || "份",
        servingSizeG: Math.max(1, Math.min(5000, Number(servingSizeG) || 100)),
        packageNetG:
          packageNetG.trim() && Number(packageNetG) > 0
            ? Math.min(20000, Number(packageNetG))
            : null,
        servingNote: servingNote.trim() || null,
        kcalPer100g: Number(kcal) || 0,
        proteinPer100g: Number(proteinG) || 0,
        carbsPer100g: Number(carbsG) || 0,
        fatPer100g: Number(fatG) || 0,
      }),
    onSuccess: (item) => {
      void queryClient.invalidateQueries({ queryKey: ["team-foods-list"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-count"] });
      void queryClient.invalidateQueries({ queryKey: ["foods-search"] });
      resetForm();
      showToast(`已收录「${item.name}」`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "收录失败，请核对营养数值", "amber");
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editingFood) throw new Error("未选择要编辑的食品");
      return api.updateTeamFood(editingFood.id, {
        name: name.trim(),
        brand: brand.trim(),
        barcode: barcode.trim() || null,
        servingUnit: servingUnit || "份",
        servingSizeG: Math.max(1, Math.min(5000, Number(servingSizeG) || 100)),
        packageNetG:
          packageNetG.trim() && Number(packageNetG) > 0
            ? Math.min(20000, Number(packageNetG))
            : null,
        servingNote: servingNote.trim() || null,
        kcalPer100g: Math.max(0, Number(kcal) || 0),
        proteinPer100g: Math.max(0, Number(proteinG) || 0),
        carbsPer100g: Math.max(0, Number(carbsG) || 0),
        fatPer100g: Math.max(0, Number(fatG) || 0),
      });
    },
    onSuccess: (item) => {
      void queryClient.invalidateQueries({ queryKey: ["team-foods-list"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-count"] });
      void queryClient.invalidateQueries({ queryKey: ["foods-search"] });
      resetForm();
      showToast(`已更新「${item.name}」`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "保存修改失败", "amber");
    },
  });

  const deleteFoodMutation = useMutation({
    mutationFn: (id: string) => api.deleteTeamFood(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["team-foods-list"] });
      void queryClient.invalidateQueries({ queryKey: ["team-foods-count"] });
      void queryClient.invalidateQueries({ queryKey: ["foods-search"] });
      showToast("已删除该扫码食品");
    },
    onError: (err) => showToast(err instanceof Error ? err.message : "删除失败", "amber"),
  });

  const logFoodMutation = useMutation({
    mutationFn: ({ food, grams }: { food: FoodSearchItem; grams: number }) => {
      const safeGrams = Math.max(5, Math.min(2000, Math.round(grams)));
      const scale = safeGrams / 100;
      return api.createMeal({
        date: selectedDate,
        mealSlot: inferCurrentMealSlot(),
        title: food.name,
        oilTier: "light",
        rinsed: false,
        items: [
          {
            id: `scanned-${food.id}-${Date.now()}`,
            foodId: food.id,
            name: food.name,
            grams: safeGrams,
            state: food.state || "ready_to_eat",
            weightBasis: food.weightBasis || "edible",
            ediblePct: food.ediblePct ?? 100,
            yieldFactor: food.yieldFactor ?? 1,
            porosityClass: food.porosityClass ?? "none",
            kcal: Math.round(food.kcalPer100g * scale),
            proteinG: Number((food.proteinPer100g * scale).toFixed(1)),
            carbsG: Number((food.carbsPer100g * scale).toFixed(1)),
            fatG: Number((food.fatPer100g * scale).toFixed(1)),
            source: food.source || "扫码食物库",
          },
        ],
      });
    },
    onSuccess: (meal) => {
      void queryClient.invalidateQueries({ queryKey: ["today", selectedDate] });
      setLoggingFoodId(null);
      setScannedFoodsOpen(false);
      showToast(`已记入「${meal.title}」`, "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "记入失败，请重试", "amber");
    },
  });

  const isFormOpen = adding || editingFood !== null;
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const unitOptions = SERVING_UNIT_OPTIONS.includes(
    servingUnit as (typeof SERVING_UNIT_OPTIONS)[number]
  )
    ? SERVING_UNIT_OPTIONS
    : [servingUnit, ...SERVING_UNIT_OPTIONS];
  const previewGrams = Math.max(1, Number(servingSizeG) || 100);
  const previewKcal = Math.round(((Number(kcal) || 0) * previewGrams) / 100);
  const previewProtein = (((Number(proteinG) || 0) * previewGrams) / 100).toFixed(1);

  return (
    <Drawer.Root open={scannedFoodsOpen} onOpenChange={handleOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] h-[84dvh] rounded-t-[32px] bg-[#F3F4F6] px-5 pt-3 pb-6 safe-pb sheet-shadow flex flex-col gap-4 outline-none"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-center justify-between shrink-0">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              扫码食物库
            </Drawer.Title>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  handleOpenChange(false);
                  openAssistant({ tab: "log", autoPickPhotoMode: "label_ocr" });
                }}
                className="rounded-full bg-[#111214] px-3 py-1.5 text-[12px] font-semibold text-white flex items-center gap-1"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>拍营养表</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenChange(false)}
                aria-label="关闭扫码食物库"
                className="w-8 h-8 rounded-full bg-white diffuse-shadow flex items-center justify-center text-[#525B69]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Barcode Lookup Row */}
          {!isFormOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (barcodeInput.trim()) lookupMutation.mutate(barcodeInput.trim());
              }}
              className="rounded-full bg-white pl-4 pr-1.5 h-11 diffuse-shadow flex items-center gap-2 shrink-0"
            >
              <ScanBarcode className="w-4 h-4 text-[#525B69] shrink-0" />
              <input
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="输入 13 位包装条码查询…"
                className="flex-1 bg-transparent text-[13px] text-[#111214] placeholder-[#8E96A3] outline-none tabular-nums"
              />
              <button
                type="submit"
                className="h-8 px-3 rounded-full bg-[#F3F4F6] text-[12px] font-semibold text-[#111214] flex items-center gap-1"
              >
                <Search className="w-3.5 h-3.5" />
                <span>查询</span>
              </button>
            </form>
          )}

          {isFormOpen ? (
            <div className="flex-1 overflow-y-auto pr-0.5 pb-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!name.trim()) return;
                  if (editingFood) {
                    updateMutation.mutate();
                  } else {
                    createMutation.mutate();
                  }
                }}
                className="rounded-[24px] bg-white p-5 diffuse-shadow flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[15px] font-bold text-[#111214]">
                    {editingFood ? "编辑包装食品" : "新增常用包装食品"}
                  </span>
                  <button
                    type="button"
                    onClick={resetForm}
                    className="text-[12px] font-semibold text-[#525B69]"
                  >
                    取消
                  </button>
                </div>
                <input
                  type="text"
                  required
                  aria-label="食品名称"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="食品名称，例如：黑椒低温鸡胸肉"
                  className="w-full rounded-2xl bg-[#F3F4F6] px-4 py-2.5 text-[14px] text-[#111214] outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="品牌（选填）"
                    className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] text-[#111214] outline-none"
                  />
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="条码（选填）"
                    className="rounded-2xl bg-[#F3F4F6] px-3.5 py-2.5 text-[13px] text-[#111214] outline-none tabular-nums"
                  />
                </div>

                <div
                  data-testid="scanned-food-serving-spec"
                  className="rounded-2xl bg-[#F7F8FA] p-3 flex flex-col gap-2"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <label className="rounded-xl bg-white px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                      <span className="text-[#525B69] shrink-0">计数单位</span>
                      <select
                        aria-label="计数单位"
                        value={servingUnit}
                        onChange={(e) => setServingUnit(e.target.value)}
                        className="bg-transparent font-bold text-[#111214] outline-none"
                      >
                        {unitOptions.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="rounded-xl bg-white px-3 py-2 flex items-center justify-between gap-1 text-[12px]">
                      <span className="text-[#525B69] shrink-0">每{servingUnit}克重</span>
                      <span className="flex items-center gap-0.5 shrink-0">
                        <input
                          type="number"
                          aria-label="每份克重"
                          min={1}
                          max={5000}
                          step="0.5"
                          value={servingSizeG}
                          onChange={(e) => setServingSizeG(e.target.value)}
                          className="w-12 bg-transparent text-right font-bold text-[#111214] outline-none tabular-nums"
                        />
                        <span className="text-[11px] text-[#525B69]">g</span>
                      </span>
                    </label>
                  </div>
                  <div className="text-[12px] font-semibold text-[#047857] tabular-nums px-0.5">
                    1 {servingUnit}（{previewGrams}g）≈ {previewKcal} kcal · 蛋白 {previewProtein}g
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="rounded-xl bg-white px-3 py-2 flex items-center justify-between gap-1 text-[12px]">
                      <span className="text-[#525B69] shrink-0">整包净重</span>
                      <span className="flex items-center gap-0.5 shrink-0">
                        <input
                          type="number"
                          aria-label="整包净重"
                          min={1}
                          max={20000}
                          step="1"
                          value={packageNetG}
                          onChange={(e) => setPackageNetG(e.target.value)}
                          placeholder="选填"
                          className="w-12 bg-transparent text-right font-semibold text-[#111214] placeholder-[#8E96A3] outline-none tabular-nums"
                        />
                        <span className="text-[11px] text-[#525B69]">g</span>
                      </span>
                    </label>
                    <input
                      type="text"
                      aria-label="规格备注"
                      value={servingNote}
                      onChange={(e) => setServingNote(e.target.value)}
                      placeholder="备注，如每袋10片"
                      className="rounded-xl bg-white px-3 py-2 text-[12px] text-[#111214] placeholder-[#8E96A3] outline-none min-w-0"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2 tabular-nums">
                  {[
                    { label: "热量", val: kcal, set: setKcal },
                    { label: "蛋白g", val: proteinG, set: setProteinG },
                    { label: "碳水g", val: carbsG, set: setCarbsG },
                    { label: "脂肪g", val: fatG, set: setFatG },
                  ].map((f) => (
                    <label key={f.label} className="rounded-2xl bg-[#F3F4F6] px-2.5 py-2">
                      <div className="text-[10px] text-[#525B69]">{f.label}</div>
                      <input
                        type="number"
                        step="0.1"
                        value={f.val}
                        onChange={(e) => f.set(e.target.value)}
                        className="w-full bg-transparent text-[14px] font-bold text-[#111214] outline-none"
                      />
                    </label>
                  ))}
                </div>
                <button
                  type="submit"
                  data-testid="scanned-food-save-btn"
                  disabled={isSaving}
                  className="w-full h-[48px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
                >
                  {isSaving ? "保存中…" : editingFood ? "保存修改" : "收录至我的食物库"}
                </button>
              </form>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto flex flex-col gap-2.5">
              <button
                type="button"
                onClick={startAdding}
                className="w-full rounded-[20px] bg-white px-4 py-3 diffuse-shadow flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#111214]"
              >
                <Plus className="w-4 h-4" />
                <span>手动添加常买包装食品</span>
              </button>
              {foods.length === 0 ? (
                <div className="rounded-[24px] bg-white p-6 diffuse-shadow flex flex-col items-center text-center gap-2">
                  <span className="w-10 h-10 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69]">
                    <ScanBarcode className="w-5 h-5" />
                  </span>
                  <div className="text-[14px] font-bold text-[#111214]">还没有收录包装食品</div>
                  <p className="text-[12px] text-[#525B69] leading-relaxed">
                    拍包装营养表或手动录入后，下次可在这里一键按克重记一笔。
                  </p>
                </div>
              ) : (
                foods.map((item) => {
                  const isLogging = loggingFoodId === item.id;
                  const numericGrams = Math.max(5, Math.min(2000, Math.round(Number(logGrams) || 100)));
                  const scale = numericGrams / 100;
                  const sz = Number(item.servingSizeG) || 100;
                  const unit = item.servingUnit || "份";
                  const hasCustomSpec = Math.abs(sz - 100) > 0.1 || unit !== "份";
                  const showPackageNet =
                    item.packageNetG != null &&
                    item.packageNetG > 0 &&
                    Math.abs(item.packageNetG - sz) > 0.1;
                  return (
                    <div
                      key={item.id}
                      className="rounded-[22px] bg-white p-4 diffuse-shadow flex flex-col gap-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[15px] font-bold text-[#111214] truncate">{item.name}</div>
                          <div className="text-[12px] font-medium text-[#525B69] tabular-nums mt-0.5">
                            {item.brand ? `${item.brand} · ` : ""}
                            每 100g {Math.round(item.kcalPer100g)} kcal · 蛋白 {item.proteinPer100g}g
                          </div>
                          {hasCustomSpec ? (
                            <div className="text-[11px] font-semibold text-[#047857] tabular-nums mt-0.5">
                              1 {unit} = {sz}g ≈ {Math.round((item.kcalPer100g * sz) / 100)} kcal
                              {showPackageNet ? ` · 整包 ${item.packageNetG}g` : ""}
                            </div>
                          ) : (
                            <div className="text-[11px] font-medium text-[#8E96A3] tabular-nums mt-0.5">
                              1 份 = 100g
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (isLogging) {
                                setLoggingFoodId(null);
                              } else {
                                setLoggingFoodId(item.id);
                                setLogGrams(String(sz));
                              }
                            }}
                            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold shrink-0 active:scale-95 transition-transform ${
                              isLogging
                                ? "bg-[#F3F4F6] text-[#525B69]"
                                : "bg-[#111214] text-white"
                            }`}
                          >
                            {isLogging ? "收起" : "记一笔"}
                          </button>
                          <button
                            type="button"
                            aria-label={`编辑${item.name}`}
                            onClick={() => startEditing(item)}
                            className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69] hover:text-[#111214] active:scale-95 transition-transform"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`删除${item.name}`}
                            disabled={deleteFoodMutation.isPending}
                            onClick={() => deleteFoodMutation.mutate(item.id)}
                            className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#525B69] hover:text-[#DC2626]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isLogging && (
                        <div className="rounded-2xl bg-[#F3F4F6] p-3 flex flex-col gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {hasCustomSpec
                                ? [0.5, 1, 1.5, 2].map((mult) => {
                                    const g = Math.max(5, Math.round(sz * mult));
                                    return (
                                      <button
                                        key={mult}
                                        type="button"
                                        onClick={() => setLogGrams(String(g))}
                                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums ${
                                          numericGrams === g
                                            ? "bg-[#111214] text-white"
                                            : "bg-white text-[#525B69]"
                                        }`}
                                      >
                                        {mult}
                                        {unit}
                                      </button>
                                    );
                                  })
                                : QUICK_GRAMS.map((g) => (
                                    <button
                                      key={g}
                                      type="button"
                                      onClick={() => setLogGrams(String(g))}
                                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums ${
                                        numericGrams === g
                                          ? "bg-[#111214] text-white"
                                          : "bg-white text-[#525B69]"
                                      }`}
                                    >
                                      {g}g
                                    </button>
                                  ))}
                            </div>
                            <label className="flex items-center gap-1 rounded-xl bg-white px-2 py-1">
                              <input
                                type="number"
                                min={5}
                                max={2000}
                                value={logGrams}
                                onChange={(e) => setLogGrams(e.target.value)}
                                aria-label={`${item.name}克重`}
                                className="w-12 bg-transparent text-right text-[12px] font-bold text-[#111214] outline-none tabular-nums"
                              />
                              <span className="text-[11px] text-[#525B69]">g</span>
                            </label>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-medium text-[#525B69] tabular-nums">
                              约 <strong className="text-[#111214]">{Math.round(item.kcalPer100g * scale)} kcal</strong> · 蛋白{" "}
                              {(item.proteinPer100g * scale).toFixed(1)}g
                            </span>
                            <button
                              type="button"
                              disabled={logFoodMutation.isPending}
                              onClick={() =>
                                logFoodMutation.mutate({ food: item, grams: numericGrams })
                              }
                              className="rounded-full bg-[#111214] px-3.5 py-1.5 text-[12px] font-semibold text-white active:scale-95 transition-transform disabled:opacity-50"
                            >
                              {logFoodMutation.isPending ? "记录中…" : "确认记入"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
