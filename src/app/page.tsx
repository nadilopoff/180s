"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Copy,
  Cpu,
  Database,
  Flame,
  Gauge,
  MessageSquareWarning,
  Mic,
  MicOff,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
  XCircle,
  Zap,
} from "lucide-react";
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

const LOCAL_SESSION_STORAGE_KEY = "180sec_active_session_id";
const TARGET_OPTIONS: TargetSeconds[] = [90, 120, 180];

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const whole = Math.floor(safe);
  const tenths = Math.floor((safe - whole) * 10);
  return `${String(whole).padStart(3, "0")}.${tenths}`;
}

function formatDurationShort(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m === 0) return `${s}s`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function getScoreColor(score: number): string {
  if (score >= 85) return "text-emerald-400";
  if (score >= 70) return "text-amber-400";
  return "text-rose-400";
}

function getScoreBarColor(score: number): string {
  if (score >= 85) return "bg-emerald-500";
  if (score >= 70) return "bg-amber-500";
  return "bg-rose-500";
}

export default function HomePage() {
  // Configuración de sesión
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState("180s — Pitch Final");
  const [presetId, setPresetId] = useState<HackathonPresetId>("supabase-90m");
  const [targetSeconds, setTargetSeconds] = useState<TargetSeconds>(180);
  const [rubricText, setRubricText] = useState(
    HACKATHON_PRESETS["supabase-90m"].rubricText
  );
  const [showRubricEditor, setShowRubricEditor] = useState(false);

  // Autenticación Supabase Anonymous
  const [authStatus, setAuthStatus] = useState<
    "loading" | "ready" | "unconfigured" | "error"
  >("loading");
  const [userIdShort, setUserIdShort] = useState<string | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  // Estado del cronómetro y cámara de presión
  const [isRunning, setIsRunning] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(180);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [wasCutOff, setWasCutOff] = useState(false);
  const [muted, setMuted] = useState(false);

  // Voz y transcripción
  const [speechLang, setSpeechLang] = useState<"es-ES" | "en-US">("es-ES");
  const [speechSupported, setSpeechSupported] = useState(true);
  const [micPermission, setMicPermission] = useState<
    "checking" | "granted" | "prompt" | "denied" | "unsupported"
  >("checking");
  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");

  // Evaluación e historial
  const [attempts, setAttempts] = useState<PitchAttempt[]>([]);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    null
  );
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalStep, setEvalStep] = useState(0);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evalWarning, setEvalWarning] = useState<string | null>(null);
  const [copiedHook, setCopiedHook] = useState(false);

  // Refs para evitar closures obsoletos en timer y reconocimiento de voz
  const isRunningRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechFatalErrorRef = useRef(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const meterAudioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const baseTranscriptRef = useRef("");
  const finalSpeechRef = useRef("");
  const transcriptRef = useRef("");
  const interimRef = useRef("");
  const mutedRef = useRef(false);
  const beeped30Ref = useRef(false);
  const beeped10Ref = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Mantener refs sincronizadas
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    interimRef.current = interimTranscript;
  }, [interimTranscript]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  // Sonidos sutiles vía Web Audio API (sin archivos externos)
  const playTone = useCallback(
    (freq: number, durationMs: number, count = 1) => {
      if (mutedRef.current || typeof window === "undefined") return;
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new Ctx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }

        for (let i = 0; i < count; i++) {
          const start = ctx.currentTime + i * ((durationMs + 90) / 1000);
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = count > 1 ? "sawtooth" : "sine";
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.08, start);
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
        // Ignorar si el navegador bloquea autoplay de audio
      }
    },
    []
  );

  // Solicitar permiso de micrófono (al ingresar o con 1 clic)
  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setMicPermission("unsupported");
      setMicError(
        "Este navegador no expone micrófono (verifica abrir por HTTPS o localhost)."
      );
      return false;
    }

    try {
      const probeStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      // Soltar tracks de inmediato hasta que el usuario inicie el intento
      probeStream.getTracks().forEach((track) => track.stop());
      setMicPermission("granted");
      setMicError(null);
      return true;
    } catch (err) {
      const name =
        err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermission("denied");
        setMicError(
          "Permiso de micrófono bloqueado. Haz clic en el candado/ajustes junto a la URL, permite el micrófono y recarga."
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setMicPermission("unsupported");
        setMicError(
          "No se detectó ningún micrófono conectado en este dispositivo."
        );
      } else {
        setMicPermission("prompt");
      }
      return false;
    }
  }, []);

  // Solicitar permiso proactivamente al ingresar a la página
  useEffect(() => {
    let active = true;
    let permStatus: PermissionStatus | null = null;

    async function checkAndPromptMic() {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        if (active) setMicPermission("unsupported");
        return;
      }

      if (navigator.permissions && navigator.permissions.query) {
        try {
          permStatus = await navigator.permissions.query({
            name: "microphone" as PermissionName,
          });
          if (!active) return;

          const syncState = () => {
            if (!active || !permStatus) return;
            if (permStatus.state === "granted") {
              setMicPermission("granted");
              setMicError(null);
            } else if (permStatus.state === "denied") {
              setMicPermission("denied");
            } else {
              setMicPermission("prompt");
            }
          };

          syncState();
          permStatus.onchange = syncState;

          if (permStatus.state === "prompt") {
            void requestMicPermission();
          }
          return;
        } catch {
          // Safari/Firefox pueden no soportar permissions.query('microphone')
        }
      }

      void requestMicPermission();
    }

    void checkAndPromptMic();

    return () => {
      active = false;
      if (permStatus) {
        permStatus.onchange = null;
      }
    };
  }, [requestMicPermission]);

  // Crear sesión en Supabase
  const createSupabaseSession = useCallback(
    async (opts?: {
      title?: string;
      preset?: HackathonPresetId;
      rubric?: string;
      target?: TargetSeconds;
    }): Promise<string | null> => {
      if (!isSupabaseConfigured()) return null;
      const { data, error } = await supabase
        .from("pitch_sessions")
        .insert({
          title: opts?.title ?? sessionTitle,
          hackathon_preset: opts?.preset ?? presetId,
          rubric_text: opts?.rubric ?? rubricText,
          target_seconds: opts?.target ?? targetSeconds,
        })
        .select()
        .single();

      if (error || !data) {
        setAuthMessage(
          `Sesión local activa (Supabase tabla pitch_sessions: ${
            error?.message ?? "sin respuesta"
          }).`
        );
        return null;
      }

      const newId = data.id as string;
      setSessionId(newId);
      try {
        window.localStorage.setItem(LOCAL_SESSION_STORAGE_KEY, newId);
      } catch {
        // ignore storage errors
      }
      return newId;
    },
    [presetId, rubricText, sessionTitle, targetSeconds]
  );

  // Detectar soporte Web Speech + inicializar Supabase Anonymous Auth y sesión
  useEffect(() => {
    const supported =
      typeof window !== "undefined" &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    setSpeechSupported(supported);

    let cancelled = false;

    async function bootstrap() {
      if (!isSupabaseConfigured()) {
        if (!cancelled) {
          setAuthStatus("unconfigured");
          setAuthMessage(
            "Configura .env.local con tus credenciales de Supabase para habilitar pgvector, Anonymous Auth y persistencia."
          );
        }
        return;
      }

      const { session, user, error } = await ensureAnonymousSession();
      if (cancelled) return;

      if (error || !session || !user) {
        setAuthStatus("error");
        setAuthMessage(error ?? "No se pudo iniciar sesión anónima en Supabase.");
        return;
      }

      setAuthStatus("ready");
      setAuthToken(session.access_token);
      setUserIdShort(user.id.slice(0, 8));
      setAuthMessage(null);

      // Restaurar sesión previa desde localStorage si existe y pertenece a este usuario (RLS)
      let savedSessionId: string | null = null;
      try {
        savedSessionId = window.localStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
      } catch {
        savedSessionId = null;
      }

      if (savedSessionId) {
        const { data: existingSession } = await supabase
          .from("pitch_sessions")
          .select("*")
          .eq("id", savedSessionId)
          .maybeSingle();

        if (!cancelled && existingSession) {
          setSessionId(existingSession.id as string);
          setSessionTitle(existingSession.title as string);
          const presetKey = existingSession.hackathon_preset as HackathonPresetId;
          if (presetKey in HACKATHON_PRESETS) {
            setPresetId(presetKey);
          }
          setRubricText(existingSession.rubric_text as string);
          const savedTarget = existingSession.target_seconds as TargetSeconds;
          if (TARGET_OPTIONS.includes(savedTarget)) {
            setTargetSeconds(savedTarget);
            setRemainingSeconds(savedTarget);
          }

          const { data: existingAttempts } = await supabase
            .from("pitch_attempts")
            .select("*")
            .eq("session_id", existingSession.id)
            .order("attempt_number", { ascending: true });

          if (!cancelled && Array.isArray(existingAttempts) && existingAttempts.length > 0) {
            const loaded = existingAttempts as PitchAttempt[];
            setAttempts(loaded);
            setSelectedAttemptId(loaded[loaded.length - 1].id);
          }
          return;
        }
      }

      // Crear primera sesión en Supabase
      const { data: created, error: createErr } = await supabase
        .from("pitch_sessions")
        .insert({
          title: "180s — Pitch Final",
          hackathon_preset: "supabase-90m",
          rubric_text: HACKATHON_PRESETS["supabase-90m"].rubricText,
          target_seconds: 180,
        })
        .select()
        .single();

      if (!cancelled) {
        if (created && !createErr) {
          setSessionId(created.id as string);
          try {
            window.localStorage.setItem(
              LOCAL_SESSION_STORAGE_KEY,
              created.id as string
            );
          } catch {
            // ignore
          }
        } else if (createErr) {
          setAuthMessage(
            `Auth lista, pero falta ejecutar 001_init.sql (${createErr.message}).`
          );
        }
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, []);

  // Detener medidor de volumen y stream de audio
  const stopAudioCapture = useCallback(async (): Promise<Blob | null> => {
    if (meterRafRef.current !== null) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    setMicLevel(0);

    if (meterAudioCtxRef.current) {
      try {
        void meterAudioCtxRef.current.close();
      } catch {
        // ignore
      }
      meterAudioCtxRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    let recordedBlob: Blob | null = null;
    if (recorder && recorder.state !== "inactive") {
      recordedBlob = await new Promise<Blob | null>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          const chunks = audioChunksRef.current;
          const mime = recorder.mimeType || "audio/webm";
          resolve(chunks.length > 0 ? new Blob(chunks, { type: mime }) : null);
        };
        const safetyTimer = setTimeout(finish, 600);
        recorder.onstop = () => {
          clearTimeout(safetyTimer);
          finish();
        };
        try {
          recorder.stop();
        } catch {
          clearTimeout(safetyTimer);
          finish();
        }
      });
    } else if (audioChunksRef.current.length > 0) {
      recordedBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
    }

    audioChunksRef.current = [];

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }

    return recordedBlob;
  }, []);

  // Iniciar grabación real de audio + medidor de volumen en vivo
  const startAudioCapture = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      setMicPermission("granted");
      audioChunksRef.current = [];

      // 1. Medidor de nivel de audio en vivo (prueba visual de que el mic capta voz)
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx();
          meterAudioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);

          const tick = () => {
            if (!isRunningRef.current || !meterAudioCtxRef.current) {
              setMicLevel(0);
              return;
            }
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
              sum += dataArray[i];
            }
            const avg = sum / dataArray.length;
            setMicLevel(Math.min(100, Math.round(avg * 1.9)));
            meterRafRef.current = requestAnimationFrame(tick);
          };
          meterRafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Medidor visual opcional
      }

      // 2. MediaRecorder en paralelo para respaldo universal con Groq Whisper
      if (typeof MediaRecorder !== "undefined") {
        const preferredTypes = [
          "audio/webm;codecs=opus",
          "audio/webm",
          "audio/mp4",
        ];
        const mimeType = preferredTypes.find((t) =>
          MediaRecorder.isTypeSupported(t)
        );
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(1000);
      }
    } catch {
      // Si falla getUserMedia, ya se reportó permiso
    }
  }, []);

  // Limpiar intervalos y micrófono al desmontar
  useEffect(() => {
    return () => {
      isRunningRef.current = false;
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
      }
      if (meterRafRef.current !== null) {
        cancelAnimationFrame(meterRafRef.current);
      }
      if (meterAudioCtxRef.current) {
        try {
          void meterAudioCtxRef.current.close();
        } catch {
          // ignore
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Detener reconocimiento de voz de forma segura
  const stopSpeechRecognition = useCallback(() => {
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onend = null;
      rec.onresult = null;
      rec.onerror = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    setMicActive(false);
    setInterimTranscript("");
  }, []);

  // Iniciar reconocimiento de voz (con auto-reinicio si Chrome corta a los ~60s)
  const startSpeechRecognition = useCallback(
    (initialText: string) => {
      setMicError(null);
      const SpeechRec =
        typeof window !== "undefined"
          ? window.SpeechRecognition || window.webkitSpeechRecognition
          : undefined;

      if (!SpeechRec) {
        setSpeechSupported(false);
        return;
      }

      baseTranscriptRef.current = initialText.trim();
      finalSpeechRef.current = "";
      speechFatalErrorRef.current = false;

      const launch = () => {
        if (!isRunningRef.current || speechFatalErrorRef.current) return;
        const recognition = new SpeechRec();
        recognition.lang = speechLang;
        recognition.continuous = true;
        recognition.interimResults = true;

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          let newFinal = "";
          let interim = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const piece = result[0]?.transcript ?? "";
            if (result.isFinal) {
              newFinal += `${piece} `;
            } else {
              interim += piece;
            }
          }

          if (newFinal) {
            finalSpeechRef.current = `${finalSpeechRef.current} ${newFinal}`
              .replace(/\s+/g, " ")
              .trim();
            const combined = [baseTranscriptRef.current, finalSpeechRef.current]
              .filter(Boolean)
              .join(" ")
              .trim();
            setTranscript(combined);
            transcriptRef.current = combined;
          }

          setInterimTranscript(interim.trim());
          interimRef.current = interim.trim();
        };

        recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
          if (
            event.error === "not-allowed" ||
            event.error === "service-not-allowed"
          ) {
            speechFatalErrorRef.current = true;
            setMicPermission("denied");
            setMicError(
              "Permiso de micrófono denegado. Habilítalo en el candado junto a la URL o usa el guion de respaldo."
            );
            setMicActive(false);
          } else if (event.error === "audio-capture") {
            speechFatalErrorRef.current = true;
            setMicError(
              "No se pudo acceder al micrófono (verifica que otra app no lo esté bloqueando)."
            );
            setMicActive(false);
          } else if (event.error === "network") {
            speechFatalErrorRef.current = true;
            setMicError(
              "Web Speech sin conexión en este navegador (común en Brave). Seguimos grabando audio para transcribir con Groq Whisper al detener."
            );
            setMicActive(false);
          } else if (event.error !== "no-speech" && event.error !== "aborted") {
            setMicError(`Reconocimiento de voz: ${event.error}`);
          }
        };

        recognition.onend = () => {
          // Si sigue corriendo el cronómetro y no hubo error fatal, reiniciar reconocimiento automáticamente
          if (isRunningRef.current && !speechFatalErrorRef.current) {
            try {
              launch();
            } catch {
              setMicActive(false);
            }
          } else {
            setMicActive(false);
          }
        };

        recognitionRef.current = recognition;
        try {
          recognition.start();
          setMicActive(true);
        } catch {
          setMicActive(false);
        }
      };

      launch();
    },
    [speechLang]
  );

  // Enviar intento a /api/evaluate
  const runEvaluation = useCallback(
    async (params: {
      text: string;
      duration: number;
      cutOff: boolean;
    }) => {
      const cleanedText = params.text.trim();
      const words = cleanedText.split(/\s+/).filter(Boolean).length;
      if (words < 5) {
        setEvalError(
          "Necesitas al menos 5 palabras para evaluar. Habla frente al micrófono, escribe tu pitch o usa un guion de respaldo."
        );
        return;
      }

      setEvalError(null);
      setEvalWarning(null);
      setIsEvaluating(true);
      setEvalStep(1);

      const stepTimer1 = setTimeout(() => setEvalStep(2), 650);
      const stepTimer2 = setTimeout(() => setEvalStep(3), 1600);

      try {
        let activeSessionId = sessionId;
        let currentToken = authToken;

        // Refrescar token y asegurar sesión en Supabase si está configurado
        if (isSupabaseConfigured()) {
          const { session } = await ensureAnonymousSession();
          if (session) {
            currentToken = session.access_token;
            setAuthToken(session.access_token);
            setAuthStatus("ready");
            setUserIdShort(session.user.id.slice(0, 8));

            if (!activeSessionId) {
              activeSessionId = await createSupabaseSession();
            } else {
              // Sincronizar cambios de título/rúbrica/tiempo en la sesión actual
              await supabase
                .from("pitch_sessions")
                .update({
                  title: sessionTitle,
                  hackathon_preset: presetId,
                  rubric_text: rubricText,
                  target_seconds: targetSeconds,
                })
                .eq("id", activeSessionId);
            }
          }
        }

        const nextAttemptNumber = attempts.length + 1;

        const response = await fetch("/api/evaluate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
          },
          body: JSON.stringify({
            sessionId: activeSessionId,
            attemptNumber: nextAttemptNumber,
            transcript: cleanedText,
            durationSeconds: Math.max(1, Math.round(params.duration)),
            targetSeconds,
            wasCutOff: params.cutOff,
            rubricText,
            userToken: currentToken,
          }),
        });

        const data = (await response.json()) as {
          attempt?: PitchAttempt;
          evaluation?: EvaluationResult;
          saved?: boolean;
          warning?: string;
          error?: string;
        };

        if (!response.ok || !data.attempt) {
          throw new Error(
            data.error ?? "No se pudo completar la evaluación del pitch."
          );
        }

        const newAttempt = data.attempt;
        setAttempts((prev) => [...prev, newAttempt]);
        setSelectedAttemptId(newAttempt.id);
        if (data.warning) {
          setEvalWarning(data.warning);
        }
      } catch (err) {
        setEvalError(
          err instanceof Error ? err.message : "Error de red llamando a /api/evaluate."
        );
      } finally {
        clearTimeout(stepTimer1);
        clearTimeout(stepTimer2);
        setIsEvaluating(false);
        setEvalStep(0);
      }
    },
    [
      attempts.length,
      authToken,
      createSupabaseSession,
      presetId,
      rubricText,
      sessionId,
      sessionTitle,
      targetSeconds,
    ]
  );

  // Detener intento (manual o por corte automático en 0.0s)
  const stopAttempt = useCallback(
    async (triggeredByCutoff: boolean) => {
      isRunningRef.current = false;
      setIsRunning(false);

      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }

      // Fusionar texto interino pendiente antes de apagar el reconocimiento
      let combinedFinal = [transcriptRef.current, interimRef.current]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      stopSpeechRecognition();
      const recordedBlob = await stopAudioCapture();

      if (combinedFinal !== transcriptRef.current) {
        setTranscript(combinedFinal);
        transcriptRef.current = combinedFinal;
      }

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
        playTone(220, 260, 2);
      }

      let wordCount = combinedFinal.split(/\s+/).filter(Boolean).length;

      // Respaldo universal: si Web Speech no capturó texto (Firefox/Brave/error red), usar Groq Whisper
      if (wordCount < 5 && recordedBlob && recordedBlob.size > 2000) {
        setIsTranscribingAudio(true);
        try {
          const ext = recordedBlob.type.includes("mp4") ? "m4a" : "webm";
          const file = new File([recordedBlob], `pitch.${ext}`, {
            type: recordedBlob.type || "audio/webm",
          });
          const formData = new FormData();
          formData.append("audio", file);
          formData.append("lang", speechLang);

          const res = await fetch("/api/transcribe", {
            method: "POST",
            body: formData,
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (res.ok && data.text) {
            combinedFinal = data.text.trim();
            setTranscript(combinedFinal);
            transcriptRef.current = combinedFinal;
            setMicError(null);
            wordCount = combinedFinal.split(/\s+/).filter(Boolean).length;
          } else if (data.error) {
            setMicError(data.error);
          }
        } catch {
          setMicError(
            "No se pudo transcribir el audio de respaldo. Edita el texto o usa un guion de prueba."
          );
        } finally {
          setIsTranscribingAudio(false);
        }
      }

      if (wordCount >= 5) {
        void runEvaluation({
          text: combinedFinal,
          duration: elapsed,
          cutOff: triggeredByCutoff,
        });
      } else if (triggeredByCutoff) {
        setEvalError(
          "Corte automático en 0.0s: no se capturó suficiente texto del micrófono. Edita el texto o carga un guion de prueba para evaluar."
        );
      } else {
        setEvalError(
          "No se detectó suficiente voz (< 5 palabras). Verifica tu micrófono o escribe/carga un guion para evaluar."
        );
      }
    },
    [
      elapsedSeconds,
      playTone,
      runEvaluation,
      speechLang,
      stopAudioCapture,
      stopSpeechRecognition,
      targetSeconds,
    ]
  );

  // Iniciar intento contrarreloj
  const startAttempt = useCallback(async () => {
    setEvalError(null);
    setEvalWarning(null);
    setWasCutOff(false);

    // Garantizar permiso de micrófono antes de arrancar el reloj
    if (micPermission !== "granted") {
      await requestMicPermission();
    }

    setElapsedSeconds(0);
    setRemainingSeconds(targetSeconds);
    beeped30Ref.current = false;
    beeped10Ref.current = false;

    isRunningRef.current = true;
    setIsRunning(true);
    startedAtRef.current = Date.now();

    playTone(660, 120, 1);
    startSpeechRecognition(transcriptRef.current);
    void startAudioCapture();

    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
    }

    timerIntervalRef.current = setInterval(() => {
      if (!startedAtRef.current || !isRunningRef.current) return;
      const elapsed = (Date.now() - startedAtRef.current) / 1000;
      const remaining = Math.max(0, targetSeconds - elapsed);

      setElapsedSeconds(Math.min(targetSeconds, elapsed));
      setRemainingSeconds(remaining);

      if (remaining <= 30 && remaining > 10 && !beeped30Ref.current) {
        beeped30Ref.current = true;
        playTone(520, 110, 1);
      }
      if (remaining <= 10 && remaining > 0 && !beeped10Ref.current) {
        beeped10Ref.current = true;
        playTone(880, 140, 1);
      }

      if (remaining <= 0) {
        void stopAttempt(true);
      }
    }, 50);
  }, [
    micPermission,
    playTone,
    requestMicPermission,
    startAudioCapture,
    startSpeechRecognition,
    stopAttempt,
    targetSeconds,
  ]);

  // Reiniciar cámara sin borrar historial
  const resetChamber = useCallback(() => {
    isRunningRef.current = false;
    setIsRunning(false);
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    stopSpeechRecognition();
    void stopAudioCapture();
    setElapsedSeconds(0);
    setRemainingSeconds(targetSeconds);
    setWasCutOff(false);
    setTranscript("");
    setInterimTranscript("");
    transcriptRef.current = "";
    interimRef.current = "";
    setEvalError(null);
  }, [stopAudioCapture, stopSpeechRecognition, targetSeconds]);

  // Nueva sesión limpia
  const handleNewSession = useCallback(async () => {
    resetChamber();
    setAttempts([]);
    setSelectedAttemptId(null);
    setEvalWarning(null);
    setSessionId(null);
    try {
      window.localStorage.removeItem(LOCAL_SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (isSupabaseConfigured()) {
      await createSupabaseSession();
    }
  }, [createSupabaseSession, resetChamber]);

  // Cambio de tiempo objetivo
  const handleSelectTarget = (seconds: TargetSeconds) => {
    if (isRunning) return;
    setTargetSeconds(seconds);
    setRemainingSeconds(seconds);
    setElapsedSeconds(0);
    setWasCutOff(false);
  };

  // Cambio de preset de rúbrica
  const handleSelectPreset = (nextPreset: HackathonPresetId) => {
    setPresetId(nextPreset);
    setRubricText(HACKATHON_PRESETS[nextPreset].rubricText);
    if (!isRunning) {
      const defSec = HACKATHON_PRESETS[nextPreset].defaultTargetSeconds;
      setTargetSeconds(defSec);
      setRemainingSeconds(defSec);
      setElapsedSeconds(0);
      setWasCutOff(false);
    }
    if (nextPreset === "custom") {
      setShowRubricEditor(true);
    }
  };

  // Cargar guion de respaldo demo en 1 clic
  const loadDemoScript = (key: keyof typeof DEMO_SCRIPTS) => {
    if (isRunning) return;
    const demo = DEMO_SCRIPTS[key];
    setTranscript(demo.transcript);
    transcriptRef.current = demo.transcript;
    const clampedDuration = Math.min(targetSeconds, demo.durationSeconds);
    setElapsedSeconds(clampedDuration);
    setRemainingSeconds(
      demo.wasCutOff ? 0 : Math.max(0, targetSeconds - clampedDuration)
    );
    setWasCutOff(demo.wasCutOff);
    setEvalError(null);
  };

  // Telemetría en vivo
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

  // Fase activa de la barra de ritmo
  const progressPct = Math.min(
    100,
    Math.max(0, (elapsedSeconds / Math.max(targetSeconds, 1)) * 100)
  );

  const activePhase = useMemo(() => {
    const found = PITCH_PHASES.find(
      (phase, idx) =>
        progressPct >= phase.startPct &&
        (progressPct < phase.endPct || idx === PITCH_PHASES.length - 1)
    );
    return found ?? PITCH_PHASES[0];
  }, [progressPct]);

  const activePhaseEndSeconds = Math.round(
    (activePhase.endPct / 100) * targetSeconds
  );
  const activePhaseRemaining = Math.max(
    0,
    Math.ceil(activePhaseEndSeconds - elapsedSeconds)
  );

  // Intento seleccionado y delta respecto al intento anterior
  const selectedAttemptIndex = useMemo(() => {
    if (attempts.length === 0) return -1;
    const idx = attempts.findIndex((a) => a.id === selectedAttemptId);
    return idx >= 0 ? idx : attempts.length - 1;
  }, [attempts, selectedAttemptId]);

  const activeAttempt =
    selectedAttemptIndex >= 0 ? attempts[selectedAttemptIndex] : null;
  const previousAttempt =
    selectedAttemptIndex > 0 ? attempts[selectedAttemptIndex - 1] : null;
  const scoreDelta =
    activeAttempt && previousAttempt
      ? activeAttempt.overall_score - previousAttempt.overall_score
      : null;

  // Color dinámico del cronómetro
  const timerState = useMemo(() => {
    if (wasCutOff && remainingSeconds <= 0) {
      return {
        textClass: "text-rose-500",
        ringClass: "border-rose-500/60 bg-rose-950/20",
        badgeText: "CORTE AUTOMÁTICO · 0.0s",
        badgeClass: "bg-rose-500/20 text-rose-300 border-rose-500/40",
      };
    }
    if (isRunning && remainingSeconds <= 10) {
      return {
        textClass: "text-rose-500 animate-pulse",
        ringClass: "border-rose-500/60 bg-rose-950/15",
        badgeText: "CIERRA AHORA · <10s",
        badgeClass: "bg-rose-500/20 text-rose-300 border-rose-500/40",
      };
    }
    if (isRunning && remainingSeconds <= 30) {
      return {
        textClass: "text-amber-400",
        ringClass: "border-amber-500/50 bg-amber-950/15",
        badgeText: "RECTA FINAL · <30s",
        badgeClass: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      };
    }
    if (isRunning) {
      return {
        textClass: "text-zinc-50",
        ringClass: "border-emerald-500/40 bg-zinc-900/90",
        badgeText: "EN VIVO · GRABANDO",
        badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      };
    }
    return {
      textClass: "text-zinc-50",
      ringClass: "border-zinc-800 bg-zinc-900/70",
      badgeText: `LISTO · INTENTO #${attempts.length + 1}`,
      badgeClass: "bg-zinc-800 text-zinc-300 border-zinc-700",
    };
  }, [attempts.length, isRunning, remainingSeconds, wasCutOff]);

  const handleCopyHook = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedHook(true);
      setTimeout(() => setCopiedHook(false), 1800);
    } catch {
      // ignore
    }
  };

  const activeEval = activeAttempt?.feedback_json ?? null;
  const isFallbackModel = Boolean(
    activeEval?.model_used?.toLowerCase().includes("fallback")
  );
  const isGb10Model = Boolean(
    activeEval?.model_used?.toLowerCase().includes("gb10")
  );

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* HEADER SUPERIOR — Setup en 5 segundos */}
      <header className="border-b border-zinc-800/90 bg-zinc-950/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-col gap-3">
          {/* Fila 1: Marca + Estado Supabase Auth + Acciones globales */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
                  <Flame className="h-4 w-4" />
                </span>
                <span className="text-xl font-black tracking-tight text-white">
                  180<span className="text-emerald-400">s</span>
                </span>
              </div>
              <span className="hidden sm:inline-block text-xs text-zinc-500 border-l border-zinc-800 pl-3">
                Cámara de Presión ·{" "}
                <span className="text-zinc-300 font-medium">Supabase pgvector</span>{" "}
                + <span className="text-zinc-300 font-medium">Jurado Multi-Modelo</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Badge / Botón de Permiso de Micrófono */}
              {micPermission === "granted" ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border bg-emerald-500/10 text-emerald-300 border-emerald-500/30">
                  <Mic className="h-3.5 w-3.5" />
                  <span>Micrófono listo</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void requestMicPermission()}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                    micPermission === "denied"
                      ? "bg-rose-500/15 text-rose-300 border-rose-500/40 hover:bg-rose-500/25"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25 animate-pulse"
                  }`}
                >
                  <MicOff className="h-3.5 w-3.5" />
                  <span>
                    {micPermission === "denied"
                      ? "Micrófono bloqueado"
                      : "Permitir micrófono"}
                  </span>
                </button>
              )}

              {/* Badge Supabase Anonymous Auth */}
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                  authStatus === "ready"
                    ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                    : authStatus === "loading"
                      ? "bg-zinc-900 text-zinc-400 border-zinc-800"
                      : "bg-amber-500/10 text-amber-300 border-amber-500/30"
                }`}
                title={authMessage ?? "Sesión anónima activa con RLS en Supabase"}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {authStatus === "ready" && (
                  <span>Supabase RLS · {userIdShort}</span>
                )}
                {authStatus === "loading" && <span>Conectando Supabase...</span>}
                {authStatus === "unconfigured" && (
                  <span>Modo Local (.env.local pendiente)</span>
                )}
                {authStatus === "error" && <span>Auth pendiente</span>}
              </div>

              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition-colors cursor-pointer"
                title={muted ? "Activar alertas sonoras" : "Silenciar alertas sonoras"}
              >
                {muted ? (
                  <VolumeX className="h-3.5 w-3.5 text-zinc-500" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span className="hidden sm:inline">
                  {muted ? "Silenciado" : "Audio ON"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handleNewSession()}
                disabled={isRunning || isEvaluating}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Nueva sesión
              </button>
            </div>
          </div>

          {/* Fila 2: Setup rápido en 5s */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={sessionTitle}
              onChange={(e) => setSessionTitle(e.target.value)}
              placeholder="Título de sesión (ej. 180s — Pitch Final)"
              className="flex-1 min-w-[200px] max-w-xs bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
            />

            {/* Selector de tiempo límite: 90s | 120s | 180s */}
            <div className="inline-flex items-center rounded-lg bg-zinc-900 p-0.5 border border-zinc-800">
              {TARGET_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={isRunning}
                  onClick={() => handleSelectTarget(sec)}
                  className={`px-3 py-1 rounded-md text-xs font-mono font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                    targetSeconds === sec
                      ? "bg-emerald-500 text-zinc-950"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>

            {/* Selector de presets de rúbrica */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(Object.keys(HACKATHON_PRESETS) as HackathonPresetId[]).map(
                (id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectPreset(id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      presetId === id
                        ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                        : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-100 hover:border-zinc-700"
                    }`}
                  >
                    {HACKATHON_PRESETS[id].label}
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => setShowRubricEditor((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-zinc-100 bg-zinc-900/60 border border-zinc-800/80 transition-colors cursor-pointer"
              >
                Rúbrica
                {showRubricEditor ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Panel colapsable de rúbrica editable */}
          {showRubricEditor && (
            <div className="pt-1">
              <label className="block text-[11px] uppercase tracking-wider text-zinc-400 mb-1">
                Criterios de evaluación activos (enviados al jurado IA)
              </label>
              <textarea
                value={rubricText}
                onChange={(e) => {
                  setRubricText(e.target.value);
                  if (presetId !== "custom") setPresetId("custom");
                }}
                rows={4}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/60"
              />
            </div>
          )}

          {authMessage && (
            <div className="flex items-center gap-2 text-xs text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{authMessage}</span>
            </div>
          )}
        </div>
      </header>

      {/* CUERPO PRINCIPAL — 2 Columnas */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* COLUMNA IZQUIERDA (5 cols): CÁMARA DE PRESIÓN */}
        <section className="lg:col-span-5 flex flex-col gap-4">
          {/* Tarjeta del Cronómetro Gigante */}
          <div
            className={`rounded-2xl border p-5 transition-colors ${timerState.ringClass}`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold tracking-wider uppercase border ${timerState.badgeClass}`}
              >
                <Clock className="h-3.5 w-3.5" />
                {timerState.badgeText}
              </span>

              <span className="text-xs font-mono text-zinc-400">
                Bloque:{" "}
                <strong className={activePhase.accentClass}>
                  {activePhase.label}
                </strong>{" "}
                ({activePhaseRemaining}s)
              </span>
            </div>

            {/* Reloj gigante tabular-nums */}
            <div className="text-center py-2 select-none">
              <div
                className={`font-mono font-black tracking-tight tabular-nums text-6xl sm:text-7xl xl:text-8xl leading-none ${timerState.textClass}`}
              >
                {formatCountdown(remainingSeconds)}
                <span className="text-2xl sm:text-3xl font-semibold text-zinc-500 ml-1">
                  s
                </span>
              </div>
              <p className="text-xs text-zinc-500 mt-2 font-mono">
                Transcurrido: {elapsedSeconds.toFixed(1)}s / {targetSeconds}s ·
                Corte automático en 000.0s
              </p>
            </div>

            {/* Barra de Fases en Vivo */}
            <div className="mt-4 space-y-2">
              <div className="relative h-3 w-full rounded-full bg-zinc-800 overflow-hidden flex">
                {PITCH_PHASES.map((phase) => {
                  const widthPct = phase.endPct - phase.startPct;
                  const phaseProgress = Math.max(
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
                      className="relative h-full border-r border-zinc-950/80 last:border-r-0 bg-zinc-800/80"
                    >
                      <div
                        style={{ width: `${phaseProgress}%` }}
                        className={`h-full transition-all duration-75 ${phase.barClass}`}
                      />
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-[11px]">
                {PITCH_PHASES.map((phase) => {
                  const startS = Math.round(
                    (phase.startPct / 100) * targetSeconds
                  );
                  const endS = Math.round((phase.endPct / 100) * targetSeconds);
                  const isCurrent =
                    (isRunning || elapsedSeconds > 0) &&
                    activePhase.id === phase.id;
                  return (
                    <div
                      key={phase.id}
                      className={`rounded-lg px-2 py-1.5 border transition-colors ${
                        isCurrent
                          ? "bg-zinc-900 border-zinc-600 text-zinc-100"
                          : "bg-zinc-950/50 border-zinc-800/70 text-zinc-500"
                      }`}
                    >
                      <div
                        className={`font-semibold truncate ${
                          isCurrent ? phase.accentClass : ""
                        }`}
                      >
                        {phase.shortLabel}
                      </div>
                      <div className="font-mono text-[10px] opacity-80">
                        {startS}–{endS}s
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Controles principales */}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              {!isRunning ? (
                <button
                  type="button"
                  onClick={() => void startAttempt()}
                  disabled={isEvaluating || isTranscribingAudio}
                  className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-sm px-4 py-3 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Iniciar Intento #{attempts.length + 1}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void stopAttempt(false)}
                  className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-sm px-4 py-3 transition-colors cursor-pointer"
                >
                  <Square className="h-4 w-4 fill-current" />
                  Detener y Evaluar
                </button>
              )}

              <button
                type="button"
                onClick={resetChamber}
                disabled={isEvaluating}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-xs px-3.5 py-3 transition-colors disabled:opacity-40 cursor-pointer"
                title="Reiniciar reloj y limpiar texto"
              >
                <RotateCcw className="h-4 w-4" />
                Reiniciar
              </button>

              {/* Idioma Web Speech */}
              <div className="inline-flex items-center rounded-xl bg-zinc-950 p-1 border border-zinc-800">
                {(["es-ES", "en-US"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    disabled={isRunning}
                    onClick={() => setSpeechLang(lang)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold cursor-pointer disabled:opacity-50 ${
                      speechLang === lang
                        ? "bg-zinc-800 text-emerald-400"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    {lang === "es-ES" ? "ES" : "EN"}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Tarjeta de Transcripción en Vivo + Telemetría + Respaldo Demo */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isTranscribingAudio ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-300 animate-pulse">
                    <Sparkles className="h-3.5 w-3.5 animate-spin" />
                    Transcribiendo audio con Groq Whisper...
                  </span>
                ) : isRunning ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
                    <Mic className="h-3.5 w-3.5" />
                    {micActive
                      ? `Escuchando en vivo (${speechLang})`
                      : "Grabando audio (respaldo Whisper)"}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    {micPermission === "granted" ? (
                      <Mic className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <MicOff className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    {micPermission === "granted"
                      ? speechSupported
                        ? "Micrófono listo · Transcripción en vivo"
                        : "Micrófono listo · Transcripción Groq Whisper"
                      : "Activa el micrófono para transcribir tu voz"}
                  </span>
                )}
              </div>

              <span className="text-[11px] font-mono text-zinc-500">
                {liveTelemetry.wordCount} palabras
              </span>
            </div>

            {/* Medidor de nivel de micrófono en vivo */}
            {isRunning && (
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                  Voz
                </span>
                <div className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    style={{ width: `${Math.max(4, micLevel)}%` }}
                    className={`h-full transition-all duration-75 ${
                      micLevel > 12 ? "bg-emerald-400" : "bg-zinc-600"
                    }`}
                  />
                </div>
              </div>
            )}

            {/* Banner 1-clic si falta permiso de micrófono */}
            {micPermission !== "granted" && micPermission !== "checking" && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                <span>
                  {micPermission === "denied"
                    ? "Permiso de micrófono bloqueado en el navegador."
                    : "Necesitamos acceso a tu micrófono para transcribir tu pitch."}
                </span>
                <button
                  type="button"
                  onClick={() => void requestMicPermission()}
                  className="px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-[11px] transition-colors cursor-pointer"
                >
                  Activar micrófono
                </button>
              </div>
            )}

            {micError && (
              <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
                {micError}
              </div>
            )}

            <textarea
              value={transcript}
              onChange={(e) => {
                setTranscript(e.target.value);
                transcriptRef.current = e.target.value;
              }}
              placeholder="Al iniciar el cronómetro tu voz aparecerá aquí en tiempo real. También puedes pegar o editar tu guion directamente..."
              rows={7}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/50 resize-y"
            />

            {interimTranscript && (
              <div className="rounded-lg bg-zinc-950/80 border border-emerald-500/20 px-3 py-2 text-xs text-emerald-300/80 italic">
                Escuchando: “{interimTranscript}”
              </div>
            )}

            {/* Telemetría determinística en vivo */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Velocidad (WPM)
                </div>
                <div
                  className={`text-base font-mono font-bold mt-0.5 ${
                    liveTelemetry.wpm === 0
                      ? "text-zinc-400"
                      : liveTelemetry.wpm >= 125 && liveTelemetry.wpm <= 175
                        ? "text-emerald-400"
                        : "text-amber-400"
                  }`}
                >
                  {liveTelemetry.wpm}{" "}
                  <span className="text-[10px] font-normal text-zinc-500">
                    wpm
                  </span>
                </div>
              </div>

              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Muletillas
                </div>
                <div
                  className={`text-base font-mono font-bold mt-0.5 ${
                    liveTelemetry.fillerStats.total === 0
                      ? "text-emerald-400"
                      : liveTelemetry.fillerStats.total <= 3
                        ? "text-amber-400"
                        : "text-rose-400"
                  }`}
                  title={Object.entries(liveTelemetry.fillerStats.breakdown)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(", ")}
                >
                  {liveTelemetry.fillerStats.total}
                </div>
              </div>

              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Corte 0.0s
                </div>
                <div
                  className={`text-xs font-bold mt-1.5 ${
                    wasCutOff ? "text-rose-400" : "text-emerald-400"
                  }`}
                >
                  {wasCutOff ? "CORTADO" : "En tiempo"}
                </div>
              </div>
            </div>

            {/* Respaldo Demo en 1 clic */}
            <div className="pt-2 border-t border-zinc-800/80 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                  Respaldo Demo en Vivo (1 clic)
                </span>
                <button
                  type="button"
                  disabled={isRunning || isEvaluating || liveTelemetry.wordCount < 5}
                  onClick={() =>
                    void runEvaluation({
                      text: liveFullText,
                      duration:
                        elapsedSeconds > 0
                          ? elapsedSeconds
                          : Math.round(targetSeconds * 0.88),
                      cutOff: wasCutOff,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Evaluar texto actual
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isRunning || isEvaluating}
                  onClick={() => loadDemoScript("weakAttempt")}
                  className="flex-1 min-w-[160px] text-left px-2.5 py-1.5 rounded-lg text-xs bg-zinc-950 hover:bg-zinc-800/80 border border-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  Cargar guion de prueba (Intento 1 · Cortado)
                </button>
                <button
                  type="button"
                  disabled={isRunning || isEvaluating}
                  onClick={() => loadDemoScript("strongAttempt")}
                  className="flex-1 min-w-[160px] text-left px-2.5 py-1.5 rounded-lg text-xs bg-zinc-950 hover:bg-zinc-800/80 border border-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  Cargar guion afinado (Intento 2)
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* COLUMNA DERECHA (7 cols): VEREDICTO CALIBRADO + PROGRESO */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          {/* Error de evaluación */}
          {evalError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 flex items-start gap-3 text-sm text-rose-200">
              <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-rose-300">
                  No se pudo evaluar el intento
                </div>
                <p className="text-xs text-rose-200/90 mt-1">{evalError}</p>
              </div>
            </div>
          )}

          {/* Aviso no bloqueante (fallback o pgvector) */}
          {evalWarning && !isEvaluating && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <span>{evalWarning}</span>
            </div>
          )}

          {/* Estado de carga multi-paso */}
          {isEvaluating && (
            <div className="rounded-2xl border border-emerald-500/30 bg-zinc-900/90 p-6 flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                  <Sparkles className="h-5 w-5 text-emerald-400 animate-spin" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">
                    Calibrando tu pitch...
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Ejecutando Supabase pgvector + Panel de 3 jurados IA en paralelo
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                {[
                  {
                    step: 1,
                    label: "Telemetría local (WPM y muletillas)",
                  },
                  {
                    step: 2,
                    label: "Similitud coseno en Supabase pgvector",
                  },
                  {
                    step: 3,
                    label: "Evaluando en paralelo (Panel de 3 jurados IA)",
                  },
                ].map((item) => {
                  const active = evalStep === item.step;
                  const done = evalStep > item.step;
                  return (
                    <div
                      key={item.step}
                      className={`rounded-xl border px-3 py-2.5 flex items-center gap-2 ${
                        done
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : active
                            ? "border-zinc-600 bg-zinc-800 text-white animate-pulse"
                            : "border-zinc-800 bg-zinc-950/60 text-zinc-500"
                      }`}
                    >
                      <span className="font-mono font-bold">{item.step}.</span>
                      <span>{item.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Estado inicial antes del primer intento */}
          {!isEvaluating && !activeAttempt && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 sm:p-8 flex flex-col gap-5">
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-full">
                  <Zap className="h-3.5 w-3.5" />
                  Listo para tu primer intento
                </span>
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white mt-3">
                  Entrena bajo el reloj real antes de subir al escenario
                </h1>
                <p className="text-sm text-zinc-400 mt-2 max-w-2xl leading-relaxed">
                  A diferencia de subir un audio a un chat genérico,{" "}
                  <strong className="text-zinc-200">180s</strong> te impone
                  corte automático en <span className="font-mono">0.0s</span>,
                  compara tu ritmo contra ganadores históricos vía{" "}
                  <strong className="text-emerald-400">Supabase pgvector</strong>{" "}
                  y convoca un jurado multi-modelo en paralelo.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                  <div className="font-semibold text-zinc-200 flex items-center gap-2">
                    <Database className="h-4 w-4 text-emerald-400" />
                    Calibración contra Benchmarks (pgvector)
                  </div>
                  <p className="text-zinc-400 mt-1 leading-relaxed">
                    Busca pitches reales de Platanus Hack, Supabase Hackathons y
                    YC 60s para contrastar tu intro y densidad de demo.
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                  <div className="font-semibold text-zinc-200 flex items-center gap-2">
                    <Users className="h-4 w-4 text-emerald-400" />
                    Jurado Multi-Modelo en Paralelo
                  </div>
                  <p className="text-zinc-400 mt-1 leading-relaxed">
                    3 jurados independientes (YC/Producto, Técnico y Sponsor
                    Supabase) con puntaje de consenso y nivel de acuerdo.
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                  <div className="font-semibold text-zinc-200 flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    Anonymous Auth + RLS en Postgres
                  </div>
                  <p className="text-zinc-400 mt-1 leading-relaxed">
                    Cero fricción de registro: cada sesión queda aislada por{" "}
                    <span className="font-mono">auth.uid()</span> guardando tu
                    progresión real.
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                  <div className="font-semibold text-zinc-200 flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-emerald-400" />
                    Delta Medible (Intento 1 → N)
                  </div>
                  <p className="text-zinc-400 mt-1 leading-relaxed">
                    Itera con el hook comprimido de 15s y las preguntas del
                    jurado hasta superar los 85 puntos sin cortes.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* VEREDICTO ACTIVO */}
          {!isEvaluating && activeAttempt && activeEval && (
            <div className="flex flex-col gap-4">
              {/* Header de Score + Modelo + Telemetría */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-end gap-4">
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                        Score Calibrado · Intento #{activeAttempt.attempt_number}
                      </div>
                      <div className="flex items-baseline gap-2 mt-1">
                        <span
                          className={`text-5xl sm:text-6xl font-black font-mono tabular-nums leading-none ${getScoreColor(
                            activeAttempt.overall_score
                          )}`}
                        >
                          {activeAttempt.overall_score}
                        </span>
                        <span className="text-lg font-mono text-zinc-500">
                          /100
                        </span>

                        {scoreDelta !== null && (
                          <span
                            className={`ml-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold border ${
                              scoreDelta >= 0
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                                : "bg-rose-500/15 text-rose-300 border-rose-500/35"
                            }`}
                          >
                            <TrendingUp className="h-3 w-3" />
                            {scoreDelta >= 0 ? `+${scoreDelta}` : scoreDelta} vs
                            #{previousAttempt?.attempt_number}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Badge del modelo usado + latencia */}
                  <div className="flex flex-col items-end gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold border ${
                        !isFallbackModel
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                          : "bg-amber-500/15 text-amber-300 border-amber-500/35"
                      }`}
                    >
                      {isGb10Model ? (
                        <Cpu className="h-3.5 w-3.5" />
                      ) : (
                        <Cloud className="h-3.5 w-3.5" />
                      )}
                      {activeEval.model_used}
                    </span>

                    <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] font-mono text-zinc-400">
                      <span>
                        {formatDurationShort(activeAttempt.duration_seconds)}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Gauge className="h-3 w-3" />
                        {activeAttempt.wpm} WPM
                      </span>
                      <span>·</span>
                      <span>
                        {activeEval.filler_stats?.total ?? 0} muletillas
                      </span>
                      {activeEval.latency_ms && (
                        <>
                          <span>·</span>
                          <span>
                            {(activeEval.latency_ms / 1000).toFixed(1)}s
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Barra visual de puntaje */}
                <div className="mt-4 h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    style={{ width: `${activeAttempt.overall_score}%` }}
                    className={`h-full transition-all duration-500 ${getScoreBarColor(
                      activeAttempt.overall_score
                    )}`}
                  />
                </div>

                {/* Análisis de corte */}
                <div
                  className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed flex items-start gap-2.5 ${
                    activeAttempt.was_cut_off
                      ? "bg-rose-500/10 border-rose-500/35 text-rose-200"
                      : "bg-emerald-500/5 border-emerald-500/20 text-zinc-300"
                  }`}
                >
                  {activeAttempt.was_cut_off ? (
                    <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-bold uppercase tracking-wider text-[10px] mr-2">
                      {activeAttempt.was_cut_off
                        ? "Corte en 0.0s:"
                        : "Control de reloj:"}
                    </span>
                    {activeEval.cut_off_analysis}
                  </div>
                </div>
              </div>

              {/* Panel de Jurado Multi-Modelo */}
              {activeEval.panel_judges && activeEval.panel_judges.length > 0 && (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/75 p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                      <Users className="h-4 w-4 text-emerald-400" />
                      Panel de Jurado Multi-Modelo ({activeEval.panel_judges.length}{" "}
                      jurados en paralelo)
                    </h3>
                    {typeof activeEval.score_spread === "number" && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold border ${
                          activeEval.score_spread <= 8
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                        }`}
                      >
                        {activeEval.score_spread <= 8
                          ? `Consenso alto · ±${activeEval.score_spread} pts`
                          : `Jurado dividido · ±${activeEval.score_spread} pts`}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {activeEval.panel_judges.map((judge, idx) => {
                      const isGroq = judge.provider === "Groq";
                      return (
                        <div
                          key={`${judge.role}-${idx}`}
                          className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3 flex flex-col gap-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-zinc-100 truncate">
                                {judge.role}
                              </div>
                              <span
                                className={`mt-1 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                                  isGroq
                                    ? "bg-violet-500/15 text-violet-300 border-violet-500/30"
                                    : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                                }`}
                              >
                                {judge.provider} · {judge.model}
                              </span>
                            </div>
                            <span
                              className={`text-2xl font-black font-mono tabular-nums leading-none ${getScoreColor(
                                judge.score
                              )}`}
                            >
                              {judge.score}
                            </span>
                          </div>

                          <p className="text-xs text-zinc-300 leading-snug">
                            {judge.verdict}
                          </p>

                          <div className="mt-auto pt-2 border-t border-zinc-800/80 space-y-1 text-[11px]">
                            <div className="text-emerald-300/90 leading-snug">
                              <span className="font-mono font-bold mr-1">+</span>
                              {judge.strongest_point}
                            </div>
                            <div className="text-amber-300/90 leading-snug">
                              <span className="font-mono font-bold mr-1">!</span>
                              {judge.biggest_risk}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tarjeta "Comparado contra benchmarks (pgvector)" */}
              <div className="rounded-2xl border border-emerald-500/25 bg-zinc-900/75 p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                    <Database className="h-4 w-4" />
                    Comparado contra benchmarks (Supabase pgvector)
                  </h3>
                  <span className="text-[11px] font-mono text-zinc-400 truncate max-w-[260px]">
                    Ref: {activeEval.benchmark_comparison.closest_reference}
                  </span>
                </div>

                <p className="text-sm text-zinc-200 leading-relaxed">
                  {activeEval.benchmark_comparison.pacing_verdict}
                </p>

                {activeEval.matched_benchmarks &&
                  activeEval.matched_benchmarks.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      {activeEval.matched_benchmarks.map((bm) => (
                        <div
                          key={bm.id}
                          className="rounded-xl bg-zinc-950/90 border border-zinc-800 p-3 text-xs flex flex-col gap-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-zinc-100 truncate">
                              {bm.project_name}
                            </span>
                            <span
                              className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                bm.won_prize
                                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                                  : "bg-zinc-800 text-zinc-400 border border-zinc-700"
                              }`}
                            >
                              {bm.won_prize && <Award className="h-3 w-3" />}
                              {bm.won_prize ? "Ganador" : "Promedio"}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
                            <span>{bm.source_event}</span>
                            <span>·</span>
                            <span>
                              Sim {(bm.similarity * 100).toFixed(0)}%
                            </span>
                            <span>·</span>
                            <span>Intro {bm.intro_seconds}s</span>
                            <span>·</span>
                            <span>{bm.overall_score}/100</span>
                          </div>
                          <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
                            {bm.rubric_feedback}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
              </div>

              {/* Grid: Checklist de Rúbrica + Hook Comprimido de 15s */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                {/* Checklist de Rúbrica */}
                <div className="xl:col-span-7 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                    Checklist de Rúbrica
                  </h3>
                  <ul className="space-y-2.5">
                    {activeEval.rubric_checks.map((item, idx) => (
                      <li
                        key={`${item.criterion}-${idx}`}
                        className="flex items-start gap-2.5 text-xs"
                      >
                        {item.covered ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-semibold text-zinc-100">
                            {item.criterion}
                          </div>
                          {item.note && (
                            <p className="text-zinc-400 mt-0.5 leading-snug">
                              {item.note}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Hook Sugerido de 15s */}
                <div className="xl:col-span-5 rounded-2xl border border-sky-500/25 bg-sky-950/15 p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                        Hook Sugerido (15s)
                      </h3>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyHook(activeEval.compressed_hook_15s)
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 cursor-pointer"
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
                    <p className="text-sm text-zinc-100 leading-relaxed italic">
                      “{activeEval.compressed_hook_15s}”
                    </p>
                  </div>
                  <p className="text-[11px] text-sky-300/70">
                    Úsalo en tu próximo intento para llegar a la demo antes del
                    segundo 25.
                  </p>
                </div>
              </div>

              {/* 2 Preguntas de Jurado */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3 flex items-center gap-2">
                  <MessageSquareWarning className="h-4 w-4 text-amber-400" />
                  Simulación Q&amp;A del Jurado
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeEval.judge_questions.map((jq, idx) => {
                    const isSponsor = jq.persona === "Sponsor Supabase";
                    return (
                      <div
                        key={`${jq.persona}-${idx}`}
                        className="rounded-xl border border-zinc-800 bg-zinc-950/85 p-3.5 flex flex-col gap-2"
                      >
                        <span
                          className={`self-start px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                            isSponsor
                              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                              : "bg-violet-500/15 text-violet-300 border-violet-500/30"
                          }`}
                        >
                          {jq.persona}
                        </span>
                        <p className="text-sm font-semibold text-zinc-100 leading-snug">
                          “{jq.question}”
                        </p>
                        <p className="text-xs text-zinc-400 leading-relaxed border-t border-zinc-800/80 pt-2">
                          <strong className="text-zinc-300">Tip:</strong>{" "}
                          {jq.tip}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TABLA & GRÁFICO DE PROGRESO ENTRE INTENTOS */}
          {attempts.length > 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                  Progreso de la Sesión (Intento 1 → Intento {attempts.length})
                </h3>
                {attempts.length >= 2 && (
                  <span className="text-xs font-mono text-emerald-400 font-semibold">
                    Delta total:{" "}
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

              {/* Mini gráfico de barras de progreso */}
              <div className="flex items-end gap-2 h-20 px-2 pt-2 pb-1 rounded-xl bg-zinc-950/80 border border-zinc-800/80">
                {attempts.map((att) => {
                  const isSelected = activeAttempt?.id === att.id;
                  return (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => setSelectedAttemptId(att.id)}
                      className="flex-1 flex flex-col items-center justify-end gap-1 h-full group cursor-pointer"
                      title={`Ver Intento #${att.attempt_number}: ${att.overall_score}/100`}
                    >
                      <span className="text-[10px] font-mono font-bold text-zinc-300">
                        {att.overall_score}
                      </span>
                      <div className="w-full max-w-[44px] flex-1 flex items-end">
                        <div
                          style={{
                            height: `${Math.max(12, att.overall_score)}%`,
                          }}
                          className={`w-full rounded-t-md transition-all ${getScoreBarColor(
                            att.overall_score
                          )} ${
                            isSelected
                              ? "ring-2 ring-white/80 opacity-100"
                              : "opacity-65 group-hover:opacity-95"
                          }`}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500">
                        #{att.attempt_number}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Tabla comparativa clicable */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-wider text-zinc-500">
                      <th className="py-2 pr-2">#</th>
                      <th className="py-2 px-2">Score</th>
                      <th className="py-2 px-2">Tiempo</th>
                      <th className="py-2 px-2">WPM</th>
                      <th className="py-2 px-2">Muletillas</th>
                      <th className="py-2 px-2">Corte</th>
                      <th className="py-2 pl-2">Modelo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 font-mono">
                    {attempts.map((att, idx) => {
                      const prev = idx > 0 ? attempts[idx - 1] : null;
                      const delta = prev
                        ? att.overall_score - prev.overall_score
                        : null;
                      const isSelected = activeAttempt?.id === att.id;
                      return (
                        <tr
                          key={att.id}
                          onClick={() => setSelectedAttemptId(att.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? "bg-emerald-500/10 text-white"
                              : "hover:bg-zinc-800/50 text-zinc-300"
                          }`}
                        >
                          <td className="py-2 pr-2 font-bold">
                            #{att.attempt_number}
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`font-bold ${getScoreColor(
                                att.overall_score
                              )}`}
                            >
                              {att.overall_score}
                            </span>
                            {delta !== null && (
                              <span
                                className={`ml-1.5 text-[10px] ${
                                  delta >= 0
                                    ? "text-emerald-400"
                                    : "text-rose-400"
                                }`}
                              >
                                {delta >= 0 ? `+${delta}` : delta}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2">
                            {formatDurationShort(att.duration_seconds)}
                          </td>
                          <td className="py-2 px-2">{att.wpm}</td>
                          <td className="py-2 px-2">
                            {att.feedback_json?.filler_stats?.total ?? 0}
                          </td>
                          <td className="py-2 px-2">
                            {att.was_cut_off ? (
                              <span className="text-rose-400 font-sans font-semibold">
                                Sí
                              </span>
                            ) : (
                              <span className="text-emerald-400 font-sans">
                                No
                              </span>
                            )}
                          </td>
                          <td className="py-2 pl-2 text-[11px] text-zinc-400 truncate max-w-[160px]">
                            {att.feedback_json?.model_used ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
