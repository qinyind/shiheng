interface IosSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function IosSwitch({ checked, onChange, label, disabled = false }: IosSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="touch-target inline-flex items-center justify-center min-w-[48px] min-h-[44px] shrink-0 disabled:opacity-50"
    >
      <span
        className={`relative block w-12 h-7 rounded-full transition-colors ${
          checked ? "bg-[#10B981]" : "bg-[#D1D5DB]"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-5" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
}
