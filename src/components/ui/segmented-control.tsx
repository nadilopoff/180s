"use client";

// Adapted from 21st.dev SegmentedControl (@halaska-studio, id 34762)
// https://21st.dev/@halaska-studio/components/segmented-control

import * as React from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  variant?: "light" | "dark";
  className?: string;
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  disabled = false,
  variant = "dark",
  className,
}: SegmentedControlProps<T>) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const btnRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = React.useState<{
    left: number;
    width: number;
    ready: boolean;
  }>({ left: 0, width: 0, ready: false });

  const updateIndicator = React.useCallback(() => {
    const btn = btnRefs.current[String(value)];
    const container = containerRef.current;
    if (!btn || !container) return;
    const cR = container.getBoundingClientRect();
    const bR = btn.getBoundingClientRect();
    setIndicator({
      left: bR.left - cR.left,
      width: bR.width,
      ready: true,
    });
  }, [value]);

  React.useLayoutEffect(() => {
    updateIndicator();
    window.addEventListener("resize", updateIndicator);
    return () => window.removeEventListener("resize", updateIndicator);
  }, [updateIndicator]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const idx = options.findIndex((o) => o.value === value);
    if (idx === -1) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = options[(idx + 1) % options.length];
      onChange(next.value);
      btnRefs.current[String(next.value)]?.focus();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prev = options[(idx - 1 + options.length) % options.length];
      onChange(prev.value);
      btnRefs.current[String(prev.value)]?.focus();
    }
  };

  const isDark = variant === "dark";

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      onKeyDown={handleKeyDown}
      className={cn(
        "relative inline-flex items-center rounded-[11px] p-[3px] select-none",
        isDark
          ? "bg-white/[0.06] border border-white/[0.08]"
          : "bg-[#F2F2F7]",
        disabled && "opacity-55 pointer-events-none",
        className
      )}
    >
      <div
        aria-hidden="true"
        style={{
          left: indicator.left,
          width: indicator.width,
          opacity: indicator.ready ? 1 : 0,
          transition:
            "left 260ms cubic-bezier(0.2, 0, 0, 1), width 220ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
        className={cn(
          "pointer-events-none absolute top-[3px] h-[calc(100%-6px)] rounded-[8px]",
          isDark
            ? "bg-[#232329] shadow-[0_1px_6px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.09)]"
            : "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.04)]"
        )}
      />
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            ref={(el) => {
              btnRefs.current[String(opt.value)] = el;
            }}
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative z-10 flex-1 whitespace-nowrap rounded-[8px] px-3 py-1 text-[12px] transition-colors cursor-pointer",
              isDark
                ? selected
                  ? "font-medium text-white"
                  : "font-normal text-zinc-400 hover:text-zinc-200"
                : selected
                  ? "font-medium text-[#111111]"
                  : "font-normal text-[#6E6E73] hover:text-[#111111]"
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
