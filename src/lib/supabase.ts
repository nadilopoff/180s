import { createClient, type Session, type User } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function isSupabaseConfigured(): boolean {
  return (
    Boolean(supabaseUrl) &&
    Boolean(supabaseAnonKey) &&
    !supabaseUrl.includes("TU_PROYECTO") &&
    !supabaseAnonKey.includes("TU_ANON_KEY") &&
    supabaseUrl.startsWith("http")
  );
}

export const supabase = createClient(
  isSupabaseConfigured() ? supabaseUrl : "https://placeholder.supabase.co",
  isSupabaseConfigured() ? supabaseAnonKey : "placeholder-anon-key"
);

export async function ensureAnonymousSession(): Promise<{
  session: Session | null;
  user: User | null;
  error: string | null;
}> {
  if (!isSupabaseConfigured()) {
    return {
      session: null,
      user: null,
      error: "Supabase no configurado aún en .env.local",
    };
  }

  try {
    const { data: currentData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) {
      return { session: null, user: null, error: sessionError.message };
    }

    if (currentData.session) {
      return {
        session: currentData.session,
        user: currentData.session.user,
        error: null,
      };
    }

    const { data: anonData, error: anonError } =
      await supabase.auth.signInAnonymously();

    if (anonError) {
      return {
        session: null,
        user: null,
        error: `${anonError.message} (verifica habilitar Anonymous Sign-Ins en Supabase Auth → Providers)`,
      };
    }

    return {
      session: anonData.session,
      user: anonData.user,
      error: null,
    };
  } catch (err) {
    return {
      session: null,
      user: null,
      error: err instanceof Error ? err.message : "Error de sesión en Supabase",
    };
  }
}
