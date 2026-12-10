import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "180s — Cámara de Presión para Pitches",
  description:
    "Entrenamiento contrarreloj con corte real, calibración Supabase pgvector y jurado IA multi-modelo.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark h-full antialiased">
      <body className="min-h-full bg-zinc-950 text-zinc-100 font-sans selection:bg-emerald-500/30 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
