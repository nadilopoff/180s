import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "180s — Entrena tu pitch",
  description:
    "Cronómetro estricto con corte en 0.0s, transcripción en vivo y calibración con Supabase pgvector y Gemini.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-full bg-[#FBFBFA] text-[#111111] font-sans selection:bg-[#111111] selection:text-white">
        {children}
      </body>
    </html>
  );
}
