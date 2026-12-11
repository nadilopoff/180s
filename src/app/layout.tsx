import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "180s — Entrena tu pitch",
  description:
    "Cronómetro estricto con corte en 00:00.0, transcripción en vivo y calibración contra ganadores con Supabase pgvector y Gemini.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark h-full antialiased">
      <body className="min-h-full bg-black text-[#F5F5F7] font-sans selection:bg-emerald-500/30 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
