import { useState } from "react";
import { Lock, User } from "lucide-react";
import { useApp } from "../state/AppContext";

export function LoginPage() {
  const { signInLive, enterDemoMode } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [enteringDemo, setEnteringDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleEnterDemo = async () => {
    if (enteringDemo || submitting) return;
    setEnteringDemo(true);
    setError(null);
    try {
      await enterDemoMode();
    } catch (err) {
      setError(err instanceof Error ? err.message : "演示数据加载失败，请重试");
    } finally {
      setEnteringDemo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("请输入账号与密码");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await signInLive(username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败，请检查账号或密码");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#F3F4F6] flex items-center justify-center px-5 py-10">
      <main className="w-full max-w-[390px] flex flex-col gap-6">
        {/* Minimal Brand Anchor */}
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="w-16 h-16 rounded-[22px] bg-[#111214] diffuse-shadow flex items-center justify-center">
            <svg className="w-9 h-9" viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="21" fill="none" stroke="#2D3139" strokeWidth="5.5" />
              <path
                d="M 32 11 A 21 21 0 1 1 14 43"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="5.5"
                strokeLinecap="round"
              />
              <circle cx="32" cy="32" r="5" fill="#10B981" />
            </svg>
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="text-[28px] font-extrabold tracking-tight text-[#111214] leading-none">
              食衡
            </h1>
            <p className="text-[13px] font-medium text-[#525B69]">
              精准算餐与无负担每日节奏
            </p>
          </div>
        </div>

        {/* Pure Ceramic Login Card */}
        <section className="rounded-[28px] bg-white p-6 diffuse-shadow flex flex-col gap-5">
          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-[#525B69] px-1">账号</span>
              <div className="h-[48px] rounded-2xl bg-[#F3F4F6] px-3.5 flex items-center gap-2.5 focus-within:ring-2 focus-within:ring-[#111214]/15">
                <User className="w-4 h-4 text-[#8E96A3] shrink-0" />
                <input
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="输入你的用户名"
                  className="flex-1 bg-transparent text-[15px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-[#525B69] px-1">密码</span>
              <div className="h-[48px] rounded-2xl bg-[#F3F4F6] px-3.5 flex items-center gap-2.5 focus-within:ring-2 focus-within:ring-[#111214]/15">
                <Lock className="w-4 h-4 text-[#8E96A3] shrink-0" />
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="输入登录密码"
                  className="flex-1 bg-transparent text-[15px] font-medium text-[#111214] placeholder-[#8E96A3] outline-none"
                />
              </div>
            </label>

            {error && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FEF7EC] px-3.5 py-2.5 text-[12px] font-medium text-[#92400E]"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 w-full h-[50px] rounded-2xl bg-[#111214] hover:bg-[#27292E] text-white text-[15px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              {submitting ? "正在登录…" : "登录"}
            </button>
          </form>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              disabled={enteringDemo || submitting}
              onClick={() => void handleEnterDemo()}
              className="w-full h-[46px] rounded-2xl bg-[#ECEEF2] text-[#111214] text-[14px] font-semibold active:scale-[0.99] transition-transform disabled:opacity-50"
            >
              演示数据快速预览
            </button>
          </div>
        </section>

        <p className="text-center text-[12px] font-medium text-[#8E96A3]">
          自动直连当前站点服务 · 离线缓存随时可查
        </p>
      </main>
    </div>
  );
}
