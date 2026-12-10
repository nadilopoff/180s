import { NextResponse } from "next/server";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";
import {
  analyzeTranscriptTelemetry,
  type BenchmarkMatch,
  type EvaluationResult,
  type JudgeQuestion,
  type PanelJudgeVerdict,
  type PitchAttempt,
  type RubricCheck,
} from "@/lib/types";

interface EvaluateRequestBody {
  sessionId?: string | null;
  attemptNumber?: number;
  transcript?: string;
  durationSeconds?: number;
  targetSeconds?: number;
  wasCutOff?: boolean;
  rubricText?: string;
  userToken?: string | null;
}

function isRealValue(value: string | undefined, placeholders: string[]): boolean {
  if (!value || !value.trim()) return false;
  return !placeholders.some((p) => value.includes(p));
}

function clampScore(value: unknown, fallback = 65): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function extractJsonFromLlm(raw: string): Record<string, unknown> {
  // 1. Remover bloques <think>...</think> comunes en modelos Qwen3
  let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  // 2. Remover fences de Markdown ```json ... ``` o ``` ... ```
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  // 3. Extraer desde el primer '{' hasta el último '}'
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("La respuesta del modelo no contiene un objeto JSON válido.");
  }

  const slice = cleaned.slice(firstBrace, lastBrace + 1);
  return JSON.parse(slice) as Record<string, unknown>;
}

function normalizeEvaluation(
  parsed: Record<string, unknown>,
  modelUsed: string,
  wasCutOff: boolean
): EvaluationResult {
  const rawBench =
    (parsed.benchmark_comparison as Record<string, unknown> | undefined) ?? {};

  const rawChecks = Array.isArray(parsed.rubric_checks)
    ? parsed.rubric_checks
    : [];

  const rubric_checks: RubricCheck[] = rawChecks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      criterion: String(item.criterion ?? "Criterio de rúbrica").trim(),
      covered: Boolean(item.covered),
      note: String(item.note ?? "").trim(),
    }));

  const rawQuestions = Array.isArray(parsed.judge_questions)
    ? parsed.judge_questions
    : [];

  const normalizedQuestions: JudgeQuestion[] = rawQuestions
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .slice(0, 2)
    .map((item, idx) => {
      const rawPersona = String(item.persona ?? "").toLowerCase();
      const persona: "Juez Técnico" | "Sponsor Supabase" =
        rawPersona.includes("supabase") || rawPersona.includes("sponsor")
          ? "Sponsor Supabase"
          : idx === 1
            ? "Sponsor Supabase"
            : "Juez Técnico";

      return {
        persona,
        question: String(
          item.question ??
            (persona === "Juez Técnico"
              ? "¿Qué parte del flujo técnico puede fallar en vivo y cómo garantizan baja latencia?"
              : "¿Por qué Supabase es indispensable en esta arquitectura y no un almacenamiento genérico?")
        ).trim(),
        tip: String(
          item.tip ??
            "Responde con un dato concreto de arquitectura y un número real en menos de 20 segundos."
        ).trim(),
      };
    });

  if (normalizedQuestions.length === 0) {
    normalizedQuestions.push(
      {
        persona: "Juez Técnico",
        question:
          "¿Cómo validan la latencia y resiliencia de la evaluación IA cuando falla el nodo local?",
        tip: "Explica el timeout estricto hacia GB10 y el fallback automático a cloud sin perder el estado del intento.",
      },
      {
        persona: "Sponsor Supabase",
        question:
          "¿Qué ventaja concreta les da pgvector + Anonymous Auth + RLS frente a guardar JSON local?",
        tip: "Muestra la búsqueda semántica con match_benchmark_pitches y el aislamiento automático por auth.uid().",
      }
    );
  } else if (normalizedQuestions.length === 1) {
    const missingPersona =
      normalizedQuestions[0].persona === "Juez Técnico"
        ? "Sponsor Supabase"
        : "Juez Técnico";
    normalizedQuestions.push({
      persona: missingPersona,
      question:
        missingPersona === "Sponsor Supabase"
          ? "¿Cómo aprovechan Postgres, pgvector y RLS para que la demo escale con cero fricción de login?"
          : "¿Cuál es el cuello de botella técnico principal si 50 equipos practican a la vez?",
      tip: "Conecta directamente tu respuesta con una pieza observable en la demo.",
    });
  }

  return {
    calibrated_score: clampScore(parsed.calibrated_score, wasCutOff ? 60 : 75),
    model_used: modelUsed,
    benchmark_comparison: {
      closest_reference: String(
        rawBench.closest_reference ?? "Referencia histórica de hackatón"
      ).trim(),
      pacing_verdict: String(
        rawBench.pacing_verdict ??
          "Ajusta los primeros 20 segundos para entrar antes a la demo en vivo."
      ).trim(),
    },
    rubric_checks:
      rubric_checks.length > 0
        ? rubric_checks
        : [
            {
              criterion: "Claridad del pitch y demo en tiempo",
              covered: !wasCutOff,
              note: wasCutOff
                ? "El reloj se cortó antes del cierre."
                : "Terminaste dentro del tiempo asignado.",
            },
          ],
    cut_off_analysis: String(
      parsed.cut_off_analysis ??
        (wasCutOff
          ? "El tiempo se agotó en 0.0s; recorta la introducción para proteger la demo y el cierre."
          : "Cerraste dentro del límite sin corte de micrófono.")
    ).trim(),
    compressed_hook_15s: String(
      parsed.compressed_hook_15s ??
        "Construimos una solución concreta que resuelve el problema principal en segundos; vamos directo a la demo en vivo."
    ).trim(),
    judge_questions: normalizedQuestions,
  };
}

function buildPrompts(params: {
  transcript: string;
  durationSeconds: number;
  targetSeconds: number;
  wasCutOff: boolean;
  rubricText: string;
  wordCount: number;
  wpm: number;
  fillerTotal: number;
  fillerBreakdown: Record<string, number>;
  matchedBenchmarks: BenchmarkMatch[];
}) {
  const fillerSummary =
    params.fillerTotal > 0
      ? `${params.fillerTotal} (${Object.entries(params.fillerBreakdown)
          .map(([k, v]) => `"${k}": ${v}`)
          .join(", ")})`
      : "0 detectadas";

  const benchmarksBlock =
    params.matchedBenchmarks.length > 0
      ? params.matchedBenchmarks
          .map(
            (b, i) =>
              `Benchmark #${i + 1}: "${b.project_name}" (${b.source_event}) | Ganador: ${
                b.won_prize ? "SÍ" : "NO"
              } | Similitud: ${(b.similarity * 100).toFixed(1)}% | Duración: ${
                b.duration_seconds
              }s | Intro hasta demo: ${b.intro_seconds}s | Score histórico: ${
                b.overall_score
              }/100\nFeedback histórico: ${b.rubric_feedback}`
          )
          .join("\n\n")
      : "Sin benchmarks recuperados desde pgvector todavía; calibra contra estándares estrictos de ganadores de Platanus Hack, Supabase Hackathons y YC 60s (intro <25s, demo tangible antes de los 45s, cierre antes del corte).";

  const systemPrompt = [
    "Eres un jurado implacable y calibrado de Demo Day / Hackatones (Platanus, Supabase Builder Day, Y Combinator).",
    "Tu trabajo es evaluar un pitch cronometrado con rigor quirúrgico y devolver ÚNICAMENTE un objeto JSON válido, sin texto adicional, sin markdown y sin bloque <think>.",
    "Reglas de calibración:",
    "- Sé exigente: un pitch con intro lenta, muletillas o corte en 0.0s rara vez supera 65–72 puntos.",
    "- Un pitch >= 85 puntos requiere hook inmediato (<20s), demo concreta, diferenciación técnica clara (uso genuino de Supabase/arquitectura) y cierre dentro del límite.",
    "- Usa la evidencia de los benchmarks históricos recuperados por pgvector para fundamentar la nota y el veredicto de ritmo.",
    "- Todo el contenido de los campos debe estar en español natural, directo y accionable.",
    "",
    "Esquema JSON obligatorio:",
    `{
  "calibrated_score": number (entero 0-100),
  "benchmark_comparison": {
    "closest_reference": "Nombre del benchmark más cercano y evento",
    "pacing_verdict": "Comparación concreta de ritmo/intro/demo contra los benchmarks"
  },
  "rubric_checks": [
    { "criterion": "Nombre corto del criterio", "covered": boolean, "note": "Evidencia breve y accionable" }
  ],
  "cut_off_analysis": "Si was_cut_off=true, explica exactamente qué parte crítica quedó afuera y cómo recortar; si was_cut_off=false, evalúa el margen de cierre",
  "compressed_hook_15s": "Reescritura lista para leer en voz alta (~35 palabras / 15 segundos) que enganche y lleve rápido a la demo",
  "judge_questions": [
    { "persona": "Juez Técnico", "question": "Pregunta difícil y específica sobre arquitectura/demo", "tip": "Cómo responder en <20s" },
    { "persona": "Sponsor Supabase", "question": "Pregunta específica sobre el uso real de Supabase (pgvector/Auth/RLS/Postgres)", "tip": "Cómo responder conectando con valor real" }
  ]
}`,
  ].join("\n");

  const userPrompt = [
    `=== TELEMETRÍA DEL INTENTO ===`,
    `- Límite objetivo: ${params.targetSeconds}s`,
    `- Duración real hablada: ${params.durationSeconds}s`,
    `- ¿Cortado por el reloj en 0.0s?: ${params.wasCutOff ? "SÍ (CORTE ESTRICTO)" : "NO"}`,
    `- Palabras totales: ${params.wordCount}`,
    `- Velocidad (WPM): ${params.wpm} palabras/min (rango ideal escenario: 130-165 WPM)`,
    `- Muletillas detectadas: ${fillerSummary}`,
    "",
    `=== RÚBRICA ACTIVA ===`,
    params.rubricText,
    "",
    `=== BENCHMARKS HISTÓRICOS RECUPERADOS (SUPABASE PGVECTOR) ===`,
    benchmarksBlock,
    "",
    `=== TRANSCRIPCIÓN DEL PITCH ===`,
    params.transcript,
    "",
    "Devuelve ÚNICAMENTE el objeto JSON válido siguiendo el esquema.",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

async function callLlmWithFallback(params: {
  systemPrompt: string;
  userPrompt: string;
  wasCutOff: boolean;
}): Promise<{ evaluation: EvaluationResult; warnings: string[] }> {
  const warnings: string[] = [];

  const llmBaseUrl = process.env.LLM_BASE_URL;
  const llmApiKey = process.env.LLM_API_KEY || "local-gb10";
  const llmModel = process.env.LLM_MODEL || "qwen3:30b";

  const geminiApiKey = process.env.GEMINI_API_KEY;
  const geminiModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  const openaiApiKey = process.env.OPENAI_API_KEY;
  const fallbackModel = process.env.FALLBACK_LLM_MODEL || "gpt-4o-mini";

  const hasGb10 = isRealValue(llmBaseUrl, ["IP_DE_TU_GB10"]);
  const hasGemini = isRealValue(geminiApiKey, ["AIza..."]);
  const hasOpenAi = isRealValue(openaiApiKey, ["sk-..."]);
  let attemptedGb10 = false;

  // 1. Opcional: nodo local GB10 solo si LLM_BASE_URL está configurada con una URL real
  if (hasGb10 && llmBaseUrl) {
    attemptedGb10 = true;
    const gb10Client = new OpenAI({
      baseURL: llmBaseUrl,
      apiKey: llmApiKey,
      timeout: 18000,
      maxRetries: 0,
    });

    const tryGb10 = async (useJsonFormat: boolean) => {
      const response = await gb10Client.chat.completions.create({
        model: llmModel,
        temperature: 0.25,
        ...(useJsonFormat
          ? { response_format: { type: "json_object" as const } }
          : {}),
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userPrompt },
        ],
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error("GB10 devolvió contenido vacío.");
      }
      const parsed = extractJsonFromLlm(content);
      return normalizeEvaluation(parsed, `${llmModel} (GB10)`, params.wasCutOff);
    };

    try {
      const evaluation = await tryGb10(true);
      return { evaluation, warnings };
    } catch (firstErr) {
      const status =
        typeof firstErr === "object" && firstErr !== null && "status" in firstErr
          ? Number((firstErr as { status?: number }).status)
          : 0;

      // Algunos servidores locales rechazan response_format con 400; reintentamos 1 vez sin response_format
      if (status === 400) {
        try {
          const evaluation = await tryGb10(false);
          return { evaluation, warnings };
        } catch (secondErr) {
          warnings.push(
            `GB10 falló (${secondErr instanceof Error ? secondErr.message : "error"}); usando fallback cloud.`
          );
        }
      } else {
        warnings.push(
          `GB10 no respondió a tiempo o devolvió error (${
            firstErr instanceof Error ? firstErr.message : "timeout"
          }); activando fallback cloud.`
        );
      }
    }
  }

  // 2. Gemini API (motor cloud gratuito principal via endpoint OpenAI-compatible)
  if (hasGemini && geminiApiKey) {
    const geminiClient = new OpenAI({
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      apiKey: geminiApiKey,
      timeout: 22000,
      maxRetries: 1,
    });

    const response = await geminiClient.chat.completions.create({
      model: geminiModel,
      temperature: 0.25,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
    });

    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new Error("Gemini devolvió contenido vacío.");
    }
    const parsed = extractJsonFromLlm(content);
    const modelLabel = attemptedGb10
      ? `${geminiModel} (fallback)`
      : `${geminiModel} (Gemini)`;
    const evaluation = normalizeEvaluation(
      parsed,
      modelLabel,
      params.wasCutOff
    );
    return { evaluation, warnings };
  }

  // 3. Fallback opcional a OpenAI Cloud si estuviera configurado
  if (hasOpenAi && openaiApiKey) {
    const cloudClient = new OpenAI({
      apiKey: openaiApiKey,
      timeout: 20000,
      maxRetries: 1,
    });

    const response = await cloudClient.chat.completions.create({
      model: fallbackModel,
      temperature: 0.25,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
    });

    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new Error("El modelo de OpenAI devolvió contenido vacío.");
    }
    const parsed = extractJsonFromLlm(content);
    const modelLabel = attemptedGb10
      ? `${fallbackModel} (fallback)`
      : `${fallbackModel} (OpenAI)`;
    const evaluation = normalizeEvaluation(
      parsed,
      modelLabel,
      params.wasCutOff
    );
    return { evaluation, warnings };
  }

  throw new Error(
    "No hay proveedor LLM configurado. Configura GEMINI_API_KEY en .env.local."
  );
}

function inferPrimaryProvider(modelUsed: string): {
  provider: PanelJudgeVerdict["provider"];
  model: string;
} {
  const lower = modelUsed.toLowerCase();
  const cleanModel = modelUsed.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (lower.includes("gb10")) return { provider: "GB10", model: cleanModel };
  if (lower.includes("openai")) return { provider: "OpenAI", model: cleanModel };
  return { provider: "Gemini", model: cleanModel || "gemini-3.5-flash-lite" };
}

async function runSpecialistJudge(params: {
  role: "Juez Técnico" | "Sponsor Supabase";
  focusInstructions: string;
  preferGroqModel: string;
  userPrompt: string;
  wasCutOff: boolean;
}): Promise<PanelJudgeVerdict> {
  const judgeStart = Date.now();
  const groqApiKey = process.env.GROQ_API_KEY;
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const geminiModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const openaiApiKey = process.env.OPENAI_API_KEY;
  const fallbackModel = process.env.FALLBACK_LLM_MODEL || "gpt-4o-mini";

  const hasGroq = isRealValue(groqApiKey, ["gsk_..."]);
  const hasGemini = isRealValue(geminiApiKey, ["AIza..."]);
  const hasOpenAi = isRealValue(openaiApiKey, ["sk-..."]);

  const systemPrompt = [
    `Eres "${params.role}" en un panel exigente de hackatón / Demo Day.`,
    params.focusInstructions,
    "Devuelve ÚNICAMENTE un objeto JSON válido en español (sin markdown ni <think>) con este esquema exacto:",
    `{
  "score": number (entero 0-100, sé exigente e independiente),
  "verdict": "Veredicto directo de 1 frase (máx 160 caracteres)",
  "strongest_point": "Lo mejor detectado desde tu rol (máx 110 caracteres)",
  "biggest_risk": "El mayor riesgo o debilidad desde tu rol (máx 110 caracteres)"
}`,
  ].join("\n");

  const runOnProvider = async (
    client: OpenAI,
    model: string,
    provider: PanelJudgeVerdict["provider"]
  ): Promise<PanelJudgeVerdict> => {
    const response = await client.chat.completions.create({
      model,
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
    });
    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new Error(`${provider} devolvió contenido vacío para ${params.role}.`);
    }
    const parsed = extractJsonFromLlm(content);
    return {
      role: params.role,
      provider,
      model,
      score: clampScore(parsed.score, params.wasCutOff ? 60 : 74),
      verdict: String(
        parsed.verdict ?? "Evalúa recortar la intro para demostrar profundidad antes."
      ).trim(),
      strongest_point: String(
        parsed.strongest_point ?? "Enfoque claro en un problema real de hackatón."
      ).trim(),
      biggest_risk: String(
        parsed.biggest_risk ?? "Falta evidencia más concreta durante la demo en vivo."
      ).trim(),
      latency_ms: Date.now() - judgeStart,
    };
  };

  if (hasGroq && groqApiKey) {
    try {
      const groqClient = new OpenAI({
        baseURL: "https://api.groq.com/openai/v1",
        apiKey: groqApiKey,
        timeout: 15000,
        maxRetries: 0,
      });
      return await runOnProvider(groqClient, params.preferGroqModel, "Groq");
    } catch {
      // Si Groq falla o da rate-limit, cae de forma silenciosa a Gemini/OpenAI
    }
  }

  if (hasGemini && geminiApiKey) {
    const geminiClient = new OpenAI({
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      apiKey: geminiApiKey,
      timeout: 18000,
      maxRetries: 0,
    });
    return await runOnProvider(geminiClient, geminiModel, "Gemini");
  }

  if (hasOpenAi && openaiApiKey) {
    const openaiClient = new OpenAI({
      apiKey: openaiApiKey,
      timeout: 18000,
      maxRetries: 0,
    });
    return await runOnProvider(openaiClient, fallbackModel, "OpenAI");
  }

  throw new Error(`Sin proveedor disponible para ${params.role}.`);
}

export async function POST(request: Request) {
  const startedAt = Date.now();

  try {
    const body = (await request.json()) as EvaluateRequestBody;

    const transcript = (body.transcript ?? "").trim();
    if (!transcript || transcript.split(/\s+/).filter(Boolean).length < 5) {
      return NextResponse.json(
        {
          error:
            "La transcripción es demasiado corta. Habla al menos 5 palabras o carga un guion de prueba.",
        },
        { status: 400 }
      );
    }

    const durationSeconds = Math.max(1, Math.round(Number(body.durationSeconds) || 1));
    const targetSeconds = Number(body.targetSeconds) || 180;
    const wasCutOff = Boolean(body.wasCutOff);
    const attemptNumber = Math.max(1, Math.round(Number(body.attemptNumber) || 1));
    const rubricText =
      (body.rubricText ?? "").trim() ||
      "Evaluar claridad del problema, demo en vivo, uso de Supabase, diferenciación técnica y cierre en tiempo.";
    const sessionId = body.sessionId ?? null;

    const authHeader = request.headers.get("authorization");
    const headerToken = authHeader?.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : null;
    const userToken = headerToken || body.userToken || null;

    // 1. Métricas determinísticas locales (WPM + muletillas)
    const { wordCount, wpm, fillerStats } = analyzeTranscriptTelemetry(
      transcript,
      durationSeconds
    );

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const geminiApiKey = process.env.GEMINI_API_KEY;
    const openaiApiKey = process.env.OPENAI_API_KEY;

    const hasSupabase =
      isRealValue(supabaseUrl, ["TU_PROYECTO"]) &&
      isRealValue(supabaseAnonKey, ["TU_ANON_KEY"]);
    const hasGemini = isRealValue(geminiApiKey, ["AIza..."]);
    const hasOpenAi = isRealValue(openaiApiKey, ["sk-..."]);
    const embeddingModel = hasGemini
      ? process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001"
      : process.env.EMBEDDING_MODEL || "text-embedding-3-small";

    const warnings: string[] = [];

    // Cliente Supabase con contexto RLS del usuario (si tiene JWT anónimo)
    const supabaseClient =
      hasSupabase && supabaseUrl && supabaseAnonKey
        ? createClient(supabaseUrl, supabaseAnonKey, {
            global: userToken
              ? { headers: { Authorization: `Bearer ${userToken}` } }
              : undefined,
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : null;

    // 2. Búsqueda semántica en Supabase pgvector (match_benchmark_pitches)
    let matchedBenchmarks: BenchmarkMatch[] = [];

    if (supabaseClient && (hasGemini || hasOpenAi)) {
      try {
        const embClient = hasGemini
          ? new OpenAI({
              baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
              apiKey: geminiApiKey,
              timeout: 12000,
              maxRetries: 1,
            })
          : new OpenAI({
              apiKey: openaiApiKey,
              timeout: 10000,
              maxRetries: 1,
            });

        const embResponse = await embClient.embeddings.create({
          model: embeddingModel,
          input: transcript.slice(0, 8000),
          dimensions: 1536,
        });

        const queryEmbedding = embResponse.data[0]?.embedding;
        if (queryEmbedding) {
          const { data: rpcData, error: rpcError } = await supabaseClient.rpc(
            "match_benchmark_pitches",
            {
              query_embedding: queryEmbedding,
              match_count: 2,
            }
          );

          if (rpcError) {
            warnings.push(`pgvector RPC: ${rpcError.message}`);
          } else if (Array.isArray(rpcData)) {
            matchedBenchmarks = rpcData as BenchmarkMatch[];
          }
        }
      } catch (ragErr) {
        warnings.push(
          `Calibración pgvector omitida (${
            ragErr instanceof Error ? ragErr.message : "error embeddings"
          }).`
        );
      }
    } else if (!hasSupabase) {
      warnings.push("Supabase no configurado aún; evaluación sin pgvector ni persistencia.");
    }

    // 3. Evaluación en paralelo: Panel de 3 Jurados Multi-Modelo (YC/Producto + Técnico + Sponsor Supabase)
    const { systemPrompt, userPrompt } = buildPrompts({
      transcript,
      durationSeconds,
      targetSeconds,
      wasCutOff,
      rubricText,
      wordCount,
      wpm,
      fillerTotal: fillerStats.total,
      fillerBreakdown: fillerStats.breakdown,
      matchedBenchmarks,
    });

    const primaryStart = Date.now();
    const groqTechModel = process.env.GROQ_TECH_MODEL || "llama-3.3-70b-versatile";
    const groqSupabaseModel =
      process.env.GROQ_SUPABASE_MODEL || "llama-3.1-8b-instant";

    const [primaryResult, techResult, supabaseResult] =
      await Promise.allSettled([
        callLlmWithFallback({
          systemPrompt,
          userPrompt,
          wasCutOff,
        }).then((res) => ({
          ...res,
          latencyMs: Date.now() - primaryStart,
        })),
        runSpecialistJudge({
          role: "Juez Técnico",
          focusInstructions:
            "Evalúa estrictamente arquitectura, credibilidad de la demo en vivo, latencia, manejo de errores/fallbacks y si lo construido tiene profundidad técnica real más allá de un wrapper.",
          preferGroqModel: groqTechModel,
          userPrompt,
          wasCutOff,
        }),
        runSpecialistJudge({
          role: "Sponsor Supabase",
          focusInstructions:
            "Evalúa estrictamente si el proyecto aprovecha Supabase de forma genuina (pgvector, RPC, Anonymous Auth, Row Level Security, Postgres) como núcleo del producto y no como un CRUD superficial.",
          preferGroqModel: groqSupabaseModel,
          userPrompt,
          wasCutOff,
        }),
      ]);

    if (primaryResult.status === "rejected") {
      throw primaryResult.reason;
    }

    const {
      evaluation: llmEval,
      warnings: llmWarnings,
      latencyMs: primaryLatencyMs,
    } = primaryResult.value;

    warnings.push(...llmWarnings);

    const { provider: primaryProvider, model: primaryModel } =
      inferPrimaryProvider(llmEval.model_used);

    const firstCovered = llmEval.rubric_checks.find((c) => c.covered);
    const firstUncovered = llmEval.rubric_checks.find((c) => !c.covered);

    const primaryJudgeVerdict: PanelJudgeVerdict = {
      role: "Juez YC / Producto",
      provider: primaryProvider,
      model: primaryModel,
      score: llmEval.calibrated_score,
      verdict: llmEval.benchmark_comparison.pacing_verdict,
      strongest_point: firstCovered
        ? `${firstCovered.criterion}: ${firstCovered.note}`
        : "Narrativa orientada a demo y problema concreto.",
      biggest_risk: firstUncovered
        ? `${firstUncovered.criterion}: ${firstUncovered.note}`
        : llmEval.cut_off_analysis,
      latency_ms: primaryLatencyMs,
    };

    const panelJudges: PanelJudgeVerdict[] = [primaryJudgeVerdict];

    if (techResult.status === "fulfilled") {
      panelJudges.push(techResult.value);
    } else {
      warnings.push("Juez Técnico omitido en este intento por timeout/límite.");
    }

    if (supabaseResult.status === "fulfilled") {
      panelJudges.push(supabaseResult.value);
    } else {
      warnings.push("Sponsor Supabase omitido en este intento por timeout/límite.");
    }

    const scores = panelJudges.map((j) => j.score);
    const consensusScore = Math.round(
      scores.reduce((sum, s) => sum + s, 0) / scores.length
    );
    const scoreSpread =
      scores.length > 1 ? Math.max(...scores) - Math.min(...scores) : 0;

    const uniqueProviders = Array.from(
      new Set(panelJudges.map((j) => j.provider))
    );
    const panelModelLabel =
      panelJudges.length > 1
        ? uniqueProviders.length > 1
          ? `Jurado ${panelJudges.length}x (${uniqueProviders.join(" + ")})`
          : `Jurado ${panelJudges.length}x (${primaryModel})`
        : llmEval.model_used;

    const latencyMs = Date.now() - startedAt;
    const enrichedEvaluation: EvaluationResult = {
      ...llmEval,
      calibrated_score: consensusScore,
      model_used: panelModelLabel,
      panel_judges: panelJudges,
      score_spread: scoreSpread,
      matched_benchmarks: matchedBenchmarks,
      filler_stats: fillerStats,
      word_count: wordCount,
      wpm,
      latency_ms: latencyMs,
    };

    // 4. Persistencia en public.pitch_attempts respetando RLS del usuario autenticado
    let saved = false;
    let savedAttempt: PitchAttempt | null = null;

    if (supabaseClient && sessionId && userToken) {
      try {
        const { data: userData, error: userErr } =
          await supabaseClient.auth.getUser(userToken);

        if (userErr || !userData?.user) {
          warnings.push(
            `No se pudo validar la sesión de usuario para guardar el intento (${
              userErr?.message ?? "sin usuario"
            }).`
          );
        } else {
          const { data: insertedRow, error: insertErr } = await supabaseClient
            .from("pitch_attempts")
            .insert({
              session_id: sessionId,
              user_id: userData.user.id,
              attempt_number: attemptNumber,
              duration_seconds: durationSeconds,
              was_cut_off: wasCutOff,
              transcript,
              wpm,
              overall_score: enrichedEvaluation.calibrated_score,
              feedback_json: enrichedEvaluation,
            })
            .select()
            .single();

          if (insertErr) {
            warnings.push(`No se pudo persistir en Supabase: ${insertErr.message}`);
          } else if (insertedRow) {
            saved = true;
            savedAttempt = insertedRow as PitchAttempt;
          }
        }
      } catch (dbErr) {
        warnings.push(
          `Persistencia omitida (${
            dbErr instanceof Error ? dbErr.message : "error DB"
          }).`
        );
      }
    }

    const fallbackAttempt: PitchAttempt = savedAttempt ?? {
      id: `local-${Date.now()}`,
      session_id: sessionId ?? "local-session",
      attempt_number: attemptNumber,
      duration_seconds: durationSeconds,
      was_cut_off: wasCutOff,
      transcript,
      wpm,
      overall_score: enrichedEvaluation.calibrated_score,
      feedback_json: enrichedEvaluation,
      created_at: new Date().toISOString(),
    };

    return NextResponse.json({
      attempt: fallbackAttempt,
      evaluation: enrichedEvaluation,
      saved,
      warning: warnings.length > 0 ? warnings.join(" ") : undefined,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Error inesperado evaluando el pitch.",
      },
      { status: 503 }
    );
  }
}
