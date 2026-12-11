import { NextResponse } from "next/server";

function isRealGeminiKey(value: string | undefined): value is string {
  if (!value || !value.trim()) return false;
  return !value.includes("AIza...");
}

export async function POST(request: Request) {
  try {
    const geminiApiKey = process.env.GEMINI_API_KEY;
    if (!isRealGeminiKey(geminiApiKey)) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY no configurada para transcripción de audio." },
        { status: 501 }
      );
    }

    const formData = await request.formData();
    const audioEntry = formData.get("audio");
    const langRaw = String(formData.get("lang") ?? "es-ES");

    if (!(audioEntry instanceof File) || audioEntry.size < 400) {
      return NextResponse.json({ text: "", model: "gemini-audio" });
    }

    const arrayBuffer = await audioEntry.arrayBuffer();
    const base64Audio = Buffer.from(arrayBuffer).toString("base64");
    const rawMime = (audioEntry.type || "audio/webm").split(";")[0].trim();
    const mimeType = rawMime.startsWith("audio/") ? rawMime : "audio/webm";

    const geminiModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const isEnglish = langRaw.toLowerCase().startsWith("en");

    const instruction = isEnglish
      ? "Transcribe this spoken pitch audio verbatim in English, keeping filler words (um, uh, like). Return ONLY the plain transcript text with no quotes, timestamps, or commentary. If the audio is silent or unintelligible noise, return an empty string."
      : "Transcribe literalmente este audio hablado en español, conservando muletillas (eh, este, o sea, bueno). Devuelve ÚNICAMENTE el texto transcrito sin comillas, marcas de tiempo ni explicaciones. Si solo hay silencio o ruido sin voz, devuelve una cadena vacía.";

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      geminiModel
    )}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: instruction },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Audio,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { error: `Gemini Audio (${res.status}): ${errText.slice(0, 220)}` },
        { status: 502 }
      );
    }

    const payload = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText =
      payload.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join(" ") ?? "";

    const cleaned = rawText
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    return NextResponse.json({
      text: cleaned,
      model: `${geminiModel} (Gemini Audio)`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Error transcribiendo audio con Gemini.",
      },
      { status: 502 }
    );
  }
}
