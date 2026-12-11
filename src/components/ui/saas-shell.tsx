"use client";

// Adapted from 21st.dev SaaS Template (@waleedkibhen, id 8948)
// https://21st.dev/@waleedkibhen/components/saa-s-template

import * as React from "react";
import { cn } from "@/lib/utils";

export interface SaasButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "secondary" | "ghost" | "gradient" | "danger";
  size?: "sm" | "default" | "lg";
}

export const SaasButton = React.forwardRef<HTMLButtonElement, SaasButtonProps>(
  (
    {
      variant = "default",
      size = "default",
      className = "",
      children,
      ...props
    },
    ref
  ) => {
    const base =
      "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:pointer-events-none disabled:opacity-40 cursor-pointer";

    const variants: Record<NonNullable<SaasButtonProps["variant"]>, string> = {
      default: "bg-white text-black hover:bg-zinc-200 active:scale-[0.98]",
      secondary:
        "bg-white/[0.08] text-zinc-100 border border-white/[0.10] hover:bg-white/[0.13] active:scale-[0.98]",
      ghost: "text-zinc-400 hover:text-white hover:bg-white/[0.06]",
      gradient:
        "bg-gradient-to-b from-white via-white/95 to-white/75 text-black shadow-[0_1px_16px_rgba(255,255,255,0.16)] hover:scale-[1.02] active:scale-[0.98]",
      danger:
        "bg-[#FF453A] text-white hover:bg-[#FF3B30] shadow-[0_1px_18px_rgba(255,69,58,0.32)] active:scale-[0.98]",
    };

    const sizes: Record<NonNullable<SaasButtonProps["size"]>, string> = {
      sm: "h-9 px-3.5 text-[13px]",
      default: "h-10 px-4 text-sm",
      lg: "h-11 px-6 text-[15px]",
    };

    return (
      <button
        ref={ref}
        className={cn(base, variants[variant], sizes[size], className)}
        {...props}
      >
        {children}
      </button>
    );
  }
);

SaasButton.displayName = "SaasButton";

/**
 * Warm atmospheric horizon backlight inspired by 21st.dev saa-s-template.
 * Pure CSS radial layers so it renders reliably offline and in any viewport.
 */
export function HorizonGlow() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -top-24 left-1/2 -z-0 h-64 w-[92%] -translate-x-1/2 overflow-visible"
    >
      <div
        className="h-full w-full opacity-90 blur-3xl"
        style={{
          background:
            "radial-gradient(50% 60% at 50% 62%, rgba(245, 158, 11, 0.34) 0%, rgba(16, 185, 129, 0.22) 38%, rgba(129, 140, 248, 0.18) 65%, rgba(0, 0, 0, 0) 100%)",
        }}
      />
    </div>
  );
}
