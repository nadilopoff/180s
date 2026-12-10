-- 180sec — Schema inicial, pgvector (HNSW), RLS y RPC de calibración
-- Ejecutar completo en el SQL Editor de Supabase.
-- Recordatorio: habilitar Anonymous Sign-Ins en Authentication -> Providers -> Anonymous Sign-Ins.

-- 1. Habilitar pgvector
create extension if not exists vector;

-- 2. Benchmarks históricos (Platanus, Supabase Hackathons, YC)
create table if not exists public.benchmark_pitches (
  id uuid primary key default gen_random_uuid(),
  source_event text not null,              -- ej: 'Platanus Hack', 'Supabase Launch Week', 'YC 60s'
  project_name text not null,
  won_prize boolean not null default false,
  duration_seconds int not null,
  intro_seconds int not null,              -- cuánto tardó en llegar al punto/demo
  overall_score int not null,
  transcript text not null,
  rubric_feedback text not null,
  embedding vector(1536)
);

-- Índice HNSW para búsqueda precisa por similitud coseno (funciona incluso con tablas pequeñas o vacías)
create index if not exists benchmark_pitches_embedding_idx
  on public.benchmark_pitches
  using hnsw (embedding vector_cosine_ops);

-- 3. Sesiones de entrenamiento del usuario
create table if not exists public.pitch_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  title text not null,
  hackathon_preset text not null default 'supabase-90m',
  rubric_text text not null,
  target_seconds int not null default 180 check (target_seconds in (90, 120, 180)),
  created_at timestamptz not null default now()
);

-- 4. Intentos cronometrados dentro de cada sesión
create table if not exists public.pitch_attempts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.pitch_sessions(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  attempt_number int not null,
  duration_seconds int not null,
  was_cut_off boolean not null default false,
  transcript text not null,
  wpm int not null default 0,
  overall_score int check (overall_score between 0 and 100),
  feedback_json jsonb not null,
  created_at timestamptz not null default now()
);

-- Índices de consulta para historial por sesión
create index if not exists pitch_sessions_user_id_idx on public.pitch_sessions (user_id, created_at desc);
create index if not exists pitch_attempts_session_id_idx on public.pitch_attempts (session_id, attempt_number asc);

-- 5. RLS (Row Level Security) compatible con Anonymous Auth
alter table public.benchmark_pitches enable row level security;
alter table public.pitch_sessions enable row level security;
alter table public.pitch_attempts enable row level security;

drop policy if exists "Public read benchmarks" on public.benchmark_pitches;
create policy "Public read benchmarks"
  on public.benchmark_pitches for select
  using (true);

drop policy if exists "Users manage own sessions" on public.pitch_sessions;
create policy "Users manage own sessions"
  on public.pitch_sessions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage own attempts" on public.pitch_attempts;
create policy "Users manage own attempts"
  on public.pitch_attempts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 6. RPC para buscar los benchmarks más parecidos vía pgvector
create or replace function public.match_benchmark_pitches(
  query_embedding vector(1536),
  match_count int default 2
)
returns table (
  id uuid,
  source_event text,
  project_name text,
  won_prize boolean,
  duration_seconds int,
  intro_seconds int,
  overall_score int,
  transcript text,
  rubric_feedback text,
  similarity float
)
language sql stable
as $$
  select
    b.id,
    b.source_event,
    b.project_name,
    b.won_prize,
    b.duration_seconds,
    b.intro_seconds,
    b.overall_score,
    b.transcript,
    b.rubric_feedback,
    1 - (b.embedding <=> query_embedding) as similarity
  from public.benchmark_pitches b
  where b.embedding is not null
  order by b.embedding <=> query_embedding
  limit match_count;
$$;

-- 7. Permisos explícitos para roles de API (anon, authenticated, service_role)
grant usage on schema public to anon, authenticated, service_role;
grant select on public.benchmark_pitches to anon, authenticated;
grant all on public.benchmark_pitches to service_role;
grant all on public.pitch_sessions to authenticated, service_role;
grant all on public.pitch_attempts to authenticated, service_role;
grant execute on function public.match_benchmark_pitches(vector, int) to anon, authenticated, service_role;
