import { useState } from "react";
import { Drawer } from "vaul";
import { BellRing, ShieldCheck, X } from "lucide-react";
import {
  detectAndroidVendor,
  detectRuntimePlatform,
  ROM_WHITELIST_GUIDES,
  type RomWhitelistGuide,
} from "../lib/nativeBridge";

interface RomGuideSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const VENDORS: RomWhitelistGuide["vendor"][] = [
  "xiaomi",
  "huawei",
  "honor",
  "oppo",
  "vivo",
  "generic",
];

export function RomGuideSheet({ open, onOpenChange }: RomGuideSheetProps) {
  const platform = detectRuntimePlatform();
  const [vendor, setVendor] = useState<RomWhitelistGuide["vendor"]>(() => detectAndroidVendor());
  const guide = ROM_WHITELIST_GUIDES[vendor];

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[85dvh] rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-4 outline-none overflow-y-auto"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-center justify-between">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              通知与后台保活引导
            </Drawer.Title>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="关闭引导"
              className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#525B69]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-[22px] bg-[#ECFDF5] p-4 flex items-start gap-3">
            <BellRing className="w-5 h-5 text-[#047857] shrink-0 mt-0.5" />
            <div className="text-[13px] leading-relaxed text-[#065F46]">
              {platform === "android_capacitor"
                ? "检测到 Android 客户端环境：提醒使用本机精确闹钟，建议将「食衡」加入系统省电白名单以防漏响。"
                : "iOS 需先将食衡「添加到主屏幕」以启用 Web Push；若在 Android 客户端使用，请按下方机型步骤开启后台权限。"}
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {VENDORS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVendor(v)}
                className={`rounded-full px-3 py-1.5 text-[12px] font-semibold shrink-0 ${
                  vendor === v ? "bg-[#111214] text-white" : "bg-[#F3F4F6] text-[#525B69]"
                }`}
              >
                {ROM_WHITELIST_GUIDES[v].brandName.split("（")[0]}
              </button>
            ))}
          </div>

          <div className="rounded-[22px] bg-[#F7F8FA] p-4 flex flex-col gap-3">
            <div className="flex items-center gap-2 text-[14px] font-bold text-[#111214]">
              <ShieldCheck className="w-4 h-4 text-[#10B981]" />
              <span>{guide.brandName}</span>
            </div>
            <ol className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-[#525B69]">
              {guide.steps.map((step, i) => (
                <li key={step} className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-white text-[#111214] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 diffuse-shadow">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
