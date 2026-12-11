"use client";

// Adapted from 21st.dev Waveform (@aadixc0de / chatcn.dev, id 45626)
// https://21st.dev/@aadixc0de/components/waveform

import * as React from "react";
import { cn } from "@/lib/utils";

type LevelSource = number | (() => number);

export interface WaveformProps
  extends Omit<React.ComponentProps<"div">, "children"> {
  variant?: "bars" | "line";
  level?: LevelSource;
  active?: boolean;
  barWidth?: number;
  gap?: number;
  idleColor?: string;
  label?: string;
}

const RATE = 16;
const FADE = 0.14;

const clamp01 = (v: number) =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

const shape = (v: number) => clamp01(v) ** 0.75;

function readLevel(level: LevelSource | undefined): number {
  if (level === undefined) return 0;
  return clamp01(typeof level === "function" ? level() : level);
}

function drawBars(
  ctx: CanvasRenderingContext2D,
  values: number[],
  x0: number,
  step: number,
  bar: number,
  height: number
) {
  const mid = height / 2;
  const min = Math.min(bar, height);
  ctx.beginPath();
  for (let i = 0; i < values.length; i++) {
    const h = Math.max(min, shape(values[i] ?? 0) * height);
    const x = x0 + i * step;
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, mid - h / 2, bar, h, bar / 2);
    } else {
      ctx.rect(x, mid - h / 2, bar, h);
    }
  }
  ctx.fill();
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  values: number[],
  x0: number,
  step: number,
  height: number,
  lineWidth: number
) {
  const mid = height / 2;
  const amp = (height - lineWidth * 2) / 2;
  const pts: [number, number][] = values.map((v, i) => [
    x0 + i * step + step / 2,
    mid + (i % 2 === 0 ? -1 : 1) * shape(v) * amp,
  ]);
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

function fadeEdge(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
) {
  const w = width * FADE;
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, "black");
  g.addColorStop(1, "transparent");
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, height);
  ctx.restore();
}

export function Waveform({
  variant = "bars",
  level,
  active = false,
  barWidth,
  gap = 2.5,
  idleColor = "rgba(255,255,255,0.18)",
  label,
  className,
  ...props
}: WaveformProps) {
  const bar = barWidth ?? (variant === "line" ? 1.5 : 2.5);
  const step = variant === "line" ? Math.max(10, bar + gap) : bar + gap;

  const propsRef = React.useRef({
    variant,
    level,
    active,
    bar,
    gap,
    step,
    idleColor,
  });
  propsRef.current = { variant, level, active, bar, gap, step, idleColor };

  const stateRef = React.useRef({
    canvas: null as HTMLCanvasElement | null,
    ctx: null as CanvasRenderingContext2D | null,
    raf: 0,
    running: false,
    last: 0,
    history: [] as number[],
    since: 0,
    hold: 0,
  });

  const drawFrame = React.useCallback((now: number) => {
    const st = stateRef.current;
    st.raf = 0;
    const canvas = st.canvas;
    const ctx = st.ctx;
    if (!canvas || !ctx) {
      st.running = false;
      return;
    }

    const dt = st.last
      ? Math.min(0.05, Math.max(0, (now - st.last) / 1000))
      : 1 / 60;
    st.last = now;

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const bw = Math.max(1, Math.round(width * dpr));
    const bh = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const p = propsRef.current;
    const count = Math.max(1, Math.floor((width + p.gap) / p.step));
    const computedColor = getComputedStyle(canvas).color || "#111111";

    if (!p.active) {
      st.history = [];
      st.hold = 0;
      st.since = 0;
      ctx.fillStyle = p.idleColor;
      ctx.strokeStyle = p.idleColor;
      const resting = new Array<number>(count).fill(0);
      if (p.variant === "line") {
        drawLine(ctx, resting, 0, p.step, height, p.bar);
      } else {
        drawBars(ctx, resting, 0, p.step, p.bar, height);
      }
      st.running = false;
      st.last = 0;
      return;
    }

    const current = readLevel(p.level);
    st.hold = Math.max(st.hold, current);
    st.since += dt;
    const interval = 1 / RATE;

    while (st.since >= interval) {
      st.since -= interval;
      st.history.push(
        p.variant === "line"
          ? st.hold * (0.45 + 0.55 * Math.random())
          : st.hold
      );
      st.hold = current;
    }

    const keep = count + 1;
    if (st.history.length > keep) {
      st.history.splice(0, st.history.length - keep);
    }

    const values =
      st.history.length < keep
        ? [
            ...new Array<number>(keep - st.history.length).fill(0),
            ...st.history,
          ]
        : st.history;

    const offset = (st.since / interval) * p.step;
    const x0 = width - p.bar - (keep - 1) * p.step - offset;

    ctx.fillStyle = computedColor;
    ctx.strokeStyle = computedColor;

    if (p.variant === "line") {
      drawLine(ctx, values, x0, p.step, height, p.bar);
    } else {
      drawBars(ctx, values, x0, p.step, p.bar, height);
    }
    fadeEdge(ctx, width, height);

    st.raf = requestAnimationFrame(drawFrameRef.current);
  }, []);

  const drawFrameRef = React.useRef(drawFrame);
  drawFrameRef.current = drawFrame;

  const invalidate = React.useCallback(() => {
    const st = stateRef.current;
    if (st.running || !st.ctx) return;
    st.running = true;
    st.raf = requestAnimationFrame(drawFrameRef.current);
  }, []);

  const attachCanvas = React.useCallback(
    (canvas: HTMLCanvasElement | null) => {
      const st = stateRef.current;
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = 0;
      st.running = false;
      st.canvas = canvas;
      st.ctx = canvas ? canvas.getContext("2d") : null;
      if (st.ctx) invalidate();
    },
    [invalidate]
  );

  React.useEffect(() => {
    const canvas = stateRef.current.canvas;
    if (!canvas) return;
    const ro = new ResizeObserver(() => invalidate());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [invalidate]);

  React.useEffect(() => {
    void [active, variant, bar, gap];
    invalidate();
  }, [active, variant, bar, gap, invalidate]);

  React.useEffect(
    () => () => {
      const st = stateRef.current;
      if (st.raf) cancelAnimationFrame(st.raf);
    },
    []
  );

  return (
    <div
      role="img"
      aria-label={label ?? (active ? "Nivel de voz en vivo" : "En espera")}
      className={cn("relative h-8 w-full min-w-0 text-[#111111]", className)}
      {...props}
    >
      <canvas ref={attachCanvas} className="absolute inset-0 size-full" />
    </div>
  );
}

export default Waveform;
