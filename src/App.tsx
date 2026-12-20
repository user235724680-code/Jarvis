import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Mic,
  Monitor,
  MonitorOff,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { AndroidCodeModal } from "./components/AndroidCodeModal";
import { GlowingOrb } from "./components/GlowingOrb";
import { TV_SCENES } from "./data/tvScenes";
import type { CaptureResult, OrbState, TvScene } from "./types";
import {
  captureFrameFromImage,
  captureFrameFromVideo,
  createProtectedFrame,
} from "./utils/screenCapture";

const SILENCE_SUBMIT_MS = 1350;
const LIVE_TRANSCRIBE_INTERVAL_MS = 1400;
const MAX_RECORD_MS = 18000;

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported?.(type)) {
      return type;
    }
  }
  return "";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read audio clip."));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

export default function App() {
  const [sceneIndex, setSceneIndex] = useState(0);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [orbState, setOrbState] = useState<OrbState>("idle");
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [captureResult, setCaptureResult] = useState<CaptureResult | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [micFallbackNote, setMicFallbackNote] = useState("");
  const [manualInput, setManualInput] = useState("");
  const [showCapturePreview, setShowCapturePreview] = useState(false);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [liveShareActive, setLiveShareActive] = useState(false);
  const [liveShareError, setLiveShareError] = useState("");
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  const activeScene: TvScene = TV_SCENES[sceneIndex];

  const sceneImgRef = useRef<HTMLImageElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recorderMimeRef = useRef<string>("audio/webm");
  const transcribeTimerRef = useRef<number | null>(null);
  const maxRecordTimerRef = useRef<number | null>(null);
  const transcribeInFlightRef = useRef(false);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const voiceDetectedRef = useRef(false);
  const speechFramesRef = useRef(0);
  const lastVoiceAtRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const synthPulseRef = useRef<number | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceUrlRef = useRef<string | null>(null);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const lastVoiceCacheRef = useRef<{ text: string; base64: string; mimeType: string } | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);
  const captureTimerRef = useRef<number | null>(null);
  const streamPromptTimerRef = useRef<number | null>(null);
  const simSubmitTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef("");
  const hasSubmittedRef = useRef(false);
  const finalizingVoiceRef = useRef(false);
  const sessionTokenRef = useRef(0);
  const captureRef = useRef<CaptureResult | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const captureSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    captureRef.current = captureResult;
  }, [captureResult]);

  const clearSilenceTimer = useCallback(() => {
    if (transcribeTimerRef.current !== null) {
      window.clearInterval(transcribeTimerRef.current);
      transcribeTimerRef.current = null;
    }
    if (maxRecordTimerRef.current !== null) {
      window.clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
  }, []);

  const stopLevelMeter = useCallback(() => {
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (synthPulseRef.current !== null) {
      window.clearInterval(synthPulseRef.current);
      synthPulseRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopMicResources = useCallback(() => {
    clearSilenceTimer();
    if (transcribeAbortRef.current) {
      transcribeAbortRef.current.abort();
      transcribeAbortRef.current = null;
    }
    transcribeInFlightRef.current = false;
    setIsTranscribing(false);
    setMicActive(false);

    if (mediaRecorderRef.current) {
      const rec = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.onerror = null;
      if (rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          // Ignore stop errors
        }
      }
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    stopLevelMeter();
  }, [clearSilenceTimer, stopLevelMeter]);

  const stopSpeechOutput = useCallback(() => {
    if (voiceAbortRef.current) {
      voiceAbortRef.current.abort();
      voiceAbortRef.current = null;
    }
    if (voiceAudioRef.current) {
      const audio = voiceAudioRef.current;
      voiceAudioRef.current = null;
      audio.onplay = null;
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.src = "";
      } catch {
        // Ignore audio teardown errors
      }
    }
    if (voiceUrlRef.current) {
      URL.revokeObjectURL(voiceUrlRef.current);
      voiceUrlRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (synthPulseRef.current !== null) {
      window.clearInterval(synthPulseRef.current);
      synthPulseRef.current = null;
    }
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopAllTimers = useCallback(() => {
    clearSilenceTimer();
    if (captureTimerRef.current !== null) {
      window.clearTimeout(captureTimerRef.current);
      captureTimerRef.current = null;
    }
    if (streamPromptTimerRef.current !== null) {
      window.clearInterval(streamPromptTimerRef.current);
      streamPromptTimerRef.current = null;
    }
    if (simSubmitTimerRef.current !== null) {
      window.clearTimeout(simSubmitTimerRef.current);
      simSubmitTimerRef.current = null;
    }
    if (askAbortRef.current) {
      askAbortRef.current.abort();
      askAbortRef.current = null;
    }
  }, [clearSilenceTimer]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      stopAllTimers();
      stopMicResources();
      stopSpeechOutput();
      if (liveStreamRef.current) {
        liveStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [stopAllTimers, stopMicResources, stopSpeechOutput]);

  const startSyntheticSpeakingPulse = useCallback(() => {
    if (synthPulseRef.current !== null) {
      window.clearInterval(synthPulseRef.current);
    }
    const start = performance.now();
    synthPulseRef.current = window.setInterval(() => {
      const elapsed = (performance.now() - start) / 1000;
      const wave =
        0.28 +
        Math.sin(elapsed * 4.2) * 0.14 +
        Math.sin(elapsed * 7.5) * 0.08;
      setAudioLevel(Math.max(0.08, Math.min(0.68, wave)));
    }, 60);
  }, []);

  const speakReply = useCallback(
    async (text: string) => {
      stopSpeechOutput();
      const cleaned = text.trim();
      if (!cleaned) {
        setOrbState("idle");
        return;
      }

      const controller = new AbortController();
      voiceAbortRef.current = controller;

      try {
        let base64 = "";
        let mimeType = "audio/wav";

        if (lastVoiceCacheRef.current?.text === cleaned) {
          base64 = lastVoiceCacheRef.current.base64;
          mimeType = lastVoiceCacheRef.current.mimeType;
        } else {
          setOrbState("speaking");
          startSyntheticSpeakingPulse();

          const res = await fetch("/api/voice", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: cleaned }),
            signal: controller.signal,
          });
          const data = (await res.json()) as {
            audioBase64?: string;
            mimeType?: string;
            error?: string;
          };
          if (controller.signal.aborted) return;

          if (!res.ok || !data.audioBase64) {
            throw new Error(data.error || "Unable to generate male voice audio.");
          }

          base64 = data.audioBase64;
          mimeType = data.mimeType || "audio/wav";
          lastVoiceCacheRef.current = { text: cleaned, base64, mimeType };
        }

        const blob = base64ToBlob(base64, mimeType);
        const url = URL.createObjectURL(blob);
        voiceUrlRef.current = url;

        const audio = new Audio(url);
        voiceAudioRef.current = audio;

        audio.onplay = () => {
          setOrbState("speaking");
          startSyntheticSpeakingPulse();
        };
        audio.onended = () => {
          stopSpeechOutput();
          setOrbState("idle");
        };
        audio.onerror = () => {
          stopSpeechOutput();
          setOrbState("idle");
        };

        await audio.play();
      } catch (err) {
        if (controller.signal.aborted) return;
        stopSpeechOutput();
        setOrbState("idle");
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not play voice audio. Tap Replay to try again."
        );
      } finally {
        if (voiceAbortRef.current === controller) {
          voiceAbortRef.current = null;
        }
      }
    },
    [startSyntheticSpeakingPulse, stopSpeechOutput]
  );

  // Step 3 → Multimodal Gemini call, Step 4 → Text replacement, Step 5 → Voice output
  const submitToGemini = useCallback(
    async (finalTranscript: string) => {
      const cleaned = finalTranscript.trim();
      if (!cleaned || hasSubmittedRef.current) return;
      hasSubmittedRef.current = true;

      stopMicResources();
      if (streamPromptTimerRef.current !== null) {
        window.clearInterval(streamPromptTimerRef.current);
        streamPromptTimerRef.current = null;
      }

      setTranscript(cleaned);
      setErrorMessage("");
      setOrbState("thinking");

      const frame = captureRef.current;
      const controller = new AbortController();
      askAbortRef.current = controller;

      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: cleaned,
            isProtectedScreen: frame ? frame.isProtected : true,
            mimeType: frame?.mimeType || "image/jpeg",
            imageBase64: frame && !frame.isProtected ? frame.base64 : "",
          }),
          signal: controller.signal,
        });

        const data = (await res.json()) as { reply?: string; error?: string };
        if (controller.signal.aborted) return;

        if (!res.ok || !data.reply) {
          throw new Error(data.error || "Unable to get a response right now.");
        }

        // Smooth crossfade inside glass text box replaces transcript with Gemini's reply
        setReply(data.reply);
        await speakReply(data.reply);
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : "Something went wrong reaching Gemini.";
        setErrorMessage(msg);
        setOrbState("error");
      } finally {
        if (askAbortRef.current === controller) {
          askAbortRef.current = null;
        }
      }
    },
    [speakReply, stopMicResources]
  );

  const transcribeAudioBlob = useCallback(
    async (
      blob: Blob,
      mimeType: string,
      signal: AbortSignal
    ): Promise<string> => {
      if (blob.size < 800) return "";
      const audioBase64 = await blobToBase64(blob);
      const res = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioBase64, mimeType }),
        signal,
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || "Could not transcribe voice.");
      }
      const data = (await res.json()) as { text?: string };
      return (data.text ?? "").trim();
    },
    []
  );

  // Flush final recorded audio → display exact transcript → send multimodal Gemini call
  const finishVoiceRecording = useCallback(
    (token: number) => {
      if (sessionTokenRef.current !== token || finalizingVoiceRef.current || hasSubmittedRef.current) {
        return;
      }
      finalizingVoiceRef.current = true;
      clearSilenceTimer();

      if (transcribeAbortRef.current) {
        transcribeAbortRef.current.abort();
        transcribeAbortRef.current = null;
      }
      transcribeInFlightRef.current = false;

      if (levelRafRef.current !== null) {
        cancelAnimationFrame(levelRafRef.current);
        levelRafRef.current = null;
      }
      setAudioLevel(0);
      setMicActive(false);

      const rec = mediaRecorderRef.current;
      const mimeType = recorderMimeRef.current || "audio/webm";

      const runFinalTranscribe = async () => {
        if (sessionTokenRef.current !== token || hasSubmittedRef.current) return;

        // Release mic stream cleanly right away so browser mic icon turns off
        if (micStreamRef.current) {
          micStreamRef.current.getTracks().forEach((t) => t.stop());
          micStreamRef.current = null;
        }
        if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
          audioCtxRef.current.close().catch(() => {});
          audioCtxRef.current = null;
        }
        mediaRecorderRef.current = null;

        const chunks = audioChunksRef.current;
        if (chunks.length === 0) {
          finalizingVoiceRef.current = false;
          setIsTranscribing(false);
          if (transcriptRef.current.trim()) {
            submitToGemini(transcriptRef.current);
          } else {
            setMicFallbackNote("No audio detected — tap the orb to speak again or type below.");
            setOrbState("listening");
          }
          return;
        }

        const finalBlob = new Blob(chunks, { type: mimeType });
        setIsTranscribing(true);
        const controller = new AbortController();
        transcribeAbortRef.current = controller;

        try {
          const text = await transcribeAudioBlob(finalBlob, mimeType, controller.signal);
          if (sessionTokenRef.current !== token || controller.signal.aborted) return;

          const resolvedText = text || transcriptRef.current.trim();
          setIsTranscribing(false);
          finalizingVoiceRef.current = false;

          if (resolvedText) {
            setTranscript(resolvedText);
            await submitToGemini(resolvedText);
          } else {
            setMicFallbackNote("Didn't catch clear words — tap the orb to try again or type below.");
            setVoiceDetected(false);
            voiceDetectedRef.current = false;
            setOrbState("listening");
          }
        } catch (err) {
          if (controller.signal.aborted || sessionTokenRef.current !== token) return;
          setIsTranscribing(false);
          finalizingVoiceRef.current = false;
          const fallbackText = transcriptRef.current.trim();
          if (fallbackText) {
            await submitToGemini(fallbackText);
          } else {
            setErrorMessage(
              err instanceof Error ? err.message : "Could not transcribe audio."
            );
            setOrbState("error");
          }
        } finally {
          if (transcribeAbortRef.current === controller) {
            transcribeAbortRef.current = null;
          }
        }
      };

      if (rec && rec.state !== "inactive") {
        rec.onstop = () => {
          void runFinalTranscribe();
        };
        try {
          rec.stop();
        } catch {
          void runFinalTranscribe();
        }
      } else {
        void runFinalTranscribe();
      }
    },
    [clearSilenceTimer, submitToGemini, transcribeAudioBlob]
  );

  // Step 2 → Universal MediaRecorder + Live Transcription + Real Voice Activity Detection
  const startListening = useCallback(
    async (token: number) => {
      setMicFallbackNote("");
      hasSubmittedRef.current = false;
      finalizingVoiceRef.current = false;
      voiceDetectedRef.current = false;
      speechFramesRef.current = 0;
      lastVoiceAtRef.current = 0;
      audioChunksRef.current = [];
      setVoiceDetected(false);
      setIsTranscribing(false);

      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setMicFallbackNote("Microphone recording isn't available here. Type or tap a prompt below.");
        setOrbState("listening");
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        if (sessionTokenRef.current !== token) return;
        setMicFallbackNote("Microphone access blocked. Allow mic permission or type below.");
        setOrbState("listening");
        return;
      }

      if (sessionTokenRef.current !== token) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      micStreamRef.current = stream;
      setMicActive(true);
      setOrbState("listening");

      const mimeType = pickRecorderMimeType();
      recorderMimeRef.current = mimeType || "audio/webm";

      try {
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.start(250);
        mediaRecorderRef.current = recorder;
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        setMicActive(false);
        setMicFallbackNote("Could not start audio recorder. Type or tap a prompt below.");
        return;
      }

      // Start Web Audio RMS meter & real Voice Activity Detection
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        audioCtxRef.current = ctx;

        const bins = new Uint8Array(analyser.frequencyBinCount);
        const startedAt = performance.now();
        let noiseFloor = 0.012;

        const monitor = () => {
          if (
            sessionTokenRef.current !== token ||
            !micStreamRef.current ||
            finalizingVoiceRef.current
          ) {
            return;
          }

          analyser.getByteTimeDomainData(bins);
          let sum = 0;
          for (let i = 0; i < bins.length; i += 1) {
            const v = (bins[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / bins.length);
          setAudioLevel(Math.min(1, rms * 5.2));

          const now = performance.now();
          // Calibrate quiet room noise floor during the first 350ms
          if (now - startedAt < 350) {
            noiseFloor = Math.max(noiseFloor, rms);
          }
          const speechThreshold = Math.min(0.065, Math.max(0.024, noiseFloor * 2.1));

          if (rms > speechThreshold) {
            speechFramesRef.current += 1;
            lastVoiceAtRef.current = now;
            if (!voiceDetectedRef.current && speechFramesRef.current >= 3) {
              voiceDetectedRef.current = true;
              setVoiceDetected(true);
            }
          } else {
            speechFramesRef.current = Math.max(0, speechFramesRef.current - 1);
          }

          if (
            voiceDetectedRef.current &&
            lastVoiceAtRef.current > 0 &&
            now - lastVoiceAtRef.current >= SILENCE_SUBMIT_MS
          ) {
            finishVoiceRecording(token);
            return;
          }

          levelRafRef.current = requestAnimationFrame(monitor);
        };

        levelRafRef.current = requestAnimationFrame(monitor);
      } catch {
        // Analyser unavailable; user can still click Done to submit
      }

      // Live periodic snapshot transcription so words stream into the glass box as you speak
      let lastChunkCount = 0;
      transcribeTimerRef.current = window.setInterval(async () => {
        if (
          sessionTokenRef.current !== token ||
          finalizingVoiceRef.current ||
          hasSubmittedRef.current ||
          transcribeInFlightRef.current ||
          !voiceDetectedRef.current
        ) {
          return;
        }
        const chunks = audioChunksRef.current;
        if (chunks.length < 3 || chunks.length === lastChunkCount) return;
        lastChunkCount = chunks.length;

        const snapshot = new Blob(chunks, { type: recorderMimeRef.current || "audio/webm" });
        const controller = new AbortController();
        transcribeAbortRef.current = controller;
        transcribeInFlightRef.current = true;

        try {
          const partialText = await transcribeAudioBlob(
            snapshot,
            recorderMimeRef.current || "audio/webm",
            controller.signal
          );
          if (
            sessionTokenRef.current === token &&
            !controller.signal.aborted &&
            !finalizingVoiceRef.current &&
            partialText
          ) {
            setTranscript(partialText);
          }
        } catch {
          // Ignore transient partial snapshot errors; final pass runs on speech end
        } finally {
          transcribeInFlightRef.current = false;
          if (transcribeAbortRef.current === controller) {
            transcribeAbortRef.current = null;
          }
        }
      }, LIVE_TRANSCRIBE_INTERVAL_MS);

      // Safety cap so microphone never stays open indefinitely
      maxRecordTimerRef.current = window.setTimeout(() => {
        if (sessionTokenRef.current === token && voiceDetectedRef.current) {
          finishVoiceRecording(token);
        }
      }, MAX_RECORD_MS);
    },
    [finishVoiceRecording, transcribeAudioBlob]
  );

  // Step 1 → Trigger Orb + single screen capture frame + DRM check
  const triggerOrb = useCallback(() => {
    sessionTokenRef.current += 1;
    const token = sessionTokenRef.current;

    stopAllTimers();
    stopMicResources();
    stopSpeechOutput();

    hasSubmittedRef.current = false;
    finalizingVoiceRef.current = false;
    voiceDetectedRef.current = false;
    setOverlayOpen(true);
    setTranscript("");
    setReply("");
    setErrorMessage("");
    setManualInput("");
    setMicFallbackNote("");
    setVoiceDetected(false);
    setIsTranscribing(false);
    setShowCapturePreview(false);
    setOrbState("capturing");

    let frame: CaptureResult;
    if (liveShareActive && liveVideoRef.current) {
      frame = captureFrameFromVideo(liveVideoRef.current, "Live Screen");
    } else if (activeScene.isDrmProtected) {
      frame = createProtectedFrame(activeScene.title);
    } else if (sceneImgRef.current && sceneImgRef.current.complete) {
      frame = captureFrameFromImage(sceneImgRef.current, activeScene.title);
    } else {
      frame = createProtectedFrame(activeScene.title);
    }

    setCaptureResult(frame);
    captureRef.current = frame;

    // Start microphone immediately within user gesture so AudioContext stays unlocked
    void startListening(token);
  }, [
    activeScene,
    liveShareActive,
    startListening,
    stopAllTimers,
    stopMicResources,
    stopSpeechOutput,
  ]);

  const handleStopSpeaking = useCallback(() => {
    stopSpeechOutput();
    setOrbState("idle");
  }, [stopSpeechOutput]);

  const handleDismiss = useCallback(() => {
    sessionTokenRef.current += 1;
    stopAllTimers();
    stopMicResources();
    stopSpeechOutput();
    setVoiceDetected(false);
    setOverlayOpen(false);
    setOrbState("idle");
  }, [stopAllTimers, stopMicResources, stopSpeechOutput]);

  // Stream a prompt word-by-word into the glass box and fire the exact end-of-speech flow
  const runSimulatedSpokenPrompt = useCallback(
    (prompt: string) => {
      sessionTokenRef.current += 1;
      stopAllTimers();
      stopMicResources();
      stopSpeechOutput();

      hasSubmittedRef.current = false;
      setVoiceDetected(false);
      setReply("");
      setErrorMessage("");
      setTranscript("");
      setOrbState("listening");

      const words = prompt.trim().split(/\s+/);
      let idx = 0;

      streamPromptTimerRef.current = window.setInterval(() => {
        idx += 1;
        setTranscript(words.slice(0, idx).join(" "));
        setAudioLevel(0.32 + Math.random() * 0.34);

        if (idx >= words.length) {
          if (streamPromptTimerRef.current !== null) {
            window.clearInterval(streamPromptTimerRef.current);
            streamPromptTimerRef.current = null;
          }
          setAudioLevel(0);
          simSubmitTimerRef.current = window.setTimeout(() => {
            simSubmitTimerRef.current = null;
            submitToGemini(prompt);
          }, 360);
        }
      }, 105);
    },
    [stopAllTimers, stopMicResources, stopSpeechOutput, submitToGemini]
  );

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = manualInput.trim();
    if (!text) return;
    sessionTokenRef.current += 1;
    setManualInput("");
    if (orbState === "listening" || orbState === "idle" || orbState === "error") {
      submitToGemini(text);
    }
  };

  // Real browser screen capture via getDisplayMedia (mirroring Android MediaProjection)
  const toggleLiveScreenShare = async () => {
    setLiveShareError("");
    if (liveShareActive) {
      if (liveStreamRef.current) {
        liveStreamRef.current.getTracks().forEach((t) => t.stop());
        liveStreamRef.current = null;
      }
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = null;
      }
      setLiveShareActive(false);
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setLiveShareError("Screen sharing isn't available in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      liveStreamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        await liveVideoRef.current.play().catch(() => {});
      }
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        setLiveShareActive(false);
        liveStreamRef.current = null;
      });
      setLiveShareActive(true);
    } catch {
      setLiveShareError("Screen share canceled or blocked by permissions.");
    }
  };

  // Sync live video element if ref mounts after stream
  useEffect(() => {
    if (liveShareActive && liveVideoRef.current && liveStreamRef.current) {
      liveVideoRef.current.srcObject = liveStreamRef.current;
      liveVideoRef.current.play().catch(() => {});
    }
  }, [liveShareActive]);

  const selectPreviousScene = useCallback(() => {
    setLiveShareActive((active) => {
      if (active && liveStreamRef.current) {
        liveStreamRef.current.getTracks().forEach((t) => t.stop());
        liveStreamRef.current = null;
      }
      return false;
    });
    setSceneIndex((prev) => (prev - 1 + TV_SCENES.length) % TV_SCENES.length);
  }, []);

  const selectNextScene = useCallback(() => {
    setLiveShareActive((active) => {
      if (active && liveStreamRef.current) {
        liveStreamRef.current.getTracks().forEach((t) => t.stop());
        liveStreamRef.current = null;
      }
      return false;
    });
    setSceneIndex((prev) => (prev + 1) % TV_SCENES.length);
  }, []);

  // Android TV D-Pad & keyboard remote ergonomics
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (codeModalOpen) return;
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";

      if (e.key === "Escape" && overlayOpen) {
        e.preventDefault();
        if (orbState === "speaking") {
          handleStopSpeaking();
        } else {
          handleDismiss();
        }
        return;
      }

      if (isInputFocused) return;

      if (!overlayOpen && e.key === "ArrowLeft") {
        e.preventDefault();
        selectPreviousScene();
      } else if (!overlayOpen && e.key === "ArrowRight") {
        e.preventDefault();
        selectNextScene();
      } else if (!overlayOpen && e.key === " ") {
        e.preventDefault();
        triggerOrb();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    codeModalOpen,
    handleDismiss,
    handleStopSpeaking,
    orbState,
    overlayOpen,
    selectNextScene,
    selectPreviousScene,
    triggerOrb,
  ]);

  const orbStatusText =
    orbState === "capturing"
      ? "Capturing frame"
      : isTranscribing
        ? "Transcribing voice"
        : orbState === "listening"
          ? voiceDetected
            ? "Hearing you"
            : micActive
              ? "Listening"
              : "Type or pick a prompt"
          : orbState === "thinking"
            ? "Thinking"
            : orbState === "speaking"
              ? "Speaking"
              : orbState === "error"
                ? "Ready to retry"
                : "Jarvis";

  return (
    <div className="min-h-screen bg-[#06060A] text-[#F5F5F7] flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="sticky top-0 z-30 h-16 px-6 lg:px-10 flex items-center justify-between gap-8 border-b border-white/[0.07] bg-[#06060A]/80 backdrop-blur-xl">
        <a
          href="#tv-stage"
          className="font-display text-[17px] font-semibold tracking-tight text-white whitespace-nowrap shrink-0 tv-focus-ring rounded-md"
        >
          Jarvis
        </a>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-white/60">
          <a
            href="#tv-stage"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 tv-focus-ring rounded"
          >
            Live Screen
          </a>
          <a
            href="#channels"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 tv-focus-ring rounded"
          >
            Channels
          </a>
          <button
            type="button"
            onClick={() => captureSectionRef.current?.scrollIntoView({ behavior: "smooth" })}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 tv-focus-ring rounded cursor-pointer"
          >
            Voice Settings
          </button>
          <button
            type="button"
            onClick={() => setCodeModalOpen(true)}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 tv-focus-ring rounded cursor-pointer"
          >
            Android Code
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={triggerOrb}
            className="tv-focus-ring px-4 py-2 rounded-full bg-white text-[#0A0B0F] text-xs font-semibold hover:bg-white/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Activate Orb
          </button>
        </div>
      </header>

      {/* Main Theater Viewport */}
      <main id="tv-stage" className="flex-1 flex flex-col px-4 sm:px-8 lg:px-12 pt-5 pb-14 max-w-[1440px] w-full mx-auto">
        {/* Ambient television glow behind the 16:9 frame */}
        <div className="relative w-full">
          <div
            className="pointer-events-none absolute -inset-x-8 -inset-y-6 rounded-[48px] blur-[72px] transition-colors duration-700"
            style={{
              background: liveShareActive
                ? "radial-gradient(ellipse at center, rgba(125,211,252,0.18), transparent 70%)"
                : `radial-gradient(ellipse at center, ${activeScene.ambientGlow}, transparent 70%)`,
            }}
            aria-hidden="true"
          />

          {/* 16:9 Android TV Screen */}
          <div className="relative w-full aspect-video rounded-[24px] sm:rounded-[30px] overflow-hidden bg-[#000000] border border-white/[0.12] shadow-[0_32px_96px_rgba(0,0,0,0.8)]">
            {/* Active visual source: either real live shared screen OR active generated cinema frame OR black DRM stream */}
            {liveShareActive ? (
              <video
                ref={liveVideoRef}
                muted
                playsInline
                autoPlay
                className="w-full h-full object-contain bg-black"
              />
            ) : activeScene.isDrmProtected ? (
              <div className="w-full h-full bg-black flex flex-col items-center justify-center px-6 text-center select-none">
                <ShieldAlert className="h-9 w-9 text-white/35 mb-4" strokeWidth={1.5} />
                <p className="font-display text-lg sm:text-xl font-medium text-white/75 tracking-tight">
                  HDCP Protected Playback
                </p>
                <p className="text-sm text-white/40 mt-2 max-w-md">
                  This frame simulates an encrypted video stream where screen capture returns pure black pixels.
                </p>
              </div>
            ) : (
              <img
                ref={sceneImgRef}
                src={activeScene.imageUrl}
                alt={activeScene.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover transition-opacity duration-500"
              />
            )}

            {/* Subtle top/bottom cinematic scrims when overlay is closed */}
            {!overlayOpen && (
              <>
                <div
                  className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/55 to-transparent"
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/82 via-black/32 to-transparent"
                  aria-hidden="true"
                />

                {/* Quiet TV metadata in bottom-left */}
                <div className="absolute bottom-6 left-6 sm:bottom-9 sm:left-9 max-w-md">
                  <p className="text-[12px] sm:text-[13px] font-medium text-white/70">
                    {liveShareActive ? "Live Screen Capture" : activeScene.category}
                    <span className="mx-2 text-white/35" aria-hidden="true">·</span>
                    {liveShareActive ? "Single frame ready" : activeScene.subtitle}
                  </p>
                  <h1 className="font-display text-2xl sm:text-4xl font-semibold text-white tracking-tight mt-1.5 text-balance">
                    {liveShareActive ? "Your shared display" : activeScene.title}
                  </h1>
                </div>

                {/* Idle glowing orb trigger button anchored cleanly in bottom-right */}
                <div className="absolute bottom-5 right-5 sm:bottom-7 sm:right-8 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={triggerOrb}
                    className="tv-focus-ring group flex items-center gap-3 pl-2.5 pr-5 py-1.5 rounded-full tv-glass-panel transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] cursor-pointer"
                    aria-label="Activate Jarvis voice orb"
                  >
                    <GlowingOrb state="idle" size={58} />
                    <span className="text-sm font-medium text-white/95 whitespace-nowrap">
                      Ask Jarvis
                    </span>
                  </button>
                </div>

                {/* Remote arrow buttons on screen sides for quick channel switching */}
                <button
                  type="button"
                  onClick={selectPreviousScene}
                  className="tv-focus-ring hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-black/30 hover:bg-black/55 text-white/70 hover:text-white backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  aria-label="Previous channel"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={selectNextScene}
                  className="tv-focus-ring hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-black/30 hover:bg-black/55 text-white/70 hover:text-white backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  aria-label="Next channel"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}

            {/* 5-Step Glowing Orb & Glass Text Box Overlay */}
            {overlayOpen && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-end pb-5 sm:pb-9 px-4 sm:px-8">
                {/* Soft Apple Intelligence luminous border aura */}
                <div
                  className="pointer-events-none absolute inset-0 rounded-[24px] sm:rounded-[30px] animate-edge-glow"
                  style={{
                    boxShadow:
                      orbState === "speaking"
                        ? `inset 0 0 ${92 + Math.round(audioLevel * 44)}px rgba(56, 189, 248, ${(
                            0.28 + audioLevel * 0.24
                          ).toFixed(2)}), inset 0 0 ${24 + Math.round(audioLevel * 18)}px rgba(245, 198, 105, ${(
                            0.18 + audioLevel * 0.16
                          ).toFixed(2)})`
                        : orbState === "thinking"
                          ? "inset 0 0 92px rgba(129, 140, 248, 0.3), inset 0 0 22px rgba(125, 211, 252, 0.28)"
                          : "inset 0 0 72px rgba(56, 189, 248, 0.18), inset 0 0 18px rgba(225, 178, 79, 0.14)",
                    transition: "box-shadow 140ms ease-out",
                  }}
                  aria-hidden="true"
                />

                {/* Subtle bottom cinema scrim so glass text box stays crisp over bright TV frames */}
                <div
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/78 via-black/28 to-black/10"
                  aria-hidden="true"
                />

                {/* Top-right compact Dismiss escape hatch */}
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="tv-glass-control tv-focus-ring absolute top-4 right-4 sm:top-6 sm:right-6 h-10 w-10 rounded-full flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
                  aria-label="Dismiss assistant"
                >
                  <X className="h-4 w-4" />
                </button>

                {/* Glass Text Box + Optional Frame Preview */}
                <div className="relative z-10 w-full max-w-2xl flex flex-col items-center gap-4">
                  {showCapturePreview && captureResult && (
                    <div className="tv-glass-panel rounded-2xl p-2.5 flex items-center gap-3.5 animate-text-arrive">
                      {captureResult.isProtected ? (
                        <div className="w-28 h-16 rounded-xl bg-black border border-white/10 flex items-center justify-center shrink-0">
                          <ShieldAlert className="h-5 w-5 text-white/45" />
                        </div>
                      ) : (
                        <img
                          src={captureResult.dataUrl}
                          alt="Captured frame"
                          className="w-28 h-16 rounded-xl object-cover shrink-0 border border-white/10"
                        />
                      )}
                      <div className="pr-2 text-xs text-white/75 leading-relaxed">
                        <div className="font-medium text-white">
                          {captureResult.isProtected
                            ? "Protected black frame"
                            : `Captured frame · ${captureResult.width}×${captureResult.height}`}
                        </div>
                        <div className="text-white/50 tabular-nums mt-0.5">
                          {captureResult.isProtected
                            ? `Mean luminance ${captureResult.meanLuminance} · voice only`
                            : `${Math.max(1, Math.round(captureResult.sizeBytes / 1024))} KB JPEG · sent on speech end`}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Frosted Glass Panel */}
                  <div className="tv-glass-panel animate-panel-enter w-full rounded-[28px] px-6 py-5 sm:px-8 sm:py-6 flex flex-col gap-3.5">
                    {/* Status line — clean unboxed typography */}
                    <div className="flex items-center justify-between gap-4 text-xs text-white/60">
                      <div className="flex items-center gap-2 min-w-0 truncate">
                        {orbState === "listening" && micActive && !isTranscribing && (
                          <span
                            className="inline-flex items-end gap-[2px] h-3 shrink-0"
                            aria-hidden="true"
                          >
                            {[0.55, 1, 0.72, 0.85].map((scale, i) => (
                              <span
                                key={i}
                                className="w-[2px] rounded-full bg-sky-300/90 transition-transform duration-75 origin-bottom"
                                style={{
                                  height: "12px",
                                  transform: `scaleY(${Math.max(
                                    0.22,
                                    Math.min(1, audioLevel * 1.9 * scale + (voiceDetected ? 0.18 : 0.08))
                                  )})`,
                                }}
                              />
                            ))}
                          </span>
                        )}
                        <span className="font-medium text-white/85">{orbStatusText}</span>
                        {captureResult?.isProtected && (
                          <>
                            <span aria-hidden="true" className="text-white/30">·</span>
                            <span className="inline-flex items-center gap-1.5 text-white/80 truncate">
                              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-200/90" />
                              Protected screen — answering from voice
                            </span>
                          </>
                        )}
                      </div>
                      {captureResult && (
                        <button
                          type="button"
                          onClick={() => setShowCapturePreview((v) => !v)}
                          className="tv-focus-ring rounded text-white/55 hover:text-white/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {showCapturePreview ? "Hide frame" : "View frame"}
                        </button>
                      )}
                    </div>

                    {/* Live Speech-to-Text → Smooth Crossfade Reply Replacement */}
                    <div className="min-h-[60px] flex items-center" aria-live="polite">
                      {errorMessage ? (
                        <p
                          key="error-msg"
                          className="animate-text-arrive text-[17px] sm:text-[20px] leading-relaxed text-amber-100/95"
                        >
                          {errorMessage}
                        </p>
                      ) : reply ? (
                        <p
                          key={`reply-${reply.slice(0, 24)}`}
                          className="animate-text-arrive font-display text-[19px] sm:text-[23px] font-medium leading-[1.42] tracking-[-0.01em] text-white"
                        >
                          {reply}
                        </p>
                      ) : transcript ? (
                        <p
                          key="live-transcript"
                          className="animate-text-arrive text-[19px] sm:text-[22px] leading-[1.45] text-white/92"
                        >
                          {transcript}
                          {orbState === "listening" && (
                            <span className="inline-block w-[2px] h-5 bg-white/75 align-middle ml-1.5 animate-pulse" />
                          )}
                        </p>
                      ) : (
                        <p
                          key="waiting-speech"
                          className="text-[18px] sm:text-[21px] text-white/52"
                        >
                          {orbState === "capturing"
                            ? "Capturing current screen..."
                            : isTranscribing
                              ? "Writing your question..."
                              : orbState === "thinking"
                                ? "Looking at the screen..."
                                : voiceDetected
                                  ? "Hearing your voice..."
                                  : micFallbackNote || "Speak your question..."}
                        </p>
                      )}
                    </div>

                    {/* Inline prompt bar when listening so users without mics or testing can type/tap smoothly */}
                    {orbState === "listening" && !reply && (
                      <div className="flex flex-col gap-2.5 pt-2 border-t border-white/[0.08]">
                        <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
                          <input
                            ref={manualInputRef}
                            type="text"
                            value={manualInput}
                            onChange={(e) => setManualInput(e.target.value)}
                            placeholder={micFallbackNote || "Or type a question and press Enter..."}
                            className="tv-focus-ring flex-1 bg-white/[0.06] border border-white/[0.1] rounded-xl px-3.5 py-2 text-sm text-white placeholder:text-white/40 focus:border-white/25 transition-colors"
                          />
                          <button
                            type="submit"
                            disabled={!manualInput.trim()}
                            className="tv-glass-control tv-focus-ring h-9 w-9 rounded-xl flex items-center justify-center text-white/90 disabled:opacity-35 shrink-0 cursor-pointer transition-opacity"
                            aria-label="Send question"
                          >
                            <Send className="h-3.5 w-3.5" />
                          </button>
                          {(transcript.trim() || voiceDetected || (micActive && audioChunksRef.current.length > 0)) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (micActive && mediaRecorderRef.current) {
                                  finishVoiceRecording(sessionTokenRef.current);
                                } else if (transcript.trim()) {
                                  submitToGemini(transcript);
                                }
                              }}
                              className="tv-focus-ring px-3.5 h-9 rounded-xl bg-white text-[#0A0B0F] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Done
                            </button>
                          )}
                        </form>

                        {!transcript && (
                          <div className="flex flex-wrap items-center gap-2">
                            {activeScene.samplePrompts.map((prompt) => (
                              <button
                                key={prompt}
                                type="button"
                                onClick={() => runSimulatedSpokenPrompt(prompt)}
                                className="tv-focus-ring text-left text-xs text-white/65 hover:text-white bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] rounded-lg px-2.5 py-1.5 transition-colors cursor-pointer"
                              >
                                {prompt}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Calm speaking / done controls */}
                    {(reply || errorMessage || orbState === "speaking") && (
                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
                        <div className="flex items-center gap-2">
                          {orbState === "speaking" ? (
                            <button
                              type="button"
                              onClick={handleStopSpeaking}
                              className="tv-glass-control tv-focus-ring flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold text-white whitespace-nowrap cursor-pointer transition-colors"
                            >
                              <Square className="h-3 w-3 fill-current" />
                              Stop speaking
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={triggerOrb}
                              className="tv-glass-control tv-focus-ring flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold text-white whitespace-nowrap cursor-pointer transition-colors"
                            >
                              <Mic className="h-3.5 w-3.5" />
                              Ask again
                            </button>
                          )}

                          {reply && orbState !== "speaking" && (
                            <button
                              type="button"
                              onClick={() => speakReply(reply)}
                              className="tv-focus-ring flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium text-white/70 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                              Replay
                            </button>
                          )}

                          {errorMessage && transcript && (
                            <button
                              type="button"
                              onClick={() => {
                                hasSubmittedRef.current = false;
                                submitToGemini(transcript);
                              }}
                              className="tv-focus-ring flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium text-white/70 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Retry
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={handleDismiss}
                          className="tv-focus-ring px-3.5 py-2 rounded-full text-xs font-medium text-white/60 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Centered Glowing Orb below glass text box */}
                  <button
                    type="button"
                    onClick={() => {
                      if (orbState === "listening") {
                        if (micActive && (voiceDetected || mediaRecorderRef.current)) {
                          finishVoiceRecording(sessionTokenRef.current);
                        } else if (transcript.trim()) {
                          submitToGemini(transcript);
                        } else {
                          triggerOrb();
                        }
                      } else if (orbState === "speaking") {
                        handleStopSpeaking();
                      } else if (orbState === "idle" || orbState === "error") {
                        triggerOrb();
                      }
                    }}
                    className="tv-focus-ring rounded-full cursor-pointer transition-transform duration-200 hover:scale-[1.04] active:scale-[0.97]"
                    aria-label={
                      orbState === "speaking"
                        ? "Stop speaking"
                        : orbState === "listening"
                          ? "Finish speaking"
                          : "Trigger orb"
                    }
                  >
                    <GlowingOrb state={orbState} audioLevel={audioLevel} size={164} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Channel Switcher Strip (Android TV Shelf) */}
        <section id="channels" className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
            <h2 className="font-display text-base font-semibold text-white tracking-tight">
              Channels &amp; DRM Test
            </h2>
            <p className="text-xs text-white/45">
              Use Arrow keys to switch · Press Space to summon orb
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            {TV_SCENES.map((scene, idx) => {
              const selected = !liveShareActive && idx === sceneIndex;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => {
                    if (liveShareActive && liveStreamRef.current) {
                      liveStreamRef.current.getTracks().forEach((t) => t.stop());
                      liveStreamRef.current = null;
                      setLiveShareActive(false);
                    }
                    setSceneIndex(idx);
                    if (overlayOpen) {
                      handleDismiss();
                    }
                  }}
                  className={`tv-focus-ring group text-left rounded-2xl overflow-hidden transition-all duration-200 cursor-pointer border ${
                    selected
                      ? "border-white/55 bg-white/[0.08] scale-[1.015]"
                      : "border-white/[0.08] bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"
                  }`}
                >
                  <div className="aspect-video w-full bg-black overflow-hidden relative">
                    {scene.isDrmProtected ? (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-[#040406]">
                        <ShieldAlert className="h-5 w-5 text-white/35" />
                      </div>
                    ) : (
                      <img
                        src={scene.imageUrl}
                        alt={scene.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                    )}
                  </div>
                  <div className="px-3.5 py-2.5">
                    <div className="text-sm font-medium text-white truncate">
                      {scene.title}
                    </div>
                    <div className="text-xs text-white/48 truncate mt-0.5">
                      {scene.category}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Quiet Capture & Voice Settings row below the shelf */}
        <section
          ref={captureSectionRef}
          className="mt-10 pt-8 border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-3 gap-8"
        >
          {/* Real Screen Capture Toggle */}
          <div className="flex flex-col justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                Screen Source
              </h3>
              <p className="text-sm text-white/55 mt-1.5 leading-relaxed">
                Capture the active TV scene above, or share your own window to test live frame capture and black-frame DRM handling.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={toggleLiveScreenShare}
                className="tv-glass-control tv-focus-ring inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium text-white whitespace-nowrap cursor-pointer transition-colors"
              >
                {liveShareActive ? (
                  <>
                    <MonitorOff className="h-3.5 w-3.5 text-amber-200" />
                    Stop screen share
                  </>
                ) : (
                  <>
                    <Monitor className="h-3.5 w-3.5" />
                    Share live screen
                  </>
                )}
              </button>
              {liveShareError && (
                <p className="text-xs text-amber-200/85 mt-2">{liveShareError}</p>
              )}
            </div>
          </div>

          {/* Voice Output Info */}
          <div className="flex flex-col justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                Voice Output
              </h3>
              <p className="text-sm text-white/55 mt-1.5 leading-relaxed">
                Jarvis reads every reply aloud using a single calm British male voice with zero device TTS fallback.
              </p>
            </div>
            <div className="text-xs font-medium text-white/80">
              Male Voice · Charon (en-GB)
            </div>
          </div>

          {/* Android TV Source Kit */}
          <div className="flex flex-col justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                Android TV Kotlin Kit
              </h3>
              <p className="text-sm text-white/55 mt-1.5 leading-relaxed">
                Inspect and download the complete Kotlin and Jetpack Compose files for MediaProjection, SpeechRecognizer, and male voice playback.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={() => setCodeModalOpen(true)}
                className="tv-glass-control tv-focus-ring inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium text-white whitespace-nowrap cursor-pointer transition-colors"
              >
                View Kotlin files
              </button>
            </div>
          </div>
        </section>
      </main>

      <AndroidCodeModal open={codeModalOpen} onClose={() => setCodeModalOpen(false)} />
    </div>
  );
}
