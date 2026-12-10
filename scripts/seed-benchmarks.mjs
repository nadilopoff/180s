import fs from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadEnvLocal();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const hasGemini =
  Boolean(GEMINI_API_KEY) && !GEMINI_API_KEY.includes("AIza...");
const hasOpenAi = Boolean(OPENAI_API_KEY) && OPENAI_API_KEY !== "sk-...";

if (
  !SUPABASE_URL ||
  SUPABASE_URL.includes("TU_PROYECTO") ||
  !SUPABASE_SERVICE_ROLE_KEY ||
  SUPABASE_SERVICE_ROLE_KEY.includes("TU_SERVICE_ROLE_KEY")
) {
  console.error(
    "❌ Configura NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY reales en .env.local antes de ejecutar el seed."
  );
  process.exit(1);
}

if (!hasGemini && !hasOpenAi) {
  console.error(
    "❌ Configura GEMINI_API_KEY (gratis en aistudio.google.com/apikey) en .env.local para generar los embeddings."
  );
  process.exit(1);
}

const EMBEDDING_MODEL = hasGemini
  ? process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001"
  : process.env.EMBEDDING_MODEL || "text-embedding-3-small";

const aiClient = hasGemini
  ? new OpenAI({
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      apiKey: GEMINI_API_KEY,
    })
  : new OpenAI({ apiKey: OPENAI_API_KEY });

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const BENCHMARKS = [
  {
    source_event: "Platanus Hack",
    project_name: "Fintual-Voice Copilot",
    won_prize: true,
    duration_seconds: 168,
    intro_seconds: 18,
    overall_score: 94,
    transcript:
      "Cada mes millones de latinoamericanos pierden hasta 12% de su liquidez en comisiones bancarias ocultas. En 18 segundos vamos directo a la demo: subo una cartola PDF real, el agente extrae cada cobro fantasma en vivo, genera el reclamo formal y muestra el ahorro anual proyectado en pantalla. Toda la extracción corre con OCR + embeddings vectoriales para detectar cláusulas abusivas y guarda el historial por usuario con políticas estrictas de seguridad. En 48 horas procesamos 320 cartolas reales con 41 dólares de ahorro promedio mensual por persona. Muchas gracias.",
    rubric_feedback:
      "Hook cuantificado en 12s, salto inmediato a demo real en el segundo 18, evidencia concreta con números reales y cierre 12 segundos antes del corte.",
  },
  {
    source_event: "Platanus Hack",
    project_name: "KipuOps Dispatch",
    won_prize: true,
    duration_seconds: 172,
    intro_seconds: 24,
    overall_score: 90,
    transcript:
      "Las clínicas dentales pierden el 22% de sus ingresos por horas canceladas a última hora. KipuOps llena esos huecos automáticamente por WhatsApp en menos de 90 segundos. Miren la demo en vivo: cancelo la cita de las 4 PM en el calendario, el agente consulta pacientes en lista de espera según cercanía y tratamiento, envía tres mensajes simultáneos y confirma el nuevo cupo sin intervención humana. Usamos Postgres con triggers en tiempo real y colas idempotentes para evitar doble reserva. Ya corrimos piloto con dos clínicas en Providencia recuperando 14 citas en 24 horas.",
    rubric_feedback:
      "Dolor de negocio nítido, demo observable de extremo a extremo, arquitectura clara sin jerga innecesaria y cierre con tracción verificable.",
  },
  {
    source_event: "Platanus Hack",
    project_name: "EduNotes AI (Promedio)",
    won_prize: false,
    duration_seconds: 180,
    intro_seconds: 68,
    overall_score: 59,
    transcript:
      "Hola buenas tardes a todos, gracias a los organizadores y jueces por este espacio increíble. Primero les quiero contar un poco quiénes somos, estudiamos ingeniería y siempre nos costaba estudiar para los certámenes. Bueno, la educación en Latinoamérica tiene muchos desafíos, los estudiantes pasan muchas horas leyendo apuntes desordenados y creemos que la inteligencia artificial puede transformar la forma de aprender. Eh, antes de pasar a la demo les explico nuestra visión a cinco años y el tamaño de mercado global de EdTech. Ahora sí, abro la aplicación donde uno sube un PDF y te hace un resumen y flashcards... ups, se nos acabó el tiempo pero también tiene modo quiz.",
    rubric_feedback:
      "Intro excesivamente larga (68s) con relleno motivacional y slide de mercado genérico; llegó a la demo cuando ya casi se cortaba el reloj y terminó cortado sin explicar diferenciación técnica.",
  },
  {
    source_event: "Supabase Launch Week Hackathon",
    project_name: "VectorGuard Incident",
    won_prize: true,
    duration_seconds: 162,
    intro_seconds: 21,
    overall_score: 95,
    transcript:
      "Cuando un deploy rompe producción a las 3 AM, un ingeniero pierde 40 minutos buscando en Slack si ese error ya pasó antes. VectorGuard diagnostica incidentes en 4 segundos buscando postmortems previos con Supabase pgvector. Veamos la demo: inyecto un stacktrace real de timeout en Postgres, el webhook genera el embedding, ejecuta match_incidents en Supabase pgvector y devuelve el PR exacto que lo arregló hace tres meses junto al comando de rollback. Todo vive en Supabase: Auth con RLS por organización, Realtime para alertar al equipo on-call y pgvector con índice HNSW. Reducimos el tiempo de diagnóstico de 40 minutos a 15 segundos.",
    rubric_feedback:
      "Excelente uso genuino de Supabase (pgvector HNSW + RLS + Realtime) integrado dentro de la demo en vivo; ritmo tenso y claro sin muletillas.",
  },
  {
    source_event: "Supabase Launch Week Hackathon",
    project_name: "PulseSQL Live",
    won_prize: true,
    duration_seconds: 154,
    intro_seconds: 19,
    overall_score: 92,
    transcript:
      "Los equipos de producto esperan días por una consulta SQL simple. PulseSQL convierte preguntas en lenguaje natural en dashboards seguros ejecutados directamente sobre Supabase con RLS respetado por usuario. En la demo pregunto 'retención semanal por cohorte': genera la consulta read-only, valida esquema con Postgres metadata, ejecuta usando el JWT del usuario para que nadie vea filas de otro tenant y renderiza el gráfico en vivo. Usamos Supabase Auth anónima para onboarding en cero segundos y Postgres Edge Functions para cachear resultados. Terminamos 26 segundos antes del corte listos para sus preguntas.",
    rubric_feedback:
      "Demo rápida antes del 20s, arquitectura de seguridad (RLS con JWT del usuario) explicada en una frase potente y excelente control del reloj.",
  },
  {
    source_event: "Supabase Launch Week Hackathon",
    project_name: "ChatDocs Wrapper (Promedio)",
    won_prize: false,
    duration_seconds: 179,
    intro_seconds: 56,
    overall_score: 63,
    transcript:
      "Hola equipo, hoy presentamos ChatDocs, una plataforma donde las empresas pueden chatear con sus documentos internos. O sea, sabemos que hoy toda empresa tiene muchos PDFs en Drive y cuesta encontrar respuestas rápidas. Elegimos Next.js, Tailwind y Supabase porque nos gusta mucho el stack moderno. Aquí en la pantalla pueden ver el login, luego subes un archivo y le haces una pregunta al chat. Por detrás guardamos los datos en la base de datos y llamamos a la API de OpenAI para responder. Nos faltó conectar algunas cosas de permisos pero la interfaz ya funciona bastante bien.",
    rubric_feedback:
      "Propuesta percibida como wrapper genérico sin diferenciación clara; dedica casi un minuto a explicar contexto obvio y omite detalles concretos de pgvector, RLS o métricas de impacto.",
  },
  {
    source_event: "YC 60s Pitch",
    project_name: "TriageMed 60s",
    won_prize: true,
    duration_seconds: 60,
    intro_seconds: 9,
    overall_score: 96,
    transcript:
      "Somos TriageMed: automatizamos las autorizaciones previas de seguros médicos que hoy toman 14 días manuales y las bajamos a 90 segundos. Cada semana las clínicas en Estados Unidos rechazan miles de procedimientos por formularios incompletos. Nuestro agente lee la ficha clínica, verifica la póliza exacta de la aseguradora y envía el expediente completo sin errores. En seis semanas cerramos 18 clínicas pagando 1.500 dólares al mes, creciendo 35% semanal. Fuimos ingenieros de infraestructura médica en Epic y sabemos exactamente dónde falla el flujo. Gracias.",
    rubric_feedback:
      "Apertura letal en 9 segundos sin buzzwords: qué hace, dolor cuantificado, tracción real y ventaja del equipo comprimidos en exactamente 60 segundos.",
  },
  {
    source_event: "YC 60s Pitch",
    project_name: "DockPulse Robotics",
    won_prize: true,
    duration_seconds: 78,
    intro_seconds: 12,
    overall_score: 93,
    transcript:
      "DockPulse detecta cuellos de botella en bodegas logísticas usando las cámaras CCTV que ya existen, sin instalar hardware nuevo. Un centro de distribución pierde 80 mil dólares al mes por andenes ociosos. En vivo procesamos el stream en edge local con latencia menor a 200 milisegundos y alertamos al jefe de turno qué camión priorizar. Hoy monitoreamos 42 andenes activos con 19% más rotación diaria y 30 mil dólares de MRR comprometido. Empezamos por retail en Latam y escalamos a puertos en Q3.",
    rubric_feedback:
      "Cero relleno, propuesta de valor inmediata en la primera frase, ventaja técnica clara (edge local sin hardware extra) y números concretos de impacto.",
  },
];

async function run() {
  const shouldReset = process.argv.includes("--reset");

  if (shouldReset) {
    console.log("🧹 Eliminando benchmarks existentes (--reset)...");
    const { error: delError } = await supabase
      .from("benchmark_pitches")
      .delete()
      .neq("id", "00000000-0000-0000-0000-000000000000");
    if (delError) {
      throw new Error(`Error limpiando tabla: ${delError.message}`);
    }
  }

  const { data: existingRows, error: fetchError } = await supabase
    .from("benchmark_pitches")
    .select("project_name");

  if (fetchError) {
    throw new Error(
      `No se pudo leer public.benchmark_pitches: ${fetchError.message}. ¿Ejecutaste supabase/migrations/001_init.sql primero?`
    );
  }

  const existingNames = new Set((existingRows || []).map((r) => r.project_name));
  let inserted = 0;
  let skipped = 0;

  console.log(
    `🔌 Generando embeddings (1536d) con ${
      hasGemini ? "Gemini API" : "OpenAI"
    } (${EMBEDDING_MODEL})...`
  );

  for (const item of BENCHMARKS) {
    if (existingNames.has(item.project_name)) {
      console.log(`⏭️  Ya existe: ${item.project_name} (${item.source_event})`);
      skipped += 1;
      continue;
    }

    const embeddingInput = [
      `Evento: ${item.source_event}`,
      `Proyecto: ${item.project_name}`,
      `Ganador: ${item.won_prize ? "Sí" : "No"}`,
      `Duración: ${item.duration_seconds}s | Intro: ${item.intro_seconds}s | Score: ${item.overall_score}`,
      `Transcripción: ${item.transcript}`,
      `Feedback: ${item.rubric_feedback}`,
    ].join("\n");

    const embResponse = await aiClient.embeddings.create({
      model: EMBEDDING_MODEL,
      input: embeddingInput,
      dimensions: 1536,
    });

    const embedding = embResponse.data[0]?.embedding;
    if (!embedding || embedding.length !== 1536) {
      throw new Error(
        `Embedding inválido para ${item.project_name} (len=${embedding?.length ?? 0})`
      );
    }

    const { error: insertError } = await supabase
      .from("benchmark_pitches")
      .insert({
        ...item,
        embedding,
      });

    if (insertError) {
      throw new Error(
        `Error insertando ${item.project_name}: ${insertError.message}`
      );
    }

    console.log(
      `✅ Sembrado: ${item.project_name} [${item.source_event}] (${item.overall_score}/100)`
    );
    inserted += 1;
  }

  console.log(
    `\n🎯 Seed completado: ${inserted} insertados, ${skipped} omitidos (total esperado: ${BENCHMARKS.length}).`
  );
}

run().catch((err) => {
  console.error("❌ Error en seed-benchmarks:", err.message || err);
  process.exit(1);
});
