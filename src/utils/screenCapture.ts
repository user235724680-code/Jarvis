import type { CaptureResult } from "../types";

const MAX_CAPTURE_WIDTH = 1024;
const JPEG_QUALITY = 0.78;

interface FrameStats {
  meanLuminance: number;
  variance: number;
  isProtected: boolean;
}

/**
 * Inspects a grid of pixels from a captured frame to detect DRM-protected
 * black/empty frames returned by MediaProjection or screen capture APIs.
 */
function analyzeCanvasForDrm(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): FrameStats {
  if (width === 0 || height === 0) {
    return { meanLuminance: 0, variance: 0, isProtected: true };
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Sample roughly 900 evenly distributed pixels for ultra-fast detection
  const stride = Math.max(4, Math.floor((width * height) / 900) * 4);
  let sum = 0;
  let sumSq = 0;
  let alphaSum = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += stride) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    sumSq += lum * lum;
    alphaSum += a;
    count += 1;
  }

  if (count === 0) {
    return { meanLuminance: 0, variance: 0, isProtected: true };
  }

  const meanLuminance = sum / count;
  const variance = Math.max(0, sumSq / count - meanLuminance * meanLuminance);
  const meanAlpha = alphaSum / count;

  // DRM / HDCP blank frames typically return pure black (0,0,0) or transparent (alpha=0)
  const isProtected = meanAlpha < 8 || (meanLuminance < 4.5 && variance < 10);

  return {
    meanLuminance: Number(meanLuminance.toFixed(1)),
    variance: Number(variance.toFixed(1)),
    isProtected,
  };
}

function estimateBase64Bytes(base64: string): number {
  const cleaned = base64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  return Math.floor((cleaned.length * 3) / 4);
}

function fitDimensions(srcWidth: number, srcHeight: number): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: 0, height: 0 };
  }
  if (srcWidth <= MAX_CAPTURE_WIDTH) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) };
  }
  const scale = MAX_CAPTURE_WIDTH / srcWidth;
  return {
    width: Math.round(srcWidth * scale),
    height: Math.round(srcHeight * scale),
  };
}

export function captureFrameFromImage(
  imgEl: HTMLImageElement,
  sourceLabel: string
): CaptureResult {
  const { width, height } = fitDimensions(
    imgEl.naturalWidth || imgEl.width,
    imgEl.naturalHeight || imgEl.height
  );

  if (width === 0 || height === 0) {
    return createProtectedFrame(sourceLabel);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return createProtectedFrame(sourceLabel);
  }

  try {
    ctx.drawImage(imgEl, 0, 0, width, height);
    const stats = analyzeCanvasForDrm(ctx, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");

    return {
      base64: stats.isProtected ? "" : base64,
      dataUrl: stats.isProtected ? "" : dataUrl,
      mimeType: "image/jpeg",
      width,
      height,
      sizeBytes: stats.isProtected ? 0 : estimateBase64Bytes(base64),
      meanLuminance: stats.meanLuminance,
      variance: stats.variance,
      isProtected: stats.isProtected,
      sourceLabel,
    };
  } catch {
    return createProtectedFrame(sourceLabel);
  }
}

export function captureFrameFromVideo(
  videoEl: HTMLVideoElement,
  sourceLabel: string
): CaptureResult {
  const { width, height } = fitDimensions(videoEl.videoWidth, videoEl.videoHeight);
  if (width === 0 || height === 0 || videoEl.readyState < 2) {
    return createProtectedFrame(sourceLabel);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return createProtectedFrame(sourceLabel);
  }

  try {
    ctx.drawImage(videoEl, 0, 0, width, height);
    const stats = analyzeCanvasForDrm(ctx, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");

    return {
      base64: stats.isProtected ? "" : base64,
      dataUrl: stats.isProtected ? "" : dataUrl,
      mimeType: "image/jpeg",
      width,
      height,
      sizeBytes: stats.isProtected ? 0 : estimateBase64Bytes(base64),
      meanLuminance: stats.meanLuminance,
      variance: stats.variance,
      isProtected: stats.isProtected,
      sourceLabel,
    };
  } catch {
    return createProtectedFrame(sourceLabel);
  }
}

export function createProtectedFrame(sourceLabel = "Protected stream"): CaptureResult {
  // Run the actual DRM luminance check over a blank canvas to match production flow
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const stats = analyzeCanvasForDrm(ctx, canvas.width, canvas.height);
    return {
      base64: "",
      dataUrl: "",
      mimeType: "image/jpeg",
      width: 640,
      height: 360,
      sizeBytes: 0,
      meanLuminance: stats.meanLuminance,
      variance: stats.variance,
      isProtected: true,
      sourceLabel,
    };
  }

  return {
    base64: "",
    dataUrl: "",
    mimeType: "image/jpeg",
    width: 640,
    height: 360,
    sizeBytes: 0,
    meanLuminance: 0,
    variance: 0,
    isProtected: true,
    sourceLabel,
  };
}
