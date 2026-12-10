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
  role: "Juez YC / Producto" | "Juez Técnico" | "Sponsor Supabase";
  provider: "Gemini" | "Groq" | "OpenAI" | "GB10";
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
    label: "Guion flojo (Intento 1 — Cortado)",
    durationSeconds: 180,
    wasCutOff: true,
    transcript:
      "Hola a todos, eh, muchas gracias por la invitación, estamos súper contentos de estar aquí hoy en la hackatón. Bueno, este, les cuento un poco primero sobre nuestra motivación y por qué decidimos hacer esto. O sea, cuando uno va a una hackatón, tipo, siempre pasa que construye cosas súper bacanes, pero digamos que al final el pitch sale medio desordenado. Eh, entonces pensamos que sería buena idea hacer una herramienta con inteligencia artificial para practicar presentaciones. Bueno, primero quiero explicar la historia del problema: en muchas universidades y aceleradoras la gente se pone nerviosa, o sea, habla muy rápido o se pasa del tiempo, y nosotros probamos subir audios a ChatGPT pero digamos que no te da tanta presión. Este, les voy a mostrar rápido la pantalla aunque todavía estamos ajustando una parte, aquí arriba puedes elegir el tiempo y escribir tu pitch, y por detrás tenemos un servidor y una base de datos que guarda los intentos y usa un modelo grande de lenguaje para darte consejos y preguntas. Eh, también nos gustaría agregar muchas cosas más en el futuro como análisis de video, postura corporal, integración con diapositivas y...",
  },
  strongAttempt: {
    label: "Guion afinado (Intento 2 — Ganador)",
    durationSeconds: 158,
    wasCutOff: false,
    transcript:
      "El 70% de los equipos en una hackatón pierde puntos no por el código, sino porque les cortan el micrófono antes de terminar la demo. Construimos 180s: una cámara de presión contrarreloj que entrena tu pitch bajo corte real y lo calibra contra pitches ganadores de Platanus, Supabase Hackathons y YC. Vamos directo a la demo en vivo. Aquí selecciono el preset Supabase 90m Hackathon en 180 segundos e inicio el intento: el cronómetro corre con fases en vivo —Hook, Demo, Arquitectura y Cierre— mientras Web Speech transcribe en tiempo real y mide palabras por minuto y muletillas. Si llegas a cero, corta el micrófono de verdad y evalúa qué quedó afuera. Al detener, el backend envía tu transcripción a Supabase pgvector mediante la RPC match_benchmark_pitches para recuperar los pitches históricos más parecidos y dispara un jurado multi-modelo en paralelo (Producto, Técnico y Sponsor Supabase) para evitar sesgos de una sola IA. Cada intento se guarda en Postgres con Supabase Anonymous Auth y Row Level Security para medir tu delta real entre el Intento 1 y el Intento 2: aquí vemos cómo pasamos de 61 a 89 puntos bajando muletillas y entrando a la demo en 18 segundos. Con 180s practicas bajo la presión real del escenario y llegas con datos, no suposiciones. Muchas gracias.",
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
