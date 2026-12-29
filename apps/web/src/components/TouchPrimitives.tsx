import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";

type IconButtonVariant = "surface" | "muted" | "ghost" | "solid" | "danger";

interface TouchIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: IconButtonVariant;
  /**
   * "md" renders the visual circle at the full 44x44px hit box.
   * "sm" keeps the interactive button at 44x44px while rendering a compact 32x32px
   * visual circle inside for dense headers and inline steppers.
   */
  visualSize?: "md" | "sm";
  children: ReactNode;
}

const ICON_VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  surface: "bg-white diffuse-shadow text-[#111214]",
  muted: "bg-[#F3F4F6] text-[#525B69] hover:text-[#111214]",
  ghost: "bg-transparent text-[#525B69] hover:text-[#111214]",
  solid: "bg-[#111214] text-white",
  danger: "bg-[#F3F4F6] text-[#525B69] hover:text-[#DC2626]",
};

export function TouchIconButton({
  variant = "surface",
  visualSize = "md",
  className = "",
  type = "button",
  children,
  ...rest
}: TouchIconButtonProps) {
  if (visualSize === "sm") {
    return (
      <button
        type={type}
        className={`touch-target inline-flex items-center justify-center rounded-full shrink-0 active:scale-95 transition-transform disabled:opacity-40 ${className}`}
        {...rest}
      >
        <span
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${ICON_VARIANT_CLASSES[variant]}`}
        >
          {children}
        </span>
      </button>
    );
  }

  return (
    <button
      type={type}
      className={`touch-target w-11 h-11 rounded-full inline-flex items-center justify-center shrink-0 active:scale-95 transition-transform disabled:opacity-40 ${ICON_VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

type PillVariant = "solid" | "surface" | "muted" | "soft" | "amber" | "emerald" | "ghost";

interface TouchPillButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PillVariant;
  /**
   * When true, the outer button preserves a >=44x44px hit box while rendering
   * a sleeker visual pill inside for dense mobile headers and inline toolbars.
   */
  compactVisual?: boolean;
  pillClassName?: string;
  children: ReactNode;
}

const PILL_VARIANT_CLASSES: Record<PillVariant, string> = {
  solid: "bg-[#111214] text-white",
  surface: "bg-white diffuse-shadow text-[#111214]",
  muted: "bg-[#E8EAEE] text-[#111214]",
  soft: "bg-[#F3F4F6] text-[#111214]",
  amber: "bg-[#FEF7EC] text-[#92400E]",
  emerald: "bg-[#ECFDF5] text-[#047857]",
  ghost: "bg-transparent text-[#525B69] hover:text-[#111214]",
};

export function TouchPillButton({
  variant = "surface",
  compactVisual = false,
  className = "",
  pillClassName = "",
  type = "button",
  children,
  ...rest
}: TouchPillButtonProps) {
  if (compactVisual) {
    return (
      <button
        type={type}
        className={`touch-target inline-flex items-center justify-center rounded-full shrink-0 active:scale-95 transition-transform disabled:opacity-50 ${className}`}
        {...rest}
      >
        <span
          className={`inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-semibold whitespace-nowrap transition-colors ${PILL_VARIANT_CLASSES[variant]} ${pillClassName}`}
        >
          {children}
        </span>
      </button>
    );
  }

  return (
    <button
      type={type}
      className={`touch-target inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold whitespace-nowrap shrink-0 active:scale-95 transition-transform disabled:opacity-50 ${PILL_VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface TouchSegmentGroupProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

export function TouchSegmentGroup({
  className = "",
  children,
  ...rest
}: TouchSegmentGroupProps) {
  return (
    <div
      className={`rounded-2xl bg-[#F3F4F6] p-1 items-center ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

interface TouchSegmentButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: "default" | "amber" | "solid";
  children: ReactNode;
}

export function TouchSegmentButton({
  active = false,
  tone = "default",
  className = "",
  type = "button",
  children,
  ...rest
}: TouchSegmentButtonProps) {
  const activeClass =
    tone === "amber"
      ? "bg-[#FEF3C7] text-[#B45309] font-bold"
      : tone === "solid"
        ? "bg-[#111214] text-white font-semibold"
        : "bg-white text-[#111214] font-bold shadow-xs";

  return (
    <button
      type={type}
      className={`touch-target rounded-xl px-2 text-[12px] inline-flex items-center justify-center gap-1 transition-colors ${
        active ? activeClass : "text-[#525B69] font-semibold"
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface SheetCloseButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  surface?: "muted" | "white";
}

export function SheetCloseButton({
  label,
  surface = "muted",
  className = "",
  ...rest
}: SheetCloseButtonProps) {
  return (
    <TouchIconButton
      variant={surface === "white" ? "surface" : "muted"}
      visualSize="sm"
      aria-label={label}
      className={className}
      {...rest}
    >
      <X className="w-4 h-4" strokeWidth={2.2} />
    </TouchIconButton>
  );
}
