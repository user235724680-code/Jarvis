export type OrbState =
  | "idle"
  | "capturing"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export interface TvScene {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  imageUrl?: string;
  isDrmProtected?: boolean;
  ambientGlow: string;
  samplePrompts: string[];
}

export interface CaptureResult {
  base64: string;
  dataUrl: string;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  sizeBytes: number;
  meanLuminance: number;
  variance: number;
  isProtected: boolean;
  sourceLabel: string;
}

export interface AndroidFile {
  id: string;
  filename: string;
  path: string;
  language: "kotlin" | "xml" | "gradle";
  summary: string;
  content: string;
}
