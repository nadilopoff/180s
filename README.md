# 180s — Cámara de Presión para Pitches de Hackatón

**Entrena tu pitch bajo el reloj real antes de subir al escenario.**  
Construido en vivo para **Supabase Builder Day Santiago**.

- **App en vivo (Vercel):** [https://180s.vercel.app](https://180s.vercel.app)
- **Video preview:** [https://180s.vercel.app/demo.mp4](https://180s.vercel.app/demo.mp4) (`./public/demo.mp4`)

---

## Por qué existe 180s

En una hackatón pasas horas construyendo algo increíble y luego te cortan el micrófono a los 3 minutos antes de terminar la demo. Subir un audio a un chat genérico no replica la presión del escenario ni sabe cómo pitchean los equipos que ganan.

**180s** combina presión real + calibración con datos históricos en Supabase:

1. **Corte automático real en `000.0s`:** selector de `90s` / `120s` / `180s`, alertas sonoras (`30s`, `10s`, corte) y barra de 4 fases en vivo (**Hook → Demo → Arquitectura / Supabase → Cierre**).
2. **Transcripción confiable en cualquier navegador:** permiso proactivo de micrófono, medidor de volumen en vivo, **Web Speech API** (`ES` / `EN`) y respaldo automático con **Groq Whisper (`whisper-large-v3-turbo`)**, además de guiones de prueba en 1 clic.
3. **Calibración contra ganadores vía Supabase `pgvector`:** cada intento se vectoriza (`1536d`) y consulta la RPC `match_benchmark_pitches` sobre un índice **HNSW** con pitches reales de **Platanus Hack**, **Supabase Launch Week Hackathons** y **YC 60s**.
4. **Panel de Jurado Multi-Modelo en paralelo:** 3 jurados independientes (**Juez YC / Producto**, **Juez Técnico** y **Sponsor Supabase**) que entregan puntaje de consenso, nivel de acuerdo (`±pts`), checklist de rúbrica, análisis de corte, reescritura de hook en 15s y preguntas de Q&A.
5. **Progreso medible con Anonymous Auth + RLS:** cero fricción de registro — cada sesión queda aislada por `auth.uid()` en Postgres para comparar tu delta `Intento 1 → Intento N`.

---

## Stack Técnico

- **Frontend:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, Lucide Icons
- **Base de datos & Auth:** Supabase Postgres, `pgvector` (HNSW), RPC `match_benchmark_pitches`, Anonymous Auth + Row Level Security (RLS)
- **IA & Audio:** Gemini API (`gemini-3.5-flash-lite` + `gemini-embedding-001` a `1536d`) + Groq opcional (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`, `whisper-large-v3-turbo`)

---

## Correr en local

```bash
npm install
cp .env.example .env.local
# Rellena NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY y GEMINI_API_KEY
# (Opcional: agrega GROQ_API_KEY para activar Llama 3.3 70B + Llama 3.1 8B + Whisper)
```

1. En el Dashboard de Supabase habilita **Authentication → Providers → Anonymous Sign-Ins**.
2. Ejecuta `supabase/migrations/001_init.sql` en el **SQL Editor**.
3. Siembra los benchmarks históricos en `pgvector`:
   ```bash
   node scripts/seed-benchmarks.mjs
   ```
4. Inicia el servidor:
   ```bash
   npm run dev
   ```
