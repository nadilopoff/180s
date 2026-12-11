# 180s

Entrenador contrarreloj para pitches de hackatón y demo day.  
Construido para **Supabase Builder Day Santiago**.

- **App en vivo:** [https://180s.vercel.app](https://180s.vercel.app)
- **Video preview:** [https://180s.vercel.app/demo.mp4](https://180s.vercel.app/demo.mp4) (`./public/demo.mp4`)

## Qué hace

- **Cronómetro estricto con corte en `0.0s`:** `90s`, `120s` o `180s` con bloques de ritmo en vivo (*Hook · Demo · Supabase · Cierre*).
- **Transcripción en vivo + audio Gemini:** dictado en tiempo real con visualización de onda (`Waveform`) y respaldo de transcripción multimodal directa con **Gemini 3.5 Flash**.
- **Calibración con Supabase `pgvector`:** compara cada intento contra pitches históricos de Platanus Hack, Supabase Hackathons y YC 60s mediante índice HNSW y la RPC `match_benchmark_pitches`.
- **Evaluación en paralelo con Gemini 3.5 Flash:** 3 perspectivas independientes (*Producto*, *Técnico* y *Sponsor Supabase*), puntaje de consenso, checklist de rúbrica, hook sugerido de 15s y preguntas de jurado.
- **Historial por sesión con Anonymous Auth + RLS:** sin registro; cada intento queda aislado por `auth.uid()` en Postgres para medir el delta `Intento 1 → Intento N`.

## Stack

- Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4
- Supabase Postgres, `pgvector` (HNSW), Anonymous Auth, Row Level Security
- Gemini API (`gemini-3.5-flash-lite` para evaluación y audio, `gemini-embedding-001` a `1536d`)
- Componentes UI adaptados de [21st.dev](https://21st.dev): `Waveform` y `SegmentedControl`

## Desarrollo local

```bash
npm install
cp .env.example .env.local
# Completa las variables de Supabase y GEMINI_API_KEY
```

1. Habilita **Anonymous Sign-Ins** en Supabase (`Authentication → Providers`).
2. Ejecuta `supabase/migrations/001_init.sql` en el **SQL Editor**.
3. Ejecuta `node scripts/seed-benchmarks.mjs`.
4. Inicia con `npm run dev`.
