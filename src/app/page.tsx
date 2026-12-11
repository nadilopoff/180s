"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Award,
  Check,
  Clock,
  Copy,
  Database,
  Gauge,
  History,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import { HorizonGlow, SaasButton } from "@/components/ui/saas-shell";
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
type StudioTab = "studio" | "verdict" | "history";

const LOCAL_SESSION_STORAGE_KEY = "180s_active_session_id";
const TARGET_OPTIONS: Array<{ value: TargetSeconds; label: string }> = [
  { value: 90, label: "90s" },
  { value: 120, label: "120s" },
  { value: 180, label: "180s" },
];

const PHASE_VISUALS = [
  {
    id: "hook",
    bar: "bg-sky-400",
    text: "text-sky-400",
    dot: "bg-sky-400",
  },
  {
    id: "demo",
    bar: "bg-emerald-400",
    text: "text-emerald-400",
    dot: "bg-emerald-400",
  },
  {
    id: "arch",
    bar: "bg-violet-400",
    text: "text-violet-400",
    dot: "bg-violet-400",
  },
  {
    id: "close",
    bar: "bg-amber-400",
    text: "text-amber-400",
    dot: "bg-amber-400",
  },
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
  if (score >= 82) return "text-emerald-400";
  if (score >= 68) return "text-amber-400";
  return "text-[#FF453A]";
}

function scoreBarTone(score: number): string {
  if (score >= 82) return "bg-emerald-400";
  if (score >= 68) return "bg-amber-400";
  return "bg-[#FF453A]";
}

export default function HomePage() {
  // Navegación del estudio
  const [activeTab, setActiveTab] = useState<StudioTab>("studio");

  // Configuración de sesión
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<HackathonPresetId>("supabase-90m");
  const [targetSeconds, setTargetSeconds] = useState<TargetSeconds>(180);
  const [rubricText, setRubricText] = useState(
    HACKATHON_PRESETS["supabase-90m"].rubricText
  );
  const [showRubric, setShowRubric] = useState(false);

  // Supabase Anonymous Auth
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

  // Refs estables
  const studioSectionRef = useRef<HTMLDivElement>(null);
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

  // Refs de Gemini Audio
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

  const scrollToStudio = useCallback((tab?: StudioTab) => {
    if (tab) setActiveTab(tab);
    studioSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, []);

  // Alerta sonora Web Audio API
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
        // ignore
      }
    },
    []
  );

  // Permiso explícito de micrófono
  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicNotice(
        "Este navegador no expone micrófono aquí. Usa HTTPS o escribe directo."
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

  // Bootstrap: Web Speech support + Mic permission check + Supabase Anonymous Auth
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

  // Enviar segmento de audio a Gemini (/api/transcribe)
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

  // Detener grabación Gemini Audio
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

  // Iniciar grabación Gemini Audio (4.5s segmentos limpios + AnalyserNode)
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
            waveLevelRef.current = Math.min(1, (sum / bins.length / 255) * 3.2);
            geminiMeterRafRef.current = requestAnimationFrame(sample);
          };
          geminiMeterRafRef.current = requestAnimationFrame(sample);
        }
      } catch {
        // ignore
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
            pendingTranscriptionsRef.current.push(
              transcribeAudioBlobWithGemini(blob)
            );
          }
        };

        geminiRecorderRef.current = recorder;
        recorder.start();
      };

      startSlice();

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

  // Detener Web Speech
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

  // Iniciar Web Speech sincrónicamente (sin contención de audio en Windows)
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

      if (speechPulseTimerRef.current) {
        clearInterval(speechPulseTimerRef.current);
      }
      speechPulseTimerRef.current = setInterval(() => {
        if (!isRunningRef.current) {
          waveLevelRef.current = 0;
          return;
        }
        waveLevelRef.current = speechSpeakingRef.current
          ? 0.28 + Math.random() * 0.58
          : 0.04 + Math.random() * 0.07;
      }, 90);

      const launch = () => {
        if (!isRunningRef.current || speechFatalRef.current) return;

        const recognition = new SpeechRec();
        recognition.lang = speechLang;
        recognition.continuous = true;
        recognition.interimResults = true;
        sessionFinalRef.current = "";

        recognition.onsoundstart = () => setMicPermission("granted");
        recognition.onspeechstart = () => {
          speechSpeakingRef.current = true;
          setMicPermission("granted");
        };
        recognition.onspeechend = () => {
          speechSpeakingRef.current = false;
        };

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          speechSpeakingRef.current = true;
          setMicPermission("granted");

          let finalChunk = "";
          let interimChunk = "";
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = res[0]?.transcript ?? "";
            if (res.isFinal) finalChunk += `${piece} `;
            else interimChunk += `${piece} `;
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
            speechFatalRef.current = true;
            stopWebSpeech();
            setTranscriptionMode("gemini-audio");
            setMicNotice("Cambiado automáticamente a Gemini Audio.");
            void startGeminiAudioRecording();
          }
        };

        recognition.onend = () => {
          speechSpeakingRef.current = false;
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
              // ignore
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
        setActiveTab("verdict");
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

  // Detener intento
  const stopAttempt = useCallback(
    async (triggeredByCutoff: boolean) => {
      isRunningRef.current = false;
      setIsRunning(false);

      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }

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

      if (triggeredByCutoff) playTone(260, 220, 2);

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
            ? "Corte en 00:00.0 sin voz detectada. Prueba cambiar a 'Gemini Audio' o cargar un ejemplo."
            : "No se captó suficiente voz (< 5 palabras). Si tu navegador bloquea el dictado, usa 'Gemini Audio'."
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

  // Iniciar intento (sincrónico para gesto de usuario)
  const startAttempt = useCallback(() => {
    setActiveTab("studio");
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
    setActiveTab("studio");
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

  const handleLoadSample = (shouldScroll = false) => {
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
    setActiveTab("studio");
    if (shouldScroll) scrollToStudio("studio");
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

  // Telemetría y fases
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

  const activePhaseIndex = useMemo(() => {
    const idx = PITCH_PHASES.findIndex(
      (p, i) =>
        progressPct >= p.startPct &&
        (progressPct < p.endPct || i === PITCH_PHASES.length - 1)
    );
    return idx >= 0 ? idx : 0;
  }, [progressPct]);

  const activePhase = PITCH_PHASES[activePhaseIndex];
  const activePhaseVisual = PHASE_VISUALS[activePhaseIndex] ?? PHASE_VISUALS[0];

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
      ? "text-[#FF453A]"
      : isRunning && remainingSeconds <= 30
        ? "text-amber-400"
        : "text-white";

  const judgeAccent = (role: string) => {
    if (role.toLowerCase().includes("supabase")) {
      return {
        border: "border-emerald-500/25",
        badge: "bg-emerald-500/15 text-emerald-300",
      };
    }
    if (role.toLowerCase().includes("técnico")) {
      return {
        border: "border-violet-500/25",
        badge: "bg-violet-500/15 text-violet-300",
      };
    }
    return {
      border: "border-sky-500/25",
      badge: "bg-sky-500/15 text-sky-300",
    };
  };

  return (
    <div className="min-h-screen bg-black text-[#F5F5F7]">
      {/* 1. FIXED FROSTED NAVBAR (21st.dev saa-s-template) */}
      <header className="fixed top-0 inset-x-0 z-50 border-b border-white/[0.08] bg-black/80 backdrop-blur-md">
        <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight text-white"
          >
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 via-sky-400 to-violet-400 text-[12px] font-black text-black">
              180
            </span>
            <span>
              180<span className="text-emerald-400">s</span>
            </span>
          </a>

          <div className="hidden md:flex items-center gap-7">
            <button
              type="button"
              onClick={() => scrollToStudio("studio")}
              className={`text-sm transition-colors cursor-pointer ${
                activeTab === "studio"
                  ? "text-white font-medium"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Estudio
            </button>
            <button
              type="button"
              onClick={() => scrollToStudio("verdict")}
              className={`text-sm transition-colors cursor-pointer ${
                activeTab === "verdict"
                  ? "text-white font-medium"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Veredicto
            </button>
            <button
              type="button"
              onClick={() => scrollToStudio("history")}
              className={`text-sm transition-colors cursor-pointer ${
                activeTab === "history"
                  ? "text-white font-medium"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Historial{attempts.length > 0 ? ` (${attempts.length})` : ""}
            </button>
          </div>

          <div className="flex items-center gap-3">
            {authReady && (
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Supabase RLS
              </span>
            )}
            <SaasButton
              type="button"
              variant="default"
              size="sm"
              onClick={() => scrollToStudio("studio")}
            >
              Empezar
            </SaasButton>
          </div>
        </nav>
      </header>

      {/* 2. HERO + FLOATING DASHBOARD STUDIO (21st.dev saa-s-template) */}
      <main
        id="top"
        className="relative flex flex-col items-center px-4 sm:px-6 pt-24 sm:pt-28 pb-24 animate-fade-in"
      >
        {/* Announcement pill */}
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-3.5 py-1.5 backdrop-blur-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="text-xs text-zinc-300">
            Supabase Builder Day · pgvector + Gemini 3.5 Flash
          </span>
        </div>

        {/* Gradient headline */}
        <h1
          className="max-w-3xl text-center text-4xl sm:text-5xl md:text-6xl font-medium leading-[1.08] tracking-[-0.045em] mb-5"
          style={{
            background:
              "linear-gradient(to bottom, #ffffff 30%, rgba(255,255,255,0.62) 100%)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
          }}
        >
          No dejes que el reloj corte tu mejor demo.
        </h1>

        <p className="max-w-xl text-center text-sm sm:text-base text-zinc-400 leading-relaxed mb-8">
          Entrena tu pitch bajo corte real en{" "}
          <span className="font-mono text-zinc-200">00:00.0</span>, con dictado
          en vivo y calibración contra ganadores de Platanus, Supabase y YC.
        </p>

        {/* Hero CTAs */}
        <div className="relative z-10 mb-14 flex flex-wrap items-center justify-center gap-3">
          <SaasButton
            type="button"
            variant="gradient"
            size="lg"
            onClick={() => scrollToStudio("studio")}
          >
            Iniciar intento
            <ArrowRight className="h-4 w-4" />
          </SaasButton>

          <SaasButton
            type="button"
            variant="secondary"
            size="lg"
            onClick={() => handleLoadSample(true)}
          >
            Probar con ejemplo
          </SaasButton>
        </div>

        {/* 3. FLOATING ILLUMINATED STUDIO WINDOW */}
        <div
          id="studio"
          ref={studioSectionRef}
          className="relative w-full max-w-5xl scroll-mt-24"
        >
          <HorizonGlow />

          <div className="relative z-10 overflow-hidden rounded-2xl border border-white/[0.11] bg-[#0B0B0E] shadow-[0_28px_90px_rgba(0,0,0,0.9)]">
            {/* Barra de ventana estilo macOS / SaaS Studio */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0F0F13] px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]/80" />
                </div>
                <span className="text-xs font-medium text-zinc-400">
                  180s Studio ·{" "}
                  <span className="text-zinc-200">
                    {HACKATHON_PRESETS[presetId].label}
                  </span>
                </span>
              </div>

              {/* 21st.dev SegmentedControl (duración) */}
              <div className="flex items-center gap-2.5">
                <SegmentedControl
                  options={TARGET_OPTIONS}
                  value={targetSeconds}
                  onChange={handleTargetChange}
                  disabled={isRunning}
                  variant="dark"
                />
              </div>
            </div>

            {/* Cuerpo de 2 paneles: Sidebar + Workspace */}
            <div className="grid grid-cols-1 md:grid-cols-12">
              {/* SIDEBAR IZQUIERDO */}
              <aside className="md:col-span-3 border-b md:border-b-0 md:border-r border-white/[0.08] bg-[#0E0E12] p-4 flex flex-col justify-between gap-5">
                {/* Navegación de vistas */}
                <div className="space-y-1.5">
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Flujo
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab("studio")}
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                      activeTab === "studio"
                        ? "bg-white/[0.09] text-white"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Mic
                        className={`h-4 w-4 ${
                          isRunning ? "text-[#FF453A]" : "text-emerald-400"
                        }`}
                      />
                      Estudio
                    </span>
                    {isRunning && (
                      <span className="h-2 w-2 rounded-full bg-[#FF453A] animate-pulse" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("verdict")}
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                      activeTab === "verdict"
                        ? "bg-white/[0.09] text-white"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Sparkles className="h-4 w-4 text-sky-400" />
                      Veredicto
                    </span>
                    {activeAttempt && (
                      <span
                        className={`rounded-md bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] font-semibold ${scoreTone(
                          activeAttempt.overall_score
                        )}`}
                      >
                        {activeAttempt.overall_score}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("history")}
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                      activeTab === "history"
                        ? "bg-white/[0.09] text-white"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <History className="h-4 w-4 text-violet-400" />
                      Historial
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      {attempts.length}
                    </span>
                  </button>
                </div>

                {/* Ajustes rápidos */}
                <div className="space-y-3 border-t border-white/[0.07] pt-4">
                  <div className="space-y-1.5">
                    <label className="block px-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Rúbrica
                    </label>
                    <select
                      aria-label="Rúbrica de evaluación"
                      value={presetId}
                      disabled={isRunning}
                      onChange={(e) =>
                        handlePresetChange(e.target.value as HackathonPresetId)
                      }
                      className="w-full rounded-lg border border-white/[0.1] bg-[#16161C] px-2.5 py-2 text-xs text-zinc-200 focus:border-emerald-400/60 focus:outline-none disabled:opacity-50"
                    >
                      {(
                        Object.keys(HACKATHON_PRESETS) as HackathonPresetId[]
                      ).map((id) => (
                        <option key={id} value={id} className="bg-[#16161C]">
                          {HACKATHON_PRESETS[id].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        setSpeechLang((l) =>
                          l === "es-ES" ? "en-US" : "es-ES"
                        )
                      }
                      className="rounded-lg border border-white/[0.09] bg-white/[0.03] px-2 py-1.5 font-mono text-[11px] text-zinc-300 hover:bg-white/[0.07] disabled:opacity-40 cursor-pointer"
                    >
                      Idioma: {speechLang === "es-ES" ? "ES" : "EN"}
                    </button>

                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/[0.09] bg-white/[0.03] px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.07] cursor-pointer"
                    >
                      {muted ? (
                        <VolumeX className="h-3.5 w-3.5 text-zinc-500" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      {muted ? "Mute" : "Audio"}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      setTranscriptionMode((m) =>
                        m === "webspeech" ? "gemini-audio" : "webspeech"
                      )
                    }
                    className="w-full rounded-lg border border-white/[0.09] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.07] disabled:opacity-40 cursor-pointer text-left flex items-center justify-between"
                    title="Alternar motor de transcripción"
                  >
                    <span className="text-zinc-500">Voz</span>
                    <span className="font-medium text-sky-300">
                      {transcriptionMode === "webspeech"
                        ? "Dictado vivo"
                        : "Gemini Audio"}
                    </span>
                  </button>

                  {attempts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleNewSession()}
                      disabled={isRunning || isEvaluating}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Nueva sesión
                    </button>
                  )}
                </div>
              </aside>

              {/* WORKSPACE PRINCIPAL */}
              <div className="md:col-span-9 p-5 sm:p-6 space-y-5">
                {/* 4 TARJETAS KPI CON COLOR (estilo saa-s-template) */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* KPI 1: Fase actual (Sky) */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#121216] p-3.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-500">Fase</div>
                      <div
                        className={`mt-1 text-sm font-semibold truncate ${activePhaseVisual.text}`}
                      >
                        {activePhase.shortLabel}
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500 font-mono">
                        {Math.round(progressPct)}% del reloj
                      </div>
                    </div>
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-500/25 bg-sky-500/15 text-sky-400">
                      <Clock className="h-4 w-4" />
                    </span>
                  </div>

                  {/* KPI 2: Ritmo WPM (Emerald) */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#121216] p-3.5 flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-zinc-500">Ritmo</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-white leading-tight">
                        {liveTelemetry.wpm}{" "}
                        <span className="text-[11px] font-normal text-zinc-500">
                          wpm
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-emerald-400/90">
                        130–165 ideal
                      </div>
                    </div>
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/15 text-emerald-400">
                      <Gauge className="h-4 w-4" />
                    </span>
                  </div>

                  {/* KPI 3: Muletillas (Violet) */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#121216] p-3.5 flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-zinc-500">Muletillas</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-white leading-tight">
                        {liveTelemetry.fillerStats.total}
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500 font-mono">
                        {liveTelemetry.wordCount} palabras
                      </div>
                    </div>
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-violet-500/25 bg-violet-500/15 text-violet-400">
                      <Mic className="h-4 w-4" />
                    </span>
                  </div>

                  {/* KPI 4: Score / Delta (Amber) */}
                  <button
                    type="button"
                    onClick={() => activeAttempt && setActiveTab("verdict")}
                    className="rounded-xl border border-white/[0.08] bg-[#121216] p-3.5 flex items-start justify-between gap-2 text-left hover:border-white/[0.15] transition-colors cursor-pointer"
                  >
                    <div>
                      <div className="text-[11px] text-zinc-500">Score</div>
                      <div
                        className={`mt-1 font-mono text-lg font-semibold leading-tight ${
                          activeAttempt
                            ? scoreTone(activeAttempt.overall_score)
                            : "text-zinc-500"
                        }`}
                      >
                        {activeAttempt ? `${activeAttempt.overall_score}` : "—"}
                        {activeAttempt && (
                          <span className="text-[11px] font-normal text-zinc-500">
                            /100
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono">
                        {scoreDelta !== null ? (
                          <span
                            className={
                              scoreDelta >= 0
                                ? "text-emerald-400"
                                : "text-[#FF453A]"
                            }
                          >
                            {scoreDelta >= 0 ? `+${scoreDelta}` : scoreDelta}{" "}
                            pts
                          </span>
                        ) : (
                          <span className="text-zinc-500">pgvector</span>
                        )}
                      </div>
                    </div>
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/25 bg-amber-500/15 text-amber-400">
                      <Award className="h-4 w-4" />
                    </span>
                  </button>
                </div>

                {/* ERROR / LOADING COMPACTO */}
                {evalError && (
                  <div className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-4 py-3 text-xs text-rose-200">
                    {evalError}
                  </div>
                )}

                {isEvaluating && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3.5 flex items-center gap-3 text-sm text-emerald-200">
                    <Sparkles className="h-4 w-4 text-emerald-400 animate-spin shrink-0" />
                    <span>
                      Calibrando contra Supabase pgvector y evaluando con 3
                      jurados en Gemini 3.5 Flash...
                    </span>
                  </div>
                )}

                {/* ============ VISTA 1: ESTUDIO ============ */}
                {activeTab === "studio" && (
                  <div className="space-y-4">
                    {/* Reloj + Barra de 4 fases a color */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-5 sm:p-6 space-y-5">
                      <div className="text-center">
                        <div
                          className={`font-mono text-6xl sm:text-7xl font-semibold leading-none tracking-[-0.04em] tabular-nums transition-colors ${clockColor}`}
                        >
                          {formatClock(remainingSeconds)}
                        </div>
                        <p className="mt-2 text-xs text-zinc-400">
                          {wasCutOff ? (
                            <span className="text-[#FF453A] font-medium">
                              Corte automático en 00:00.0
                            </span>
                          ) : isRunning ? (
                            <span>
                              Bloque actual:{" "}
                              <strong className={activePhaseVisual.text}>
                                {activePhase.label}
                              </strong>
                            </span>
                          ) : (
                            "Pulsa Iniciar y presenta tu pitch — se corta automáticamente en cero"
                          )}
                        </p>
                      </div>

                      {/* Barra de fases con 4 colores semánticos */}
                      <div className="space-y-2">
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
                          {PITCH_PHASES.map((phase, idx) => {
                            const widthPct = phase.endPct - phase.startPct;
                            const fill = Math.max(
                              0,
                              Math.min(
                                100,
                                ((progressPct - phase.startPct) / widthPct) *
                                  100
                              )
                            );
                            const visual = PHASE_VISUALS[idx] ?? PHASE_VISUALS[0];
                            return (
                              <div
                                key={phase.id}
                                style={{ width: `${widthPct}%` }}
                                className="h-full border-r border-[#111115] last:border-r-0"
                              >
                                <div
                                  style={{ width: `${fill}%` }}
                                  className={`h-full transition-all duration-75 ${visual.bar}`}
                                />
                              </div>
                            );
                          })}
                        </div>

                        <div className="grid grid-cols-4 text-center text-[11px]">
                          {PITCH_PHASES.map((phase, idx) => {
                            const visual = PHASE_VISUALS[idx] ?? PHASE_VISUALS[0];
                            const isCurrent =
                              (isRunning || elapsedSeconds > 0) &&
                              activePhase.id === phase.id;
                            return (
                              <span
                                key={phase.id}
                                className={`inline-flex items-center justify-center gap-1.5 ${
                                  isCurrent
                                    ? `${visual.text} font-medium`
                                    : "text-zinc-500"
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${visual.dot} ${
                                    isCurrent ? "opacity-100" : "opacity-35"
                                  }`}
                                />
                                {phase.shortLabel}
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Cápsula de grabación 21st.dev Waveform */}
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 rounded-xl border border-white/[0.09] bg-[#17171D] px-3.5 py-3">
                        {!isRunning ? (
                          <SaasButton
                            type="button"
                            variant="gradient"
                            size="sm"
                            onClick={startAttempt}
                            disabled={isEvaluating}
                            className="shrink-0"
                          >
                            <span className="h-2 w-2 rounded-full bg-emerald-500" />
                            Iniciar
                          </SaasButton>
                        ) : (
                          <SaasButton
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={() => void stopAttempt(false)}
                            className="shrink-0"
                          >
                            <span className="h-2 w-2 rounded-[2px] bg-white" />
                            Detener y evaluar
                          </SaasButton>
                        )}

                        <div className="min-w-[140px] flex-1">
                          <Waveform
                            variant="bars"
                            active={isRunning}
                            level={() => waveLevelRef.current}
                            barWidth={2.5}
                            gap={2.5}
                            idleColor="rgba(255,255,255,0.16)"
                            className="h-8 text-emerald-400"
                          />
                        </div>

                        {micPermission !== "granted" && !isRunning && (
                          <button
                            type="button"
                            onClick={() => void requestMicPermission()}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                          >
                            <MicOff className="h-3.5 w-3.5" />
                            Permitir mic
                          </button>
                        )}
                      </div>

                      {(micNotice || isTranscribingChunk) && (
                        <p className="text-xs text-sky-300/90 text-center">
                          {isTranscribingChunk
                            ? "Transcribiendo segmento de audio con Gemini..."
                            : micNotice}
                        </p>
                      )}
                    </div>

                    {/* Transcripción en vivo */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-4 space-y-3">
                      <div className="flex items-center justify-between text-xs text-zinc-400">
                        <span className="font-medium text-zinc-200 flex items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isRunning
                                ? "bg-emerald-400 animate-ping"
                                : "bg-zinc-600"
                            }`}
                          />
                          {isRunning
                            ? "Transcribiendo en vivo"
                            : "Transcripción (editable)"}
                        </span>

                        <div className="flex items-center gap-3 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setShowRubric((v) => !v)}
                            className="text-zinc-400 hover:text-white cursor-pointer"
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
                            className="text-zinc-400 hover:text-white disabled:opacity-40 cursor-pointer"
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
                          className="w-full rounded-xl border border-white/[0.1] bg-black/50 p-3 font-mono text-xs text-zinc-300 focus:border-emerald-400/50 focus:outline-none"
                        />
                      )}

                      <textarea
                        value={transcript}
                        onChange={(e) => {
                          setTranscript(e.target.value);
                          transcriptRef.current = e.target.value;
                        }}
                        placeholder="Tu voz aparecerá aquí al hablar. También puedes pegar un guion o cargar un ejemplo para probar el veredicto al instante..."
                        rows={4}
                        className="w-full resize-y border-0 bg-transparent p-0 text-[14px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                      />

                      {interimTranscript && (
                        <p className="text-[13px] text-sky-300/80 italic">
                          {interimTranscript}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                        <button
                          type="button"
                          disabled={isRunning || isEvaluating}
                          onClick={() => handleLoadSample(false)}
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.08] disabled:opacity-40 cursor-pointer"
                        >
                          Cargar ejemplo ({sampleToggle === 0 ? "Intento 1" : "Intento 2"})
                        </button>

                        <SaasButton
                          type="button"
                          variant="gradient"
                          size="sm"
                          disabled={
                            isRunning ||
                            isEvaluating ||
                            liveTelemetry.wordCount < 5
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
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Evaluar ahora
                        </SaasButton>
                      </div>
                    </div>
                  </div>
                )}

                {/* ============ VISTA 2: VEREDICTO ============ */}
                {activeTab === "verdict" && (
                  <div className="space-y-4">
                    {!activeAttempt || !activeEval ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-8 text-center space-y-3">
                        <p className="text-sm text-zinc-300">
                          Aún no hay evaluaciones en esta sesión.
                        </p>
                        <div className="flex justify-center gap-2">
                          <SaasButton
                            variant="gradient"
                            size="sm"
                            onClick={() => setActiveTab("studio")}
                          >
                            Ir al Estudio
                          </SaasButton>
                          <SaasButton
                            variant="secondary"
                            size="sm"
                            onClick={() => handleLoadSample(false)}
                          >
                            Cargar ejemplo
                          </SaasButton>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Score + Cut-off + Next Attempt */}
                        <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-5 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-4">
                            <div>
                              <div className="text-xs text-zinc-400">
                                Intento #{activeAttempt.attempt_number} ·{" "}
                                {formatDurationShort(
                                  activeAttempt.duration_seconds
                                )}{" "}
                                · {activeAttempt.wpm} wpm ·{" "}
                                {activeEval.model_used}
                              </div>
                              <div className="mt-1 flex items-baseline gap-2.5">
                                <span
                                  className={`font-mono text-5xl font-semibold tracking-tight tabular-nums ${scoreTone(
                                    activeAttempt.overall_score
                                  )}`}
                                >
                                  {activeAttempt.overall_score}
                                </span>
                                <span className="font-mono text-base text-zinc-500">
                                  / 100
                                </span>
                                {scoreDelta !== null && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                                      scoreDelta >= 0
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : "bg-[#FF453A]/15 text-[#FF453A]"
                                    }`}
                                  >
                                    <TrendingUp className="h-3 w-3" />
                                    {scoreDelta >= 0
                                      ? `+${scoreDelta}`
                                      : scoreDelta}{" "}
                                    pts
                                  </span>
                                )}
                              </div>
                            </div>

                            <SaasButton
                              type="button"
                              variant="gradient"
                              size="sm"
                              onClick={() => setActiveTab("studio")}
                            >
                              Practicar Intento #{attempts.length + 1}
                              <ArrowRight className="h-3.5 w-3.5" />
                            </SaasButton>
                          </div>

                          <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
                            <div
                              style={{
                                width: `${activeAttempt.overall_score}%`,
                              }}
                              className={`h-full transition-all duration-500 ${scoreBarTone(
                                activeAttempt.overall_score
                              )}`}
                            />
                          </div>

                          <p
                            className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                              activeAttempt.was_cut_off
                                ? "border-[#FF453A]/35 bg-[#FF453A]/10 text-rose-200"
                                : "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
                            }`}
                          >
                            {activeEval.cut_off_analysis}
                          </p>
                        </div>

                        {/* 3 Jurados con acentos de color */}
                        {activeEval.panel_judges &&
                          activeEval.panel_judges.length > 0 && (
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                              {activeEval.panel_judges.map((j, i) => {
                                const style = judgeAccent(j.role);
                                return (
                                  <div
                                    key={`${j.role}-${i}`}
                                    className={`rounded-xl border ${style.border} bg-[#111115] p-4 space-y-2`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${style.badge}`}
                                      >
                                        {j.role}
                                      </span>
                                      <span
                                        className={`font-mono text-xl font-semibold tabular-nums ${scoreTone(
                                          j.score
                                        )}`}
                                      >
                                        {j.score}
                                      </span>
                                    </div>
                                    <p className="text-xs leading-relaxed text-zinc-300">
                                      {j.verdict}
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                        {/* Benchmarks Supabase pgvector */}
                        <div className="rounded-xl border border-emerald-500/25 bg-[#111115] p-4 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                              <Database className="h-3.5 w-3.5" />
                              Comparado vía Supabase pgvector
                            </span>
                            <span className="font-mono text-[11px] text-zinc-400">
                              {activeEval.benchmark_comparison.closest_reference}
                            </span>
                          </div>
                          <p className="text-xs sm:text-sm leading-relaxed text-zinc-200">
                            {activeEval.benchmark_comparison.pacing_verdict}
                          </p>
                          {activeEval.matched_benchmarks &&
                            activeEval.matched_benchmarks.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {activeEval.matched_benchmarks.map((bm) => (
                                  <span
                                    key={bm.id}
                                    className="rounded-full border border-white/[0.09] bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-zinc-300"
                                  >
                                    {bm.project_name} · {bm.source_event} (
                                    {bm.overall_score}/100)
                                  </span>
                                ))}
                              </div>
                            )}
                        </div>

                        {/* Rúbrica + Hook 15s */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-4 space-y-2.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                              Checklist de rúbrica
                            </h3>
                            <ul className="space-y-2">
                              {activeEval.rubric_checks.map((item, idx) => (
                                <li
                                  key={`${item.criterion}-${idx}`}
                                  className="flex items-start gap-2 text-xs"
                                >
                                  <span
                                    className={`font-mono font-bold mt-0.5 ${
                                      item.covered
                                        ? "text-emerald-400"
                                        : "text-[#FF453A]"
                                    }`}
                                  >
                                    {item.covered ? "✓" : "×"}
                                  </span>
                                  <div>
                                    <div className="font-medium text-zinc-100">
                                      {item.criterion}
                                    </div>
                                    {item.note && (
                                      <p className="text-zinc-400">
                                        {item.note}
                                      </p>
                                    )}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                                  Hook sugerido (15s)
                                </h3>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyHook(
                                      activeEval.compressed_hook_15s
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-black/40 px-2 py-1 text-[11px] text-zinc-200 hover:bg-black/70 cursor-pointer"
                                >
                                  {copiedHook ? (
                                    <>
                                      <Check className="h-3 w-3 text-emerald-400" />
                                      Copiado
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      Copiar
                                    </>
                                  )}
                                </button>
                              </div>
                              <p className="text-sm leading-relaxed text-zinc-100 italic">
                                “{activeEval.compressed_hook_15s}”
                              </p>
                            </div>
                            <p className="text-[11px] text-amber-200/70">
                              Recorta la introducción para llegar a tu demo
                              antes del segundo 20.
                            </p>
                          </div>
                        </div>

                        {/* 2 Preguntas del jurado */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {activeEval.judge_questions.map((q, idx) => (
                            <div
                              key={`${q.persona}-${idx}`}
                              className="rounded-xl border border-white/[0.08] bg-[#111115] p-4 space-y-1.5"
                            >
                              <span
                                className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                  q.persona === "Sponsor Supabase"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-violet-500/15 text-violet-300"
                                }`}
                              >
                                {q.persona}
                              </span>
                              <p className="text-sm font-medium text-white">
                                “{q.question}”
                              </p>
                              <p className="text-xs text-zinc-400">{q.tip}</p>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* ============ VISTA 3: HISTORIAL ============ */}
                {activeTab === "history" && (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-5 space-y-4">
                    {attempts.length === 0 ? (
                      <div className="py-6 text-center space-y-3">
                        <p className="text-sm text-zinc-400">
                          Aún no registras intentos en esta sesión.
                        </p>
                        <SaasButton
                          variant="gradient"
                          size="sm"
                          onClick={() => setActiveTab("studio")}
                        >
                          Hacer Intento #1
                        </SaasButton>
                      </div>
                    ) : (
                      <>
                        {/* Barras de progreso */}
                        <div className="flex items-end gap-2.5 h-24 rounded-xl border border-white/[0.06] bg-black/40 px-4 pt-3 pb-2">
                          {attempts.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() => {
                                setSelectedAttemptId(att.id);
                                setActiveTab("verdict");
                              }}
                              className="flex-1 flex flex-col items-center justify-end gap-1 h-full group cursor-pointer"
                            >
                              <span className="font-mono text-[11px] font-semibold text-zinc-200">
                                {att.overall_score}
                              </span>
                              <div className="w-full max-w-[44px] flex-1 flex items-end">
                                <div
                                  style={{
                                    height: `${Math.max(
                                      14,
                                      att.overall_score
                                    )}%`,
                                  }}
                                  className={`w-full rounded-t-md opacity-80 group-hover:opacity-100 transition-opacity ${scoreBarTone(
                                    att.overall_score
                                  )}`}
                                />
                              </div>
                              <span className="font-mono text-[10px] text-zinc-500">
                                #{att.attempt_number}
                              </span>
                            </button>
                          ))}
                        </div>

                        {/* Tabla interactiva */}
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                                <th className="py-2 pr-3">#</th>
                                <th className="py-2 px-3">Score</th>
                                <th className="py-2 px-3">Tiempo</th>
                                <th className="py-2 px-3">WPM</th>
                                <th className="py-2 pl-3">Corte</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.05] font-mono">
                              {attempts.map((att, idx) => {
                                const prev = idx > 0 ? attempts[idx - 1] : null;
                                const d = prev
                                  ? att.overall_score - prev.overall_score
                                  : null;
                                return (
                                  <tr
                                    key={att.id}
                                    onClick={() => {
                                      setSelectedAttemptId(att.id);
                                      setActiveTab("verdict");
                                    }}
                                    className="cursor-pointer hover:bg-white/[0.04] transition-colors"
                                  >
                                    <td className="py-2.5 pr-3 text-zinc-400">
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
                                            d >= 0
                                              ? "text-emerald-400"
                                              : "text-[#FF453A]"
                                          }`}
                                        >
                                          {d >= 0 ? `+${d}` : d}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-zinc-300">
                                      {formatDurationShort(
                                        att.duration_seconds
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-zinc-300">
                                      {att.wpm}
                                    </td>
                                    <td className="py-2.5 pl-3 font-sans">
                                      {att.was_cut_off ? (
                                        <span className="text-[#FF453A]">
                                          Sí
                                        </span>
                                      ) : (
                                        <span className="text-emerald-400">
                                          No
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
