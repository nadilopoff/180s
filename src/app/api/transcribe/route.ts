import { NextResponse } from "next/server";
import OpenAI from "openai";

function isRealGroqKey(value: string | undefined): value is string {
  if (!value || !value.trim()) return false;
  return !value.includes("gsk_...");
}

export async function POST(request: Request) {
  try {
    const groqApiKey = process.env.GROQ_API_KEY;
    if (!isRealGroqKey(groqApiKey)) {
      return NextResponse.json(
        {
          error:
            "GROQ_API_KEY no configurada para transcripción con Groq Whisper.",
        },
        { status: 501 }
      );
    }

    const formData = await request.formData();
    const audioEntry = formData.get("audio");
    const langRaw = String(formData.get("lang") ?? "es-ES");

    if (!(audioEntry instanceof File) || audioEntry.size < 500) {
      return NextResponse.json(
        { error: "No se recibió un archivo de audio válido." },
        { status: 400 }
      );
    }

    const groqClient = new OpenAI({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: groqApiKey,
      timeout: 25000,
      maxRetries: 1,
    });

    const whisperModel =
      process.env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo";

    const transcription = await groqClient.audio.transcriptions.create({
      file: audioEntry,
      model: whisperModel,
      language: langRaw.toLowerCase().startsWith("en") ? "en" : "es",
      response_format: "json",
    });

    return NextResponse.json({
      text: (transcription.text ?? "").trim(),
      model: `${whisperModel} (Groq)`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Error transcribiendo audio con Groq Whisper.",
      },
      { status: 502 }
    );
  }
}
