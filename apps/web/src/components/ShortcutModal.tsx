import { useState } from "react";
import { Drawer } from "vaul";
import { Check, Copy, RefreshCw, X } from "lucide-react";
import { useApp } from "../state/AppContext";

interface ShortcutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  webhookToken: string;
  onRotateToken: () => Promise<void>;
  rotating: boolean;
}

export function ShortcutModal({
  open,
  onOpenChange,
  webhookToken,
  onRotateToken,
  rotating,
}: ShortcutModalProps) {
  const { showToast } = useApp();
  const [copied, setCopied] = useState(false);

  const origin =
    typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : "https://meal.yourdomain.com";
  const webhookUrl = webhookToken
    ? `${origin}/api/v1/webhooks/weight/${webhookToken}`
    : "";

  const handleCopy = async () => {
    if (!webhookUrl) return;
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      showToast("已复制专属同步链接", "success");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("请长按链接手动复制");
    }
  };

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[#111214]/25 backdrop-blur-[3px]" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 z-50 w-full max-w-[430px] max-h-[86dvh] rounded-t-[32px] bg-white px-5 pt-3 pb-8 safe-pb sheet-shadow flex flex-col gap-4 outline-none overflow-y-auto"
        >
          <div className="w-10 h-1 rounded-full bg-[#D1D5DB] mx-auto shrink-0" />

          <div className="flex items-center justify-between">
            <Drawer.Title className="text-[20px] font-extrabold text-[#111214]">
              体重自动同步
            </Drawer.Title>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="关闭同步教程"
              className="w-8 h-8 rounded-full bg-[#F2F3F6] flex items-center justify-center text-[#525B69]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-[13px] leading-relaxed text-[#525B69]">
            在 iPhone「快捷指令」中配置一次自动化，每天上秤写入 Apple 健康后，体重将自动同步至食衡。
          </p>

          {/* Copyable Webhook URL Card */}
          <div className="rounded-[22px] bg-[#F3F4F6] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[#525B69]">个人专属接收地址（免登录）</span>
              <button
                type="button"
                disabled={rotating}
                onClick={() => void onRotateToken()}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#525B69] active:text-[#111214]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rotating ? "animate-spin" : ""}`} />
                <span>重置令牌</span>
              </button>
            </div>
            <div className="rounded-2xl bg-white px-3.5 py-2.5 text-[12px] font-medium text-[#111214] break-all select-all">
              {webhookUrl || "正在获取专属同步链接…"}
            </div>
            <button
              type="button"
              disabled={!webhookUrl}
              onClick={() => void handleCopy()}
              className="w-full h-[46px] rounded-2xl bg-[#111214] text-white text-[14px] font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              {copied ? <Check className="w-4 h-4 text-[#10B981]" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? "已复制同步链接" : "一键复制链接"}</span>
            </button>
          </div>

          {/* 3-Step iOS Shortcuts Tutorial */}
          <div className="rounded-[22px] bg-[#F7F8FA] p-4 flex flex-col gap-3">
            <span className="text-[13px] font-bold text-[#111214]">iOS 快捷指令 3 步配置</span>
            <ol className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-[#525B69]">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-white text-[#111214] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 diffuse-shadow">
                  1
                </span>
                <span>打开 iPhone「快捷指令」→「自动化」→ 新建「特定时间」（如每天 08:30，开启立即运行）。</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-white text-[#111214] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 diffuse-shadow">
                  2
                </span>
                <span>添加操作「查找健康样本」：类型选「体重」，按开始日期降序排列，限制 1 条。</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-white text-[#111214] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 diffuse-shadow">
                  3
                </span>
                <span>
                  添加「获取 URL 内容」：粘贴上方链接，方法选 POST，请求体选 JSON，添加字段{" "}
                  <strong className="text-[#111214]">weightKg</strong> 填入上一步的健康样本数值即可。
                </span>
              </li>
            </ol>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
