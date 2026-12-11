"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Waveform } from "@/components/ui/waveform";
import {
  ensureAnonymousSession,
  isSupabaseConfigured,
  supabase,
} from "@/lib/supabase";
import {
  analyzeTranscriptTelemetry,
  DEMO_SCRIPTS,
  HACKATHON_PRESETS,
  PITCH_PHASES,
  type EvaluationResult,
  type HackathonPresetId,
  type PitchAttempt,
  type TargetSeconds,
} from "@/lib/types";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

type TranscriptionMode = "webspeech" | "gemini-audio";

const LOCAL_SESSION_STORAGE_KEY = "180s_active_session_id";
const TARGET_OPTIONS: Array<{ value: TargetSeconds; label: string }> = [
  { value: 90, label: "90s" },
  { value: 120, label: "120s" },
  { value: 180, label: "180s" },
];

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )}.${tenths}`;
}

function formatDurationShort(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m === 0 ? `${s}s` : `${m}m ${String(s).padStart(2, "0")}s`;
}

function scoreTone(score: number): string {
  if (score >= 82) return "text-[#188038]";
  if (score >= 68) return "text-[#B45309]";
  return "text-[#D93025]";
}

export default function HomePage() {
  // Configuración de sesión
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<HackathonPresetId>("supabase-90m");
  const [targetSeconds, setTargetSeconds] = useState<TargetSeconds>(180);
  const [rubricText, setRubricText] = useState(
    HACKATHON_PRESETS["supabase-90m"].rubricText
  );
  const [showRubric, setShowRubric] = useState(false);

  // Estado Supabase Anonymous Auth
  const [authReady, setAuthReady] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);

  // Cronómetro
  const [isRunning, setIsRunning] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(180);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [wasCutOff, setWasCutOff] = useState(false);
  const [muted, setMuted] = useState(false);

  // Voz y transcripción
  const [speechLang, setSpeechLang] = useState<"es-ES" | "en-US">("es-ES");
  const [transcriptionMode, setTranscriptionMode] =
    useState<TranscriptionMode>("webspeech");
  const [speechSupported, setSpeechSupported] = useState(true);
  const [micPermission, setMicPermission] = useState<
    "checking" | "granted" | "prompt" | "denied"
  >("checking");
  const [isTranscribingChunk, setIsTranscribingChunk] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");

  // Evaluación e historial
  const [attempts, setAttempts] = useState<PitchAttempt[]>([]);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    null
  );
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [copiedHook, setCopiedHook] = useState(false);
  const [sampleToggle, setSampleToggle] = useState<0 | 1>(0);

  // Refs estables para evitar closures y contención de audio
  const isRunningRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mutedRef = useRef(false);
  const beeped30Ref = useRef(false);
  const beeped10Ref = useRef(false);
  const toneCtxRef = useRef<AudioContext | null>(null);

  // Refs de transcripción + Waveform 60fps
  const waveLevelRef = useRef(0);
  const speechPulseTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null
  );
  const speechSpeakingRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechFatalRef = useRef(false);
  const baseTranscriptRef = useRef("");
  const sessionFinalRef = useRef("");
  const transcriptRef = useRef("");
  const interimRef = useRef("");

  // Refs de Gemini Audio (MediaRecorder por segmentos limpios)
  const geminiStreamRef = useRef<MediaStream | null>(null);
  const geminiRecorderRef = useRef<MediaRecorder | null>(null);
  const geminiSliceTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null
  );
  const geminiAudioCtxRef = useRef<AudioContext | null>(null);
  const geminiMeterRafRef = useRef<number | null>(null);
  const pendingTranscriptionsRef = useRef<Array<Promise<void>>>([]);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    interimRef.current = interimTranscript;
  }, [interimTranscript]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  // Alerta sonora minimalista (Web Audio API)
  const playTone = useCallback(
    (freq: number, durationMs: number, count = 1) => {
      if (mutedRef.current || typeof window === "undefined") return;
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctx) return;
        if (!toneCtxRef.current) toneCtxRef.current = new Ctx();
        const ctx = toneCtxRef.current;
        if (ctx.state === "suspended") void ctx.resume();

        for (let i = 0; i < count; i++) {
          const start = ctx.currentTime + i * ((durationMs + 80) / 1000);
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.06, start);
          gain.gain.exponentialRampToValueAtTime(
            0.001,
            start + durationMs / 1000
          );
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + durationMs / 1000 + 0.02);
        }
      } catch {
        // ignore audio autoplay block
      }
    },
    []
  );

  // Permiso explícito de micrófono (sin bloquear el inicio del dictado)
  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicNotice(
        "Tu navegador no expone micrófono aquí. Usa HTTPS o escribe directo."
      );
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicPermission("granted");
      setMicNotice(null);
      return true;
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermission("denied");
        setMicNotice(
          "Micrófono bloqueado. Habilítalo en el ícono de ajustes junto a la URL."
        );
      } else {
        setMicPermission("prompt");
      }
      return false;
    }
  }, []);

  // Detectar soporte Web Speech + consultar estado de permisos + inicializar Supabase Auth
  useEffect(() => {
    const supported =
      typeof window !== "undefined" &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    setSpeechSupported(supported);
    if (!supported) {
      setTranscriptionMode("gemini-audio");
    }

    let active = true;
    let permStatus: PermissionStatus | null = null;

    async function checkMic() {
      if (typeof navigator === "undefined" || !navigator.permissions?.query) {
        if (active) setMicPermission("prompt");
        return;
      }
      try {
        permStatus = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (!active) return;
        const sync = () => {
          if (!active || !permStatus) return;
          setMicPermission(
            permStatus.state === "granted"
              ? "granted"
              : permStatus.state === "denied"
                ? "denied"
                : "prompt"
          );
        };
        sync();
        permStatus.onchange = sync;
      } catch {
        if (active) setMicPermission("prompt");
      }
    }

    async function bootstrapSupabase() {
      if (!isSupabaseConfigured()) return;
      const { session } = await ensureAnonymousSession();
      if (!active || !session) return;

      setAuthReady(true);
      setAuthToken(session.access_token);

      let savedId: string | null = null;
      try {
        savedId = window.localStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
      } catch {
        savedId = null;
      }

      if (savedId) {
        const { data: existing } = await supabase
          .from("pitch_sessions")
          .select("*")
          .eq("id", savedId)
          .maybeSingle();

        if (active && existing) {
          setSessionId(existing.id as string);
          const presetKey = existing.hackathon_preset as HackathonPresetId;
          if (presetKey in HACKATHON_PRESETS) setPresetId(presetKey);
          setRubricText(existing.rubric_text as string);
          const savedTarget = existing.target_seconds as TargetSeconds;
          if (savedTarget === 90 || savedTarget === 120 || savedTarget === 180) {
            setTargetSeconds(savedTarget);
            setRemainingSeconds(savedTarget);
          }

          const { data: rows } = await supabase
            .from("pitch_attempts")
            .select("*")
            .eq("session_id", existing.id)
            .order("attempt_number", { ascending: true });

          if (active && Array.isArray(rows) && rows.length > 0) {
            const loaded = rows as PitchAttempt[];
            setAttempts(loaded);
            setSelectedAttemptId(loaded[loaded.length - 1].id);
          }
          return;
        }
      }

      const { data: created } = await supabase
        .from("pitch_sessions")
        .insert({
          title: "180s",
          hackathon_preset: "supabase-90m",
          rubric_text: HACKATHON_PRESETS["supabase-90m"].rubricText,
          target_seconds: 180,
        })
        .select()
        .single();

      if (active && created) {
        setSessionId(created.id as string);
        try {
          window.localStorage.setItem(
            LOCAL_SESSION_STORAGE_KEY,
            created.id as string
          );
        } catch {
          // ignore
        }
      }
    }

    void checkMic();
    void bootstrapSupabase();

    return () => {
      active = false;
      if (permStatus) permStatus.onchange = null;
    };
  }, []);

  // Enviar un segmento de audio a Gemini (/api/transcribe)
  const transcribeAudioBlobWithGemini = useCallback(
    async (blob: Blob) => {
      if (blob.size < 1200) return;
      setIsTranscribingChunk(true);
      try {
        const ext = blob.type.includes("mp4") ? "m4a" : "webm";
        const file = new File([blob], `segment.${ext}`, {
          type: blob.type || "audio/webm",
        });
        const form = new FormData();
        form.append("audio", file);
        form.append("lang", speechLang);

        const res = await fetch("/api/transcribe", {
          method: "POST",
          body: form,
        });
        const data = (await res.json()) as { text?: string; error?: string };
        if (res.ok && data.text) {
          const piece = data.text.trim();
          if (piece) {
            const next = [transcriptRef.current.trim(), piece]
              .filter(Boolean)
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
            transcriptRef.current = next;
            setTranscript(next);
          }
        } else if (data.error) {
          setMicNotice(data.error);
        }
      } catch {
        setMicNotice("No se pudo enviar el segmento de audio a Gemini.");
      } finally {
        setIsTranscribingChunk(false);
      }
    },
    [speechLang]
  );

  // Detener modo Gemini Audio (y esperar último segmento)
  const stopGeminiAudioRecording = useCallback(async () => {
    if (geminiSliceTimerRef.current) {
      clearInterval(geminiSliceTimerRef.current);
      geminiSliceTimerRef.current = null;
    }
    if (geminiMeterRafRef.current !== null) {
      cancelAnimationFrame(geminiMeterRafRef.current);
      geminiMeterRafRef.current = null;
    }
    waveLevelRef.current = 0;

    if (geminiAudioCtxRef.current) {
      try {
        void geminiAudioCtxRef.current.close();
      } catch {
        // ignore
      }
      geminiAudioCtxRef.current = null;
    }

    const activeRecorder = geminiRecorderRef.current;
    geminiRecorderRef.current = null;

    if (activeRecorder && activeRecorder.state !== "inactive") {
      const finalPromise = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1200);
        const origStop = activeRecorder.onstop;
        activeRecorder.onstop = (ev) => {
          clearTimeout(timer);
          if (origStop) origStop.call(activeRecorder, ev);
          resolve();
        };
        try {
          activeRecorder.stop();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
      await finalPromise;
    }

    if (geminiStreamRef.current) {
      geminiStreamRef.current.getTracks().forEach((t) => t.stop());
      geminiStreamRef.current = null;
    }

    if (pendingTranscriptionsRef.current.length > 0) {
      await Promise.allSettled(pendingTranscriptionsRef.current);
      pendingTranscriptionsRef.current = [];
    }
  }, []);

  // Iniciar modo Gemini Audio (segmentos limpios cada 4.5s + medidor real para Waveform)
  const startGeminiAudioRecording = useCallback(async () => {
    setMicNotice(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicNotice("Este navegador no permite acceso al micrófono.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isRunningRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      geminiStreamRef.current = stream;
      setMicPermission("granted");

      // Conectar AnalyserNode real -> 21st Waveform 60fps sin re-renders
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx();
          geminiAudioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const bins = new Uint8Array(analyser.frequencyBinCount);

          const sample = () => {
            if (!isRunningRef.current || !geminiAudioCtxRef.current) {
              waveLevelRef.current = 0;
              return;
            }
            analyser.getByteFrequencyData(bins);
            let sum = 0;
            for (let i = 0; i < bins.length; i++) sum += bins[i];
            const normalized = Math.min(1, (sum / bins.length / 255) * 3.2);
            waveLevelRef.current = normalized;
            geminiMeterRafRef.current = requestAnimationFrame(sample);
          };
          geminiMeterRafRef.current = requestAnimationFrame(sample);
        }
      } catch {
        // Waveform fallback
      }

      if (typeof MediaRecorder === "undefined") {
        setMicNotice("MediaRecorder no soportado en este navegador.");
        return;
      }

      const preferred = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
      ].find((t) => MediaRecorder.isTypeSupported(t));

      const startSlice = () => {
        if (!isRunningRef.current || !geminiStreamRef.current) return;
        const chunks: Blob[] = [];
        const recorder = preferred
          ? new MediaRecorder(geminiStreamRef.current, { mimeType: preferred })
          : new MediaRecorder(geminiStreamRef.current);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        recorder.onstop = () => {
          if (chunks.length > 0) {
            const blob = new Blob(chunks, {
              type: recorder.mimeType || "audio/webm",
            });
            const task = transcribeAudioBlobWithGemini(blob);
            pendingTranscriptionsRef.current.push(task);
          }
        };

        geminiRecorderRef.current = recorder;
        recorder.start();
      };

      startSlice();

      // Rotar segmento limpio cada 4.5s para que el texto aparezca en vivo
      geminiSliceTimerRef.current = setInterval(() => {
        if (!isRunningRef.current) return;
        const prev = geminiRecorderRef.current;
        if (prev && prev.state === "recording") {
          try {
            prev.stop();
          } catch {
            // ignore
          }
        }
        startSlice();
      }, 4500);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermission("denied");
        setMicNotice(
          "Permiso de micrófono denegado. Habilítalo junto a la URL."
        );
      } else {
        setMicNotice("No se pudo abrir el micrófono.");
      }
    }
  }, [transcribeAudioBlobWithGemini]);

  // Detener Web Speech limpiamente
  const stopWebSpeech = useCallback(() => {
    speechSpeakingRef.current = false;
    waveLevelRef.current = 0;
    if (speechPulseTimerRef.current) {
      clearInterval(speechPulseTimerRef.current);
      speechPulseTimerRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onend = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onsoundstart = null;
      rec.onspeechstart = null;
      rec.onspeechend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    setInterimTranscript("");
    interimRef.current = "";
  }, []);

  // Iniciar Web Speech SIN contención de getUserMedia (sincrónico en el clic!)
  const startWebSpeech = useCallback(
    (initialText: string) => {
      setMicNotice(null);
      const SpeechRec =
        typeof window !== "undefined"
          ? window.SpeechRecognition || window.webkitSpeechRecognition
          : undefined;

      if (!SpeechRec) {
        setSpeechSupported(false);
        setTranscriptionMode("gemini-audio");
        void startGeminiAudioRecording();
        return;
      }

      baseTranscriptRef.current = initialText.trim();
      sessionFinalRef.current = "";
      speechFatalRef.current = false;

      // Animar 21st Waveform según actividad real de voz (sin abrir 2do stream en Windows)
      if (speechPulseTimerRef.current) {
        clearInterval(speechPulseTimerRef.current);
      }
      speechPulseTimerRef.current = setInterval(() => {
        if (!isRunningRef.current) {
          waveLevelRef.current = 0;
          return;
        }
        if (speechSpeakingRef.current) {
          waveLevelRef.current = 0.28 + Math.random() * 0.58;
        } else {
          waveLevelRef.current = 0.04 + Math.random() * 0.07;
        }
      }, 90);

      const launch = () => {
        if (!isRunningRef.current || speechFatalRef.current) return;

        const recognition = new SpeechRec();
        recognition.lang = speechLang;
        recognition.continuous = true;
        recognition.interimResults = true;
        sessionFinalRef.current = "";

        recognition.onsoundstart = () => {
          setMicPermission("granted");
        };

        recognition.onspeechstart = () => {
          speechSpeakingRef.current = true;
          setMicPermission("granted");
        };

        recognition.onspeechend = () => {
          speechSpeakingRef.current = false;
        };

        // Recorrer resultados completos de esta instancia (0..length-1) evita pérdidas y duplicados
        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          speechSpeakingRef.current = true;
          setMicPermission("granted");

          let finalChunk = "";
          let interimChunk = "";
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = res[0]?.transcript ?? "";
            if (res.isFinal) {
              finalChunk += `${piece} `;
            } else {
              interimChunk += `${piece} `;
            }
          }

          sessionFinalRef.current = finalChunk.replace(/\s+/g, " ").trim();
          const merged = [baseTranscriptRef.current, sessionFinalRef.current]
            .filter(Boolean)
            .join(" ")
            .trim();

          transcriptRef.current = merged;
          setTranscript(merged);

          const cleanInterim = interimChunk.replace(/\s+/g, " ").trim();
          interimRef.current = cleanInterim;
          setInterimTranscript(cleanInterim);
        };

        recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
          if (
            event.error === "not-allowed" ||
            event.error === "service-not-allowed"
          ) {
            speechFatalRef.current = true;
            setMicPermission("denied");
            setMicNotice(
              "Permiso de micrófono denegado. Habilítalo junto a la URL."
            );
          } else if (
            event.error === "network" ||
            event.error === "audio-capture"
          ) {
            // Cambio automático a Gemini Audio si el navegador bloquea el servidor de Web Speech (ej. Brave)
            speechFatalRef.current = true;
            stopWebSpeech();
            setTranscriptionMode("gemini-audio");
            setMicNotice(
              "Cambiado automáticamente a transcripción de audio con Gemini."
            );
            void startGeminiAudioRecording();
          }
        };

        recognition.onend = () => {
          speechSpeakingRef.current = false;
          // Consolidar texto de esta instancia antes de reiniciar
          if (sessionFinalRef.current) {
            baseTranscriptRef.current = [
              baseTranscriptRef.current,
              sessionFinalRef.current,
            ]
              .filter(Boolean)
              .join(" ")
              .trim();
            sessionFinalRef.current = "";
          }
          if (isRunningRef.current && !speechFatalRef.current) {
            try {
              launch();
            } catch {
              // ignore restart race
            }
          }
        };

        recognitionRef.current = recognition;
        try {
          recognition.start();
        } catch {
          speechFatalRef.current = true;
          stopWebSpeech();
          setTranscriptionMode("gemini-audio");
          void startGeminiAudioRecording();
        }
      };

      launch();
    },
    [speechLang, startGeminiAudioRecording, stopWebSpeech]
  );

  // Limpieza al desmontar
  useEffect(() => {
    return () => {
      isRunningRef.current = false;
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      stopWebSpeech();
      void stopGeminiAudioRecording();
    };
  }, [stopGeminiAudioRecording, stopWebSpeech]);

  // Evaluar intento contra /api/evaluate (Gemini + Supabase pgvector)
  const runEvaluation = useCallback(
    async (params: { text: string; duration: number; cutOff: boolean }) => {
      const cleaned = params.text.trim();
      if (cleaned.split(/\s+/).filter(Boolean).length < 5) {
        setEvalError(
          "Necesitas al menos 5 palabras para evaluar. Dicta tu pitch o carga un ejemplo."
        );
        return;
      }

      setEvalError(null);
      setIsEvaluating(true);

      try {
        let activeSessionId = sessionId;
        let currentToken = authToken;

        if (isSupabaseConfigured()) {
          const { session } = await ensureAnonymousSession();
          if (session) {
            currentToken = session.access_token;
            setAuthToken(session.access_token);
            setAuthReady(true);

            if (!activeSessionId) {
              const { data: created } = await supabase
                .from("pitch_sessions")
                .insert({
                  title: "180s",
                  hackathon_preset: presetId,
                  rubric_text: rubricText,
                  target_seconds: targetSeconds,
                })
                .select()
                .single();
              if (created) {
                activeSessionId = created.id as string;
                setSessionId(activeSessionId);
                try {
                  window.localStorage.setItem(
                    LOCAL_SESSION_STORAGE_KEY,
                    activeSessionId
                  );
                } catch {
                  // ignore
                }
              }
            } else {
              await supabase
                .from("pitch_sessions")
                .update({
                  hackathon_preset: presetId,
                  rubric_text: rubricText,
                  target_seconds: targetSeconds,
                })
                .eq("id", activeSessionId);
            }
          }
        }

        const res = await fetch("/api/evaluate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(currentToken
              ? { Authorization: `Bearer ${currentToken}` }
              : {}),
          },
          body: JSON.stringify({
            sessionId: activeSessionId,
            attemptNumber: attempts.length + 1,
            transcript: cleaned,
            durationSeconds: Math.max(1, Math.round(params.duration)),
            targetSeconds,
            wasCutOff: params.cutOff,
            rubricText,
            userToken: currentToken,
          }),
        });

        const data = (await res.json()) as {
          attempt?: PitchAttempt;
          evaluation?: EvaluationResult;
          error?: string;
        };

        if (!res.ok || !data.attempt) {
          throw new Error(data.error ?? "No se pudo evaluar el pitch.");
        }

        const nextAttempt = data.attempt;
        setAttempts((prev) => [...prev, nextAttempt]);
        setSelectedAttemptId(nextAttempt.id);
      } catch (err) {
        setEvalError(
          err instanceof Error ? err.message : "Error evaluando el intento."
        );
      } finally {
        setIsEvaluating(false);
      }
    },
    [attempts.length, authToken, presetId, rubricText, sessionId, targetSeconds]
  );

  // Detener intento (manual o corte automático en 0.0s)
  const stopAttempt = useCallback(
    async (triggeredByCutoff: boolean) => {
      isRunningRef.current = false;
      setIsRunning(false);

      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }

      // Capturar interim pendiente de Web Speech
      const mergedSpeech = [transcriptRef.current, interimRef.current]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      stopWebSpeech();

      if (mergedSpeech !== transcriptRef.current) {
        transcriptRef.current = mergedSpeech;
        setTranscript(mergedSpeech);
      }

      // Esperar último segmento si estaba grabando en modo Gemini Audio
      await stopGeminiAudioRecording();

      const finalText = transcriptRef.current.trim();
      const elapsed = triggeredByCutoff
        ? targetSeconds
        : startedAtRef.current
          ? Math.max(1, (Date.now() - startedAtRef.current) / 1000)
          : Math.max(1, elapsedSeconds);

      setElapsedSeconds(elapsed);
      setRemainingSeconds(
        triggeredByCutoff ? 0 : Math.max(0, targetSeconds - elapsed)
      );
      setWasCutOff(triggeredByCutoff);

      if (triggeredByCutoff) {
        playTone(260, 220, 2);
      }

      const words = finalText.split(/\s+/).filter(Boolean).length;
      if (words >= 5) {
        void runEvaluation({
          text: finalText,
          duration: elapsed,
          cutOff: triggeredByCutoff,
        });
      } else {
        setEvalError(
          triggeredByCutoff
            ? "Se cortó en 00:00.0 sin voz detectada. Prueba cambiar al modo 'Gemini Audio' o cargar un ejemplo."
            : "No se captó suficiente voz (< 5 palabras). Si tu navegador bloquea el dictado, cambia a 'Gemini Audio'."
        );
      }
    },
    [
      elapsedSeconds,
      playTone,
      runEvaluation,
      stopGeminiAudioRecording,
      stopWebSpeech,
      targetSeconds,
    ]
  );

  // Iniciar intento (sincrónico en Web Speech para preservar user-gesture!)
  const startAttempt = useCallback(() => {
    setEvalError(null);
    setWasCutOff(false);
    setElapsedSeconds(0);
    setRemainingSeconds(targetSeconds);
    beeped30Ref.current = false;
    beeped10Ref.current = false;

    isRunningRef.current = true;
    setIsRunning(true);
    startedAtRef.current = Date.now();

    playTone(660, 90, 1);

    if (transcriptionMode === "webspeech" && speechSupported) {
      startWebSpeech(transcriptRef.current);
    } else {
      void startGeminiAudioRecording();
    }

    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);

    timerIntervalRef.current = setInterval(() => {
      if (!startedAtRef.current || !isRunningRef.current) return;
      const elapsed = (Date.now() - startedAtRef.current) / 1000;
      const remaining = Math.max(0, targetSeconds - elapsed);

      setElapsedSeconds(Math.min(targetSeconds, elapsed));
      setRemainingSeconds(remaining);

      if (remaining <= 30 && remaining > 10 && !beeped30Ref.current) {
        beeped30Ref.current = true;
        playTone(520, 90, 1);
      }
      if (remaining <= 10 && remaining > 0 && !beeped10Ref.current) {
        beeped10Ref.current = true;
        playTone(840, 110, 1);
      }
      if (remaining <= 0) {
        void stopAttempt(true);
      }
    }, 50);
  }, [
    playTone,
    speechSupported,
    startGeminiAudioRecording,
    startWebSpeech,
    stopAttempt,
    targetSeconds,
    transcriptionMode,
  ]);

  const handleNewSession = useCallback(async () => {
    isRunningRef.current = false;
    setIsRunning(false);
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    stopWebSpeech();
    void stopGeminiAudioRecording();
    setElapsedSeconds(0);
    setRemainingSeconds(targetSeconds);
    setWasCutOff(false);
    setTranscript("");
    setInterimTranscript("");
    transcriptRef.current = "";
    interimRef.current = "";
    setAttempts([]);
    setSelectedAttemptId(null);
    setEvalError(null);
    setSessionId(null);

    try {
      window.localStorage.removeItem(LOCAL_SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, [stopGeminiAudioRecording, stopWebSpeech, targetSeconds]);

  const handleTargetChange = (sec: TargetSeconds) => {
    if (isRunning) return;
    setTargetSeconds(sec);
    setRemainingSeconds(sec);
    setElapsedSeconds(0);
    setWasCutOff(false);
  };

  const handlePresetChange = (next: HackathonPresetId) => {
    setPresetId(next);
    setRubricText(HACKATHON_PRESETS[next].rubricText);
    if (!isRunning) {
      const defSec = HACKATHON_PRESETS[next].defaultTargetSeconds;
      setTargetSeconds(defSec);
      setRemainingSeconds(defSec);
      setElapsedSeconds(0);
      setWasCutOff(false);
    }
    if (next === "custom") setShowRubric(true);
  };

  const handleLoadSample = () => {
    if (isRunning) return;
    const key = sampleToggle === 0 ? "weakAttempt" : "strongAttempt";
    const demo = DEMO_SCRIPTS[key];
    setTranscript(demo.transcript);
    transcriptRef.current = demo.transcript;
    const clamped = Math.min(targetSeconds, demo.durationSeconds);
    setElapsedSeconds(clamped);
    setRemainingSeconds(
      demo.wasCutOff ? 0 : Math.max(0, targetSeconds - clamped)
    );
    setWasCutOff(demo.wasCutOff);
    setEvalError(null);
    setSampleToggle(sampleToggle === 0 ? 1 : 0);
  };

  const handleCopyHook = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedHook(true);
      setTimeout(() => setCopiedHook(false), 1600);
    } catch {
      // ignore
    }
  };

  // Telemetría y fases en vivo
  const liveFullText = useMemo(
    () => [transcript, interimTranscript].filter(Boolean).join(" ").trim(),
    [transcript, interimTranscript]
  );

  const liveTelemetry = useMemo(
    () =>
      analyzeTranscriptTelemetry(
        liveFullText,
        elapsedSeconds > 0 ? elapsedSeconds : Math.max(1, targetSeconds * 0.85)
      ),
    [elapsedSeconds, liveFullText, targetSeconds]
  );

  const progressPct = Math.min(
    100,
    Math.max(0, (elapsedSeconds / Math.max(targetSeconds, 1)) * 100)
  );

  const activePhase = useMemo(() => {
    return (
      PITCH_PHASES.find(
        (p, idx) =>
          progressPct >= p.startPct &&
          (progressPct < p.endPct || idx === PITCH_PHASES.length - 1)
      ) ?? PITCH_PHASES[0]
    );
  }, [progressPct]);

  const selectedIndex = useMemo(() => {
    if (attempts.length === 0) return -1;
    const idx = attempts.findIndex((a) => a.id === selectedAttemptId);
    return idx >= 0 ? idx : attempts.length - 1;
  }, [attempts, selectedAttemptId]);

  const activeAttempt = selectedIndex >= 0 ? attempts[selectedIndex] : null;
  const previousAttempt = selectedIndex > 0 ? attempts[selectedIndex - 1] : null;
  const scoreDelta =
    activeAttempt && previousAttempt
      ? activeAttempt.overall_score - previousAttempt.overall_score
      : null;

  const activeEval = activeAttempt?.feedback_json ?? null;

  const clockColor =
    wasCutOff || (isRunning && remainingSeconds <= 10)
      ? "text-[#D93025]"
      : isRunning && remainingSeconds <= 30
        ? "text-[#B45309]"
        : "text-[#111111]";

  return (
    <div className="min-h-screen bg-[#FBFBFA] text-[#111111]">
      {/* BARRA SUPERIOR MINIMALISTA (Apple / Google) */}
      <header className="sticky top-0 z-20 border-b border-[#E5E5E7] bg-[#FBFBFA]/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="text-[17px] font-semibold tracking-[-0.03em] text-[#111111]">
              180<span className="text-[#6E6E73]">s</span>
            </span>
            {authReady && (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[#EDF3EC] px-2 py-0.5 text-[11px] font-medium text-[#346538]"
                title="Supabase Anonymous Auth + RLS activo"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#188038]" />
                Supabase
              </span>
            )}
          </div>

          {/* 21st.dev SegmentedControl para duración */}
          <SegmentedControl
            options={TARGET_OPTIONS}
            value={targetSeconds}
            onChange={handleTargetChange}
            disabled={isRunning}
          />

          <div className="flex items-center gap-2">
            <select
              aria-label="Rúbrica"
              value={presetId}
              disabled={isRunning}
              onChange={(e) =>
                handlePresetChange(e.target.value as HackathonPresetId)
              }
              className="rounded-lg border border-[#E5E5E7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#111111] focus:border-[#111111] focus:outline-none disabled:opacity-50"
            >
              {(Object.keys(HACKATHON_PRESETS) as HackathonPresetId[]).map(
                (id) => (
                  <option key={id} value={id}>
                    {HACKATHON_PRESETS[id].label}
                  </option>
                )
              )}
            </select>

            {attempts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleNewSession()}
                disabled={isRunning || isEvaluating}
                className="rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#6E6E73] transition-colors hover:bg-[#F2F2F7] hover:text-[#111111] disabled:opacity-40 cursor-pointer"
              >
                Nueva
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ESTUDIO CENTRAL SIMPLIFICADO */}
      <main className="mx-auto max-w-3xl px-4 sm:px-6 pt-10 pb-20 space-y-8">
        {/* 1. RELOJ + BARRA DE FASES */}
        <section className="text-center space-y-5">
          <div className="space-y-1.5">
            <div
              className={`font-mono text-[68px] sm:text-[88px] font-semibold leading-none tracking-[-0.04em] tabular-nums transition-colors ${clockColor}`}
            >
              {formatClock(remainingSeconds)}
            </div>
            <p className="text-[13px] text-[#6E6E73]">
              {wasCutOff
                ? "Tiempo agotado · Corte automático en 00:00.0"
                : isRunning
                  ? `Fase actual: ${activePhase.label}`
                  : "Corte estricto en cero · Calibrado con Supabase pgvector y Gemini"}
            </p>
          </div>

          {/* Barra de 4 fases minimalista */}
          <div className="mx-auto max-w-xl space-y-2">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#ECECEF]">
              {PITCH_PHASES.map((phase) => {
                const widthPct = phase.endPct - phase.startPct;
                const fill = Math.max(
                  0,
                  Math.min(
                    100,
                    ((progressPct - phase.startPct) / widthPct) * 100
                  )
                );
                return (
                  <div
                    key={phase.id}
                    style={{ width: `${widthPct}%` }}
                    className="h-full border-r border-[#FBFBFA] last:border-r-0"
                  >
                    <div
                      style={{ width: `${fill}%` }}
                      className="h-full bg-[#111111] transition-all duration-75"
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-4 text-[11px] text-[#8E8E93]">
              {PITCH_PHASES.map((phase) => {
                const isCurrent =
                  (isRunning || elapsedSeconds > 0) &&
                  activePhase.id === phase.id;
                return (
                  <span
                    key={phase.id}
                    className={
                      isCurrent
                        ? "font-medium text-[#111111]"
                        : "text-[#8E8E93]"
                    }
                  >
                    {phase.shortLabel}
                  </span>
                );
              })}
            </div>
          </div>
        </section>

        {/* 2. CÁPSULA DE GRABACIÓN (21st.dev Waveform) */}
        <section className="rounded-2xl border border-[#E5E5E7] bg-white p-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-3.5 sm:gap-4">
            {/* Botón principal Iniciar / Detener */}
            {!isRunning ? (
              <button
                type="button"
                onClick={startAttempt}
                disabled={isEvaluating}
                aria-label="Iniciar intento"
                className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#111111] px-4 text-[13px] font-medium text-white transition-transform active:scale-[0.98] hover:bg-[#2C2C2E] disabled:opacity-40 cursor-pointer"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white" />
                Iniciar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void stopAttempt(false)}
                aria-label="Detener y evaluar"
                className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#D93025] px-4 text-[13px] font-medium text-white transition-transform active:scale-[0.98] hover:bg-[#B91C1C] cursor-pointer"
              >
                <span className="h-2.5 w-2.5 rounded-[2px] bg-white" />
                Detener
              </button>
            )}

            {/* 21st.dev Waveform 60fps */}
            <div className="min-w-0 flex-1">
              <Waveform
                variant="bars"
                active={isRunning}
                level={() => waveLevelRef.current}
                barWidth={2.5}
                gap={2.5}
                className="h-9 text-[#111111]"
              />
            </div>

            {/* Controles compactos: Idioma + Motor + Sonido */}
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={isRunning}
                onClick={() =>
                  setSpeechLang((l) => (l === "es-ES" ? "en-US" : "es-ES"))
                }
                className="rounded-lg border border-[#E5E5E7] bg-[#FBFBFA] px-2 py-1.5 font-mono text-[11px] font-medium text-[#111111] hover:bg-[#F2F2F7] disabled:opacity-40 cursor-pointer"
                title="Idioma de transcripción"
              >
                {speechLang === "es-ES" ? "ES" : "EN"}
              </button>

              <button
                type="button"
                disabled={isRunning}
                onClick={() =>
                  setTranscriptionMode((m) =>
                    m === "webspeech" ? "gemini-audio" : "webspeech"
                  )
                }
                className="hidden sm:inline-flex rounded-lg border border-[#E5E5E7] bg-[#FBFBFA] px-2.5 py-1.5 text-[11px] font-medium text-[#6E6E73] hover:text-[#111111] disabled:opacity-40 cursor-pointer"
                title="Cambiar entre dictado nativo instantáneo o audio directo con Gemini"
              >
                {transcriptionMode === "webspeech" ? "Dictado" : "Gemini Audio"}
              </button>

              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="rounded-lg px-2 py-1.5 text-[11px] font-medium text-[#6E6E73] hover:bg-[#F2F2F7] hover:text-[#111111] cursor-pointer"
                title={muted ? "Activar avisos sonoros" : "Silenciar avisos"}
              >
                {muted ? "Silencio" : "Sonido"}
              </button>
            </div>
          </div>

          {/* Aviso discreto de permiso de micrófono o transcripción */}
          {(micPermission === "prompt" ||
            micPermission === "denied" ||
            micNotice ||
            isTranscribingChunk) && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F0F2] pt-2.5 text-[12px] text-[#6E6E73]">
              <span>
                {isTranscribingChunk
                  ? "Transcribiendo audio con Gemini..."
                  : micNotice
                    ? micNotice
                    : micPermission === "denied"
                      ? "Micrófono bloqueado en el navegador. Habilítalo en los ajustes de la URL."
                      : "Permite el micrófono para transcribir tu voz al instante."}
              </span>
              {micPermission !== "granted" && !isRunning && (
                <button
                  type="button"
                  onClick={() => void requestMicPermission()}
                  className="rounded-md bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#E5E5EA] cursor-pointer"
                >
                  Permitir micrófono
                </button>
              )}
            </div>
          )}
        </section>

        {/* 3. HOJA DE TRANSCRIPCIÓN EN VIVO (Estilo Documento) */}
        <section className="rounded-2xl border border-[#E5E5E7] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between text-[12px] text-[#6E6E73]">
            <span className="font-medium text-[#111111]">
              {isRunning ? "Transcribiendo en vivo" : "Transcripción"}
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowRubric((v) => !v)}
                className="hover:text-[#111111] cursor-pointer"
              >
                {showRubric ? "Ocultar rúbrica" : "Editar rúbrica"}
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => {
                  setTranscript("");
                  setInterimTranscript("");
                  transcriptRef.current = "";
                  interimRef.current = "";
                }}
                className="hover:text-[#111111] disabled:opacity-40 cursor-pointer"
              >
                Limpiar
              </button>
            </div>
          </div>

          {showRubric && (
            <textarea
              value={rubricText}
              onChange={(e) => {
                setRubricText(e.target.value);
                if (presetId !== "custom") setPresetId("custom");
              }}
              rows={4}
              className="w-full rounded-xl border border-[#E5E5E7] bg-[#FBFBFA] p-3 font-mono text-[12px] leading-relaxed text-[#2F3437] focus:border-[#111111] focus:outline-none"
            />
          )}

          <textarea
            value={transcript}
            onChange={(e) => {
              setTranscript(e.target.value);
              transcriptRef.current = e.target.value;
            }}
            placeholder="Presiona Iniciar y comienza tu pitch. Tu voz aparecerá aquí en vivo; también puedes editar o pegar un guion."
            rows={5}
            className="w-full resize-y border-0 bg-transparent p-0 text-[15px] leading-[1.65] text-[#111111] placeholder:text-[#A1A1A6] focus:outline-none"
          />

          {interimTranscript && (
            <p className="text-[14px] leading-relaxed text-[#8E8E93]">
              {interimTranscript}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0F0F2] pt-3">
            <div className="flex items-center gap-3 font-mono text-[12px] text-[#6E6E73]">
              <span>{liveTelemetry.wordCount} palabras</span>
              <span>·</span>
              <span>{liveTelemetry.wpm} wpm</span>
              <span>·</span>
              <span>{liveTelemetry.fillerStats.total} muletillas</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isRunning || isEvaluating}
                onClick={handleLoadSample}
                className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-[#6E6E73] transition-colors hover:bg-[#F2F2F7] hover:text-[#111111] disabled:opacity-40 cursor-pointer"
              >
                Cargar ejemplo
              </button>

              <button
                type="button"
                disabled={
                  isRunning || isEvaluating || liveTelemetry.wordCount < 5
                }
                onClick={() =>
                  void runEvaluation({
                    text: liveFullText,
                    duration:
                      elapsedSeconds > 0
                        ? elapsedSeconds
                        : Math.round(targetSeconds * 0.85),
                    cutOff: wasCutOff,
                  })
                }
                className="rounded-lg bg-[#111111] px-3.5 py-1.5 text-[12px] font-medium text-white transition-transform active:scale-[0.98] hover:bg-[#2C2C2E] disabled:opacity-35 cursor-pointer"
              >
                {isEvaluating ? "Evaluando..." : "Evaluar"}
              </button>
            </div>
          </div>
        </section>

        {/* ERROR */}
        {evalError && (
          <div className="rounded-xl border border-[#F5C2C7] bg-[#FDEBEC] px-4 py-3 text-[13px] text-[#9F2F2D]">
            {evalError}
          </div>
        )}

        {/* ESTADO DE EVALUACIÓN */}
        {isEvaluating && (
          <div className="rounded-2xl border border-[#E5E5E7] bg-white p-6 text-center space-y-1.5">
            <p className="text-[14px] font-medium text-[#111111]">
              Evaluando tu pitch con Gemini y Supabase pgvector...
            </p>
            <p className="text-[12px] text-[#6E6E73]">
              Comparando ritmo contra pitches ganadores y consultando los 3
              jurados.
            </p>
          </div>
        )}

        {/* 4. VEREDICTO EDITORIAL SIMPLIFICADO */}
        {!isEvaluating && activeAttempt && activeEval && (
          <section className="rounded-2xl border border-[#E5E5E7] bg-white p-6 sm:p-7 space-y-6">
            {/* Cabecera de puntaje */}
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#F0F0F2] pb-5">
              <div>
                <p className="text-[12px] font-medium text-[#6E6E73]">
                  Intento #{activeAttempt.attempt_number} ·{" "}
                  {formatDurationShort(activeAttempt.duration_seconds)} ·{" "}
                  {activeAttempt.wpm} wpm
                </p>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <span
                    className={`font-mono text-5xl font-semibold tracking-[-0.04em] tabular-nums ${scoreTone(
                      activeAttempt.overall_score
                    )}`}
                  >
                    {activeAttempt.overall_score}
                  </span>
                  <span className="font-mono text-[16px] text-[#8E8E93]">
                    / 100
                  </span>
                  {scoreDelta !== null && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[12px] font-medium ${
                        scoreDelta >= 0
                          ? "bg-[#EDF3EC] text-[#346538]"
                          : "bg-[#FDEBEC] text-[#9F2F2D]"
                      }`}
                    >
                      {scoreDelta >= 0 ? `+${scoreDelta}` : scoreDelta} pts
                    </span>
                  )}
                </div>
              </div>

              <div className="text-right text-[12px] text-[#6E6E73]">
                <div>{activeEval.model_used}</div>
                {activeAttempt.was_cut_off && (
                  <div className="mt-0.5 font-medium text-[#D93025]">
                    Cortado en 00:00.0
                  </div>
                )}
              </div>
            </div>

            {/* Nota de corte / reloj */}
            <p
              className={`rounded-xl px-4 py-3 text-[13px] leading-relaxed ${
                activeAttempt.was_cut_off
                  ? "bg-[#FDEBEC] text-[#9F2F2D]"
                  : "bg-[#F7F6F3] text-[#2F3437]"
              }`}
            >
              {activeEval.cut_off_analysis}
            </p>

            {/* 3 Jurados en paralelo (Gemini) */}
            {activeEval.panel_judges && activeEval.panel_judges.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-[#111111]">
                    Evaluación del panel (Gemini)
                  </span>
                  {typeof activeEval.score_spread === "number" && (
                    <span className="font-mono text-[#6E6E73]">
                      Variación ±{activeEval.score_spread} pts
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {activeEval.panel_judges.map((j, i) => (
                    <div
                      key={`${j.role}-${i}`}
                      className="rounded-xl border border-[#E5E5E7] bg-[#FBFBFA] p-3.5 space-y-1.5"
                    >
                      <div className="flex items-baseline justify-between">
                        <span className="text-[12px] font-medium text-[#111111]">
                          {j.role}
                        </span>
                        <span
                          className={`font-mono text-[16px] font-semibold tabular-nums ${scoreTone(
                            j.score
                          )}`}
                        >
                          {j.score}
                        </span>
                      </div>
                      <p className="text-[12px] leading-relaxed text-[#52525B]">
                        {j.verdict}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Comparación pgvector */}
            <div className="rounded-xl border border-[#E5E5E7] bg-[#FBFBFA] p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-medium text-[#111111]">
                  Benchmarks similares (Supabase pgvector)
                </span>
                <span className="text-[#6E6E73]">
                  {activeEval.benchmark_comparison.closest_reference}
                </span>
              </div>
              <p className="text-[13px] leading-relaxed text-[#2F3437]">
                {activeEval.benchmark_comparison.pacing_verdict}
              </p>
              {activeEval.matched_benchmarks &&
                activeEval.matched_benchmarks.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {activeEval.matched_benchmarks.map((bm) => (
                      <span
                        key={bm.id}
                        className="rounded-full border border-[#E5E5E7] bg-white px-2.5 py-0.5 text-[11px] text-[#52525B]"
                      >
                        {bm.project_name} · {bm.source_event} ({bm.overall_score}
                        /100)
                      </span>
                    ))}
                  </div>
                )}
            </div>

            {/* Checklist + Hook 15s */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
              <div className="space-y-2.5">
                <h3 className="text-[12px] font-medium uppercase tracking-wider text-[#6E6E73]">
                  Rúbrica
                </h3>
                <ul className="space-y-2.5">
                  {activeEval.rubric_checks.map((item, idx) => (
                    <li
                      key={`${item.criterion}-${idx}`}
                      className="flex items-start gap-2.5 text-[13px]"
                    >
                      <span
                        className={`mt-0.5 font-mono text-[12px] font-bold ${
                          item.covered ? "text-[#188038]" : "text-[#D93025]"
                        }`}
                      >
                        {item.covered ? "✓" : "×"}
                      </span>
                      <div>
                        <div className="font-medium text-[#111111]">
                          {item.criterion}
                        </div>
                        {item.note && (
                          <p className="text-[12px] text-[#6E6E73] leading-snug">
                            {item.note}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-[#E5E5E7] bg-[#FBFBFA] p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12px] font-medium uppercase tracking-wider text-[#6E6E73]">
                      Hook sugerido (15s)
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyHook(activeEval.compressed_hook_15s)
                      }
                      className="text-[12px] font-medium text-[#111111] hover:underline cursor-pointer"
                    >
                      {copiedHook ? "Copiado" : "Copiar"}
                    </button>
                  </div>
                  <p className="text-[14px] leading-relaxed text-[#111111]">
                    “{activeEval.compressed_hook_15s}”
                  </p>
                </div>
                <p className="text-[11px] text-[#8E8E93]">
                  Úsalo para entrar a la demo antes del segundo 20.
                </p>
              </div>
            </div>

            {/* 2 Preguntas del jurado (lista limpia con divisores) */}
            <div className="space-y-2 pt-1">
              <h3 className="text-[12px] font-medium uppercase tracking-wider text-[#6E6E73]">
                Preguntas probables del jurado
              </h3>
              <div className="divide-y divide-[#ECECEF] border-t border-[#ECECEF]">
                {activeEval.judge_questions.map((q, idx) => (
                  <div key={`${q.persona}-${idx}`} className="py-3 space-y-1">
                    <div className="text-[11px] font-medium text-[#6E6E73]">
                      {q.persona}
                    </div>
                    <p className="text-[14px] font-medium text-[#111111]">
                      {q.question}
                    </p>
                    <p className="text-[12px] text-[#52525B]">{q.tip}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* 5. HISTORIAL DE INTENTOS (Tabla minimalista) */}
        {attempts.length > 0 && (
          <section className="rounded-2xl border border-[#E5E5E7] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[#111111]">
                Historial de intentos ({attempts.length})
              </span>
              {attempts.length >= 2 && (
                <span className="font-mono text-[#188038]">
                  Delta:{" "}
                  {attempts[attempts.length - 1].overall_score -
                    attempts[0].overall_score >=
                  0
                    ? `+${
                        attempts[attempts.length - 1].overall_score -
                        attempts[0].overall_score
                      }`
                    : attempts[attempts.length - 1].overall_score -
                      attempts[0].overall_score}{" "}
                  pts
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#ECECEF] text-[11px] font-medium text-[#8E8E93]">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 px-3">Puntaje</th>
                    <th className="py-2 px-3">Duración</th>
                    <th className="py-2 px-3">WPM</th>
                    <th className="py-2 pl-3">Corte</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F2F7] font-mono">
                  {attempts.map((att, idx) => {
                    const prev = idx > 0 ? attempts[idx - 1] : null;
                    const d = prev
                      ? att.overall_score - prev.overall_score
                      : null;
                    const selected = activeAttempt?.id === att.id;
                    return (
                      <tr
                        key={att.id}
                        onClick={() => setSelectedAttemptId(att.id)}
                        className={`cursor-pointer transition-colors ${
                          selected ? "bg-[#F7F6F3]" : "hover:bg-[#FBFBFA]"
                        }`}
                      >
                        <td className="py-2.5 pr-3 text-[#6E6E73]">
                          #{att.attempt_number}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`font-semibold ${scoreTone(
                              att.overall_score
                            )}`}
                          >
                            {att.overall_score}
                          </span>
                          {d !== null && (
                            <span
                              className={`ml-2 text-[11px] ${
                                d >= 0 ? "text-[#188038]" : "text-[#D93025]"
                              }`}
                            >
                              {d >= 0 ? `+${d}` : d}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[#2F3437]">
                          {formatDurationShort(att.duration_seconds)}
                        </td>
                        <td className="py-2.5 px-3 text-[#2F3437]">
                          {att.wpm}
                        </td>
                        <td className="py-2.5 pl-3 font-sans text-[12px]">
                          {att.was_cut_off ? (
                            <span className="text-[#D93025]">Sí</span>
                          ) : (
                            <span className="text-[#6E6E73]">No</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
