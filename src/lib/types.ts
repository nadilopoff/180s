export type TargetSeconds = 90 | 120 | 180;

export type HackathonPresetId =
  | "supabase-90m"
  | "platanus-demo"
  | "yc-60s"
  | "custom";

export interface BenchmarkMatch {
  id: string;
  source_event: string;
  project_name: string;
  won_prize: boolean;
  duration_seconds: number;
  intro_seconds: number;
  overall_score: number;
  transcript?: string;
  rubric_feedback: string;
  similarity: number;
}

export interface FillerStats {
  total: number;
  breakdown: Record<string, number>;
}

export interface RubricCheck {
  criterion: string;
  covered: boolean;
  note: string;
}

export interface JudgeQuestion {
  persona: "Juez Técnico" | "Sponsor Supabase";
  question: string;
  tip: string;
}

export interface PanelJudgeVerdict {
  role: "Juez Producto" | "Juez Técnico" | "Sponsor Supabase";
  provider: "Gemini" | "OpenAI";
  model: string;
  score: number;
  verdict: string;
  strongest_point: string;
  biggest_risk: string;
  latency_ms: number;
}

export interface EvaluationResult {
  calibrated_score: number; // 0-100
  model_used: string; // ej. "Jurado 3x (Gemini + Groq)" o "Jurado 3x (Gemini 3.5 Flash)"
  benchmark_comparison: {
    closest_reference: string;
    pacing_verdict: string;
  };
  rubric_checks: RubricCheck[];
  cut_off_analysis: string;
  compressed_hook_15s: string;
  judge_questions: JudgeQuestion[];
  // Panel multi-modelo y telemetría agregados por el backend
  panel_judges?: PanelJudgeVerdict[];
  score_spread?: number;
  matched_benchmarks?: BenchmarkMatch[];
  filler_stats?: FillerStats;
  word_count?: number;
  wpm?: number;
  latency_ms?: number;
}

export interface PitchSession {
  id: string;
  user_id?: string;
  title: string;
  hackathon_preset: string;
  rubric_text: string;
  target_seconds: TargetSeconds;
  created_at: string;
}

export interface PitchAttempt {
  id: string;
  session_id: string;
  user_id?: string;
  attempt_number: number;
  duration_seconds: number;
  was_cut_off: boolean;
  transcript: string;
  wpm: number;
  overall_score: number;
  feedback_json: EvaluationResult;
  created_at: string;
}

export interface HackathonPreset {
  id: HackathonPresetId;
  label: string;
  defaultTargetSeconds: TargetSeconds;
  rubricText: string;
}

export const HACKATHON_PRESETS: Record<HackathonPresetId, HackathonPreset> = {
  "supabase-90m": {
    id: "supabase-90m",
    label: "Supabase 90m Hackathon",
    defaultTargetSeconds: 180,
    rubricText: [
      "1. Hook y problema concreto en los primeros 20 segundos (sin relleno ni slides de bienvenida).",
      "2. Demo en vivo funcionando de extremo a extremo antes del minuto 1.",
      "3. Uso genuino de Supabase (pgvector, Auth anónima/RLS, Postgres) integrado en el flujo real.",
      "4. Diferenciación técnica e IA con criterio (calibración RAG con pgvector, telemetría en vivo y baja latencia).",
      "5. Cierre claro con impacto medible antes de que se corte el reloj.",
    ].join("\n"),
  },
  "platanus-demo": {
    id: "platanus-demo",
    label: "Platanus / Demo Day",
    defaultTargetSeconds: 180,
    rubricText: [
      "1. Apertura memorable en 15s: qué construiste y qué dolor urgente resuelve.",
      "2. Dolor cuantificado con un caso real y concreto.",
      "3. Demo rápida y tangible del producto funcionando.",
      "4. Diferenciación técnica o ventaja difícil de copiar.",
      "5. Cierre nítido con tracción, próximos pasos o ask concreto.",
    ].join("\n"),
  },
  "yc-60s": {
    id: "yc-60s",
    label: "YC 60s Pitch",
    defaultTargetSeconds: 90,
    rubricText: [
      "1. Qué hace el producto en una sola frase limpia, sin buzzwords.",
      "2. Por qué el problema importa hoy y quién lo sufre con urgencia.",
      "3. Prueba concreta de valor (demo en vivo o métrica real).",
      "4. Por qué este equipo o arquitectura gana frente a alternativas genéricas.",
    ].join("\n"),
  },
  custom: {
    id: "custom",
    label: "Personalizada",
    defaultTargetSeconds: 180,
    rubricText: [
      "1. Claridad del problema y audiencia.",
      "2. Demostración clara del producto.",
      "3. Solidez de la arquitectura técnica.",
      "4. Ritmo, concisión y cierre dentro del tiempo.",
    ].join("\n"),
  },
};

export interface PitchPhase {
  id: string;
  label: string;
  shortLabel: string;
  startPct: number;
  endPct: number;
  accentClass: string;
  barClass: string;
}

export const PITCH_PHASES: PitchPhase[] = [
  {
    id: "hook",
    label: "Hook & Problema",
    shortLabel: "Hook",
    startPct: 0,
    endPct: 15,
    accentClass: "text-sky-400",
    barClass: "bg-sky-500",
  },
  {
    id: "demo",
    label: "Demo en vivo",
    shortLabel: "Demo",
    startPct: 15,
    endPct: 55,
    accentClass: "text-emerald-400",
    barClass: "bg-emerald-500",
  },
  {
    id: "arch",
    label: "Arquitectura / Supabase",
    shortLabel: "Arquitectura",
    startPct: 55,
    endPct: 85,
    accentClass: "text-violet-400",
    barClass: "bg-violet-500",
  },
  {
    id: "close",
    label: "Impacto & Cierre",
    shortLabel: "Cierre",
    startPct: 85,
    endPct: 100,
    accentClass: "text-amber-400",
    barClass: "bg-amber-500",
  },
];

export const DEMO_SCRIPTS = {
  weakAttempt: {
    label: "Ejemplo 1 (cortado en 0s)",
    durationSeconds: 180,
    wasCutOff: true,
    transcript:
      "Hola a todos, eh, muchas gracias por el espacio, estamos muy contentos de estar aquí hoy. Bueno, este, primero les cuento un poco la motivación detrás del proyecto. O sea, cuando uno va a una hackatón, tipo, pasa que construye algo bueno pero digamos que al final el pitch sale desordenado. Eh, entonces hicimos una app para practicar presentaciones antes de subir al escenario. Primero quiero dar un poco de contexto: mucha gente habla muy rápido o se queda sin tiempo, y subir un audio a un chat normal no te da la presión real. Este, ahora les muestro la pantalla donde eliges el tiempo, escribes o dictas tu texto, y al final un modelo te da consejos y preguntas. También a futuro queremos agregar análisis de cámara, diapositivas y...",
  },
  strongAttempt: {
    label: "Ejemplo 2 (afinado)",
    durationSeconds: 152,
    wasCutOff: false,
    transcript:
      "La mayoría de los equipos en una hackatón pierde puntos porque se queda sin tiempo antes de terminar la demo. Construimos 180s: una cámara de práctica contrarreloj que corta el micrófono en cero y calibra tu pitch contra ganadores reales de Platanus, Supabase y YC. Vamos directo a la demo. Elijo 180 segundos, activo el dictado en vivo y la barra marca cada bloque: Hook, Demo, Arquitectura y Cierre. Al detener, el servidor vectoriza mi transcripción con Gemini Embeddings, consulta Supabase pgvector mediante la RPC match_benchmark_pitches y evalúa con tres jurados independientes en Gemini 3.5 Flash: Producto, Técnico y Sponsor Supabase. Cada intento se guarda en Postgres con Supabase Anonymous Auth y Row Level Security para medir el delta entre intentos: pasamos de 58 a 88 puntos bajando muletillas y entrando a la demo antes del segundo 20. Con 180s practicas bajo el reloj real y subes al escenario con datos. Muchas gracias.",
  },
} as const;

const FILLER_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "eh", regex: /\beh+\b/gi },
  { label: "este", regex: /\beste\b/gi },
  { label: "o sea", regex: /\bo\s+sea\b/gi },
  { label: "tipo", regex: /\btipo\b/gi },
  { label: "digamos", regex: /\bdigamos\b/gi },
  { label: "bueno", regex: /\bbueno\b/gi },
  { label: "mmm", regex: /\bmmm+\b/gi },
  { label: "em", regex: /\bem+\b/gi },
  { label: "like", regex: /\blike\b/gi },
  { label: "um", regex: /\bum+\b/gi },
  { label: "uh", regex: /\buh+\b/gi },
  { label: "basically", regex: /\bbasically\b/gi },
  { label: "actually", regex: /\bactually\b/gi },
  { label: "you know", regex: /\byou\s+know\b/gi },
];

export function analyzeTranscriptTelemetry(
  transcript: string,
  durationSeconds: number
): { wordCount: number; wpm: number; fillerStats: FillerStats } {
  const cleaned = transcript.trim();
  const wordCount = cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;
  const safeDuration = Math.max(durationSeconds, 1);
  const wpm = wordCount > 0 ? Math.round((wordCount / safeDuration) * 60) : 0;

  const breakdown: Record<string, number> = {};
  let total = 0;

  if (cleaned) {
    for (const { label, regex } of FILLER_PATTERNS) {
      const matches = cleaned.match(regex);
      if (matches && matches.length > 0) {
        breakdown[label] = matches.length;
        total += matches.length;
      }
    }
  }

  return {
    wordCount,
    wpm,
    fillerStats: { total, breakdown },
  };
}
