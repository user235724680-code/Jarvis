import "dotenv/config";
import express, { type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";

// Shared server-side Gemini client for multimodal interactions
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Gemini 3.8 TTS audio generation
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const TV_SYSTEM_INSTRUCTION = [
  "You are Jarvis, a calm, intelligent voice assistant built for Android TV.",
  "You receive the viewer's spoken question and, when available, a single frame captured from their TV screen.",
  "Rules:",
  "- Answer directly in plain, natural spoken English suitable for reading aloud.",
  "- Keep replies concise: 1 to 3 short sentences (under 55 words) unless the user specifically asks for more detail.",
  "- Never use markdown formatting, bullet points, asterisks, hashtags, emojis, or code blocks.",
  "- When a frame is attached, ground your answer specifically in what is visually visible on screen.",
  "- When the screen is DRM-protected (no frame attached), answer naturally from the spoken question alone without complaining about missing pixels.",
].join("\n");

function extractApiErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return "Unexpected error communicating with Gemini.";
}

function getHttpStatus(err: unknown): number {
  if (err && typeof err === "object" && "status" in err && typeof err.status === "number") {
    if (err.status >= 400 && err.status < 600) {
      return err.status;
    }
  }
  return 500;
}

const app = express();
app.use(express.json({ limit: "10mb" }));

function normalizeAudioMimeType(raw?: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "audio/webm";
  const base = raw.split(";")[0].trim().toLowerCase();
  const allowed = new Set([
    "audio/webm",
    "audio/mp4",
    "audio/m4a",
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/ogg",
    "audio/aac",
    "audio/flac",
  ]);
  return allowed.has(base) ? base : "audio/webm";
}

app.post("/api/transcribe", async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "Gemini API key is not configured. Check Settings > Secrets.",
      });
      return;
    }

    const body = req.body as {
      audioBase64?: unknown;
      mimeType?: unknown;
    };

    const rawAudio = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
    if (!rawAudio) {
      res.json({ text: "" });
      return;
    }

    const cleanedBase64 = rawAudio.replace(/^data:audio\/[a-zA-Z0-9.+-;=]+;base64,/, "");
    if (cleanedBase64.length < 400) {
      res.json({ text: "" });
      return;
    }
    if (cleanedBase64.length > 8_000_000) {
      res.status(413).json({ error: "Audio clip is too large." });
      return;
    }

    const mimeType = normalizeAudioMimeType(body.mimeType);

    try {
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: "audio",
            data: cleanedBase64,
            mime_type: mimeType,
          },
          {
            type: "text",
            text: "Transcribe the spoken words exactly as plain text with no extra commentary. If there is only silence or background noise, return an empty string.",
          },
        ],
        store: false,
      });

      const text = (interaction.output_text ?? "").trim();
      res.json({ text });
      return;
    } catch (primaryErr) {
      console.warn(
        "[/api/transcribe] Primary model fallback:",
        extractApiErrorMessage(primaryErr)
      );
      const fallback = await ai.interactions.create({
        model: "gemini-helium",
        input: [
          {
            type: "audio",
            data: cleanedBase64,
            mime_type: mimeType,
          },
          {
            type: "text",
            text: "Transcribe only the exact words spoken in this audio as plain text. Do not answer the question. If there is no intelligible speech, return an empty string.",
          },
        ],
        generation_config: { thinking_level: "minimal" },
        store: false,
      });
      const text = (fallback.output_text ?? "").trim();
      res.json({ text });
    }
  } catch (err) {
    const status = getHttpStatus(err);
    const message = extractApiErrorMessage(err);
    console.error("[/api/transcribe] Error:", status, message);
    res.status(status).json({ error: message });
  }
});

app.post("/api/ask", async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "Gemini API key is not configured. Check Settings > Secrets.",
      });
      return;
    }

    const body = req.body as {
      transcript?: unknown;
      imageBase64?: unknown;
      mimeType?: unknown;
      isProtectedScreen?: unknown;
    };

    const transcript = typeof body.transcript === "string" ? body.transcript.trim() : "";
    if (!transcript) {
      res.status(400).json({ error: "A spoken transcript is required." });
      return;
    }
    if (transcript.length > 1200) {
      res.status(400).json({ error: "Transcript is too long." });
      return;
    }

    const isProtectedScreen = Boolean(body.isProtectedScreen);
    const rawImage = typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
    const mimeType =
      body.mimeType === "image/png" || body.mimeType === "image/webp"
        ? body.mimeType
        : "image/jpeg";

    // Build multimodal input blocks using @google/genai Interactions API
    const inputBlocks: Array<
      | { type: "image"; mime_type: string; data: string }
      | { type: "text"; text: string }
    > = [];

    if (!isProtectedScreen && rawImage.length > 0) {
      // Strip optional data URL prefix if sent by client
      const cleanedBase64 = rawImage.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      if (cleanedBase64.length < 4_500_000) {
        inputBlocks.push({
          type: "image",
          mime_type: mimeType,
          data: cleanedBase64,
        });
      }
    }

    const promptText = isProtectedScreen
      ? `The TV screen is DRM-protected and could not be captured. Viewer asked: "${transcript}"`
      : rawImage.length > 0
        ? `Using the captured TV frame, answer the viewer's question: "${transcript}"`
        : transcript;

    inputBlocks.push({
      type: "text",
      text: promptText,
    });

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: inputBlocks,
      system_instruction: TV_SYSTEM_INSTRUCTION,
      generation_config: { thinking_level: "low" },
      store: false,
    });

    const reply = (interaction.output_text ?? "").trim();
    if (!reply) {
      res.status(502).json({ error: "Gemini returned an empty response. Please try again." });
      return;
    }

    res.json({ reply });
  } catch (err) {
    const status = getHttpStatus(err);
    const message = extractApiErrorMessage(err);
    console.error("[/api/ask] Error:", status, message);

    if (status === 403 || message.includes("API_KEY_INVALID")) {
      res.status(status).json({
        error: "Please check your Gemini API key in Settings > Secrets.",
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: "Rate limit reached. Please wait a moment and try again.",
      });
      return;
    }

    res.status(status).json({ error: message });
  }
});

app.post("/api/voice", async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "Gemini API key is not configured. Check Settings > Secrets.",
      });
      return;
    }

    const body = req.body as { text?: unknown };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      res.status(400).json({ error: "Text is required to generate voice audio." });
      return;
    }
    if (text.length > 1600) {
      res.status(400).json({ error: "Text is too long for voice synthesis." });
      return;
    }

    const synthesizeMaleVoice = async (language: string) =>
      audioAi.interactions.create({
        model: "gemini-3.8-flash-lite-tts",
        input: [
          {
            type: "text",
            text,
            annotations: [
              {
                type: "speech_metadata",
                style:
                  "Calm, refined, articulate British gentleman AI assistant; warm baritone male voice, poised and measured pacing",
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [
            {
              language,
              voice: "Charon",
            },
          ],
        },
        store: false,
      });

    let interaction;
    try {
      interaction = await synthesizeMaleVoice("en-GB");
    } catch (localeErr) {
      const status = getHttpStatus(localeErr);
      if (status === 400) {
        console.warn("[/api/voice] Retrying with en-US locale for Charon voice");
        interaction = await synthesizeMaleVoice("en-US");
      } else {
        throw localeErr;
      }
    }

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: "Voice service returned empty audio." });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || "audio/wav",
    });
  } catch (err) {
    const status = getHttpStatus(err);
    const message = extractApiErrorMessage(err);
    console.error("[/api/voice] Error:", status, message);

    if (status === 403 || message.includes("API_KEY_INVALID")) {
      res.status(status).json({
        error: "Please check your Gemini API key in Settings > Secrets.",
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: "Rate limit reached while generating voice. Please wait a moment.",
      });
      return;
    }

    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
        watch: process.env.DISABLE_HMR === "true" ? null : {},
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Jarvis server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
