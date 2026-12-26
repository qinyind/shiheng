interface HeroCalorieRingProps {
  percent: number;
  overBudget?: boolean;
}

export function HeroCalorieRing({ percent, overBudget = false }: HeroCalorieRingProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);

  return (
    <div className="relative w-[88px] h-[88px] flex items-center justify-center shrink-0">
      <svg className="w-[88px] h-[88px] -rotate-90" viewBox="0 0 88 88" aria-hidden="true">
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          stroke={overBudget ? "#FDE8C8" : "#ECEEF2"}
          strokeWidth="8"
        />
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          stroke={overBudget ? "#D97706" : "#111214"}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference.toFixed(2)}
          strokeDashoffset={offset.toFixed(2)}
          style={{ transition: "stroke-dashoffset 320ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[15px] font-bold text-[#111214] tabular-nums leading-none">
          {clamped}%
        </span>
        <span className="text-[10px] font-medium text-[#525B69] mt-0.5">
          {overBudget ? "偏满" : "已用"}
        </span>
      </div>
    </div>
  );
}

interface MiniMacroRingProps {
  percent: number;
  trackColor: string;
  strokeColor: string;
}

export function MiniMacroRing({ percent, trackColor, strokeColor }: MiniMacroRingProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);

  return (
    <svg className="w-5 h-5 -rotate-90 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r={radius} fill="none" stroke={trackColor} strokeWidth="3" />
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke={strokeColor}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference.toFixed(2)}
        strokeDashoffset={offset.toFixed(2)}
        style={{ transition: "stroke-dashoffset 280ms ease" }}
      />
    </svg>
  );
}
