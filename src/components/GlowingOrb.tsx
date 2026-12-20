import type { OrbState } from "../types";

interface GlowingOrbProps {
  state: OrbState;
  audioLevel?: number; // 0..1 from mic or speaking cadence
  size?: number;
  className?: string;
}

const MASK_IMAGE_SRC = "/src/assets/images/jarvis_mask_open_1797783690013.jpg";

export function GlowingOrb({
  state,
  audioLevel = 0,
  size = 160,
  className = "",
}: GlowingOrbProps) {
  const lvl = Math.max(0, Math.min(1, audioLevel));

  const isCompact = size <= 68;
  const isSpeaking = state === "speaking";
  const isListening = state === "listening";
  const isThinking = state === "thinking";
  const isCapturing = state === "capturing";
  const isError = state === "error";

  // Luminous light intensity calibrated per state — strongest and breathing when Jarvis speaks
  const speakingBoost = isSpeaking ? 0.68 + lvl * 0.32 : 0;

  const coreColor = isError
    ? "rgba(251, 191, 36, 0.95)"
    : isThinking
      ? "rgba(165, 180, 252, 0.95)"
      : "rgba(125, 211, 252, 0.98)";

  const outerColor = isError
    ? "rgba(217, 119, 6, 0.55)"
    : isThinking
      ? "rgba(99, 102, 241, 0.55)"
      : "rgba(14, 165, 233, 0.65)";

  const eyeOpacity = isSpeaking
    ? Math.min(1, 0.72 + lvl * 0.35)
    : isCapturing
      ? 1
      : isListening
        ? 0.58 + lvl * 0.34
        : isThinking
          ? 0.74
          : isError
            ? 0.62
            : 0.24;

  const seamOpacity = isSpeaking
    ? Math.min(1, 0.62 + lvl * 0.42)
    : isCapturing
      ? 0.85
      : isListening
        ? 0.34 + lvl * 0.28
        : isThinking
          ? 0.5
          : isError
            ? 0.35
            : 0.08;

  const mouthLightOpacity = isSpeaking
    ? Math.min(1, 0.55 + lvl * 0.48)
    : isCapturing
      ? 0.42
      : 0;

  const haloBackground = isError
    ? "radial-gradient(ellipse 52% 58% at 50% 50%, rgba(251,191,36,0.42) 0%, rgba(180,83,9,0.16) 46%, transparent 74%)"
    : isThinking
      ? "radial-gradient(ellipse 52% 58% at 50% 50%, rgba(129,140,248,0.44) 0%, rgba(56,189,248,0.18) 46%, transparent 74%)"
      : isSpeaking
        ? "radial-gradient(ellipse 56% 62% at 50% 50%, rgba(56,189,248,0.58) 0%, rgba(14,165,233,0.26) 36%, rgba(245,198,105,0.16) 54%, transparent 76%)"
        : isListening
          ? "radial-gradient(ellipse 50% 56% at 50% 50%, rgba(56,189,248,0.34) 0%, rgba(245,198,105,0.12) 48%, transparent 74%)"
          : "radial-gradient(ellipse 46% 52% at 50% 50%, rgba(245,198,105,0.18) 0%, rgba(56,189,248,0.12) 46%, transparent 72%)";

  const rimGlow = isSpeaking
    ? `drop-shadow(0 0 ${12 + Math.round(lvl * 14)}px rgba(56,189,248,${(0.45 + lvl * 0.4).toFixed(2)})) drop-shadow(0 0 ${26 + Math.round(lvl * 20)}px rgba(14,165,233,${(0.26 + lvl * 0.28).toFixed(2)})) drop-shadow(0 18px 34px rgba(0,0,0,0.85))`
    : isThinking
      ? "drop-shadow(0 0 18px rgba(129,140,248,0.45)) drop-shadow(0 16px 32px rgba(0,0,0,0.85))"
      : isListening
        ? `drop-shadow(0 0 ${10 + Math.round(lvl * 10)}px rgba(56,189,248,${(0.26 + lvl * 0.28).toFixed(2)})) drop-shadow(0 16px 32px rgba(0,0,0,0.85))`
        : isError
          ? "drop-shadow(0 0 16px rgba(251,191,36,0.38)) drop-shadow(0 16px 32px rgba(0,0,0,0.85))"
          : isCapturing
            ? "drop-shadow(0 0 24px rgba(224,242,254,0.75)) drop-shadow(0 16px 32px rgba(0,0,0,0.82))"
            : "drop-shadow(0 10px 22px rgba(0,0,0,0.82))";

  const imageBrightness = isCapturing
    ? 1.24
    : isSpeaking
      ? 1.06 + lvl * 0.08
      : isListening
        ? 1.04 + lvl * 0.04
        : 1.03;

  return (
    <div
      className={`relative flex items-center justify-center pointer-events-none select-none ${className}`}
      style={{
        width: size,
        height: size,
      }}
      aria-hidden="true"
    >
      {/* Atmospheric ambient glow behind the sculpted mask silhouette */}
      <div
        className={`absolute pointer-events-none transition-all duration-300 ${
          isSpeaking ? "animate-speaking-glow-halo" : isListening || isThinking ? "animate-orb-halo" : ""
        }`}
        style={{
          width: size * 1.95,
          height: size * 1.85,
          background: haloBackground,
          opacity: isSpeaking ? 0.85 + lvl * 0.15 : isCompact ? 0.72 : 0.9,
          transform: `scale(${isSpeaking ? 1.04 + lvl * 0.18 : 1 + lvl * 0.08})`,
        }}
      />

      {/* Secondary soft vertical speaking backlight beam aligned tightly to the helmet */}
      {!isCompact && isSpeaking && (
        <div
          className="absolute pointer-events-none rounded-full animate-speaking-glow-pulse"
          style={{
            width: size * 0.78,
            height: size * 1.02,
            background:
              "radial-gradient(ellipse at center, rgba(125,211,252,0.52) 0%, rgba(56,189,248,0.22) 52%, transparent 78%)",
            filter: "blur(18px)",
            opacity: speakingBoost,
          }}
        />
      )}

      {/* Quiet, razor-sharp elliptical helmet housing preserving opaque brushed gold & crimson armor */}
      <div
        className={`relative z-10 w-full h-full ${isCompact ? "" : "animate-mask-poise"}`}
        style={{
          filter: rimGlow,
          transition: "filter 180ms ease-out",
        }}
      >
        {/* Opaque feathered silhouette mask so dark carbon fiber & shadows stay rich over any TV scene */}
        <div
          className="relative w-full h-full"
          style={{
            WebkitMaskImage:
              "radial-gradient(ellipse 35% 47.5% at 50% 49.5%, #000 89%, rgba(0,0,0,0.82) 95%, transparent 100%)",
            maskImage:
              "radial-gradient(ellipse 35% 47.5% at 50% 49.5%, #000 89%, rgba(0,0,0,0.82) 95%, transparent 100%)",
          }}
        >
          <img
            src={MASK_IMAGE_SRC}
            alt="Jarvis open robotic mask"
            referrerPolicy="no-referrer"
            draggable={false}
            className="w-full h-full object-contain select-none"
            style={{
              filter: `brightness(${imageBrightness}) contrast(1.08) saturate(1.06)`,
              transition: "filter 160ms ease-out",
            }}
          />

          {/* LEFT eye optical slit glow */}
          <div
            className={`absolute rounded-full pointer-events-none ${isSpeaking ? "animate-speaking-light" : ""}`}
            style={{
              left: "28.4%",
              top: "44.2%",
              width: "15.8%",
              height: "6.4%",
              transform: "rotate(9deg)",
              background: `radial-gradient(ellipse at center, #ffffff 0%, ${coreColor} 45%, ${outerColor} 72%, transparent 95%)`,
              filter: `blur(${isCompact ? 2.5 : 5}px)`,
              mixBlendMode: "screen",
              opacity: eyeOpacity,
              transition: "opacity 120ms ease-out",
            }}
          />

          {/* RIGHT eye optical slit glow */}
          <div
            className={`absolute rounded-full pointer-events-none ${isSpeaking ? "animate-speaking-light" : ""}`}
            style={{
              right: "28.4%",
              top: "44.2%",
              width: "15.8%",
              height: "6.4%",
              transform: "rotate(-9deg)",
              background: `radial-gradient(ellipse at center, #ffffff 0%, ${coreColor} 45%, ${outerColor} 72%, transparent 95%)`,
              filter: `blur(${isCompact ? 2.5 : 5}px)`,
              mixBlendMode: "screen",
              opacity: eyeOpacity,
              transition: "opacity 120ms ease-out",
            }}
          />

          {/* Sharp inner white-cyan optical filament inside both eyes when speaking */}
          {isSpeaking && (
            <>
              <div
                className="absolute rounded-full pointer-events-none"
                style={{
                  left: "30.5%",
                  top: "45.6%",
                  width: "12%",
                  height: "3%",
                  transform: "rotate(9deg)",
                  background: "linear-gradient(90deg, rgba(255,255,255,0.4), #ffffff, rgba(255,255,255,0.5))",
                  filter: `blur(${isCompact ? 1 : 2}px)`,
                  opacity: 0.72 + lvl * 0.28,
                }}
              />
              <div
                className="absolute rounded-full pointer-events-none"
                style={{
                  right: "30.5%",
                  top: "45.6%",
                  width: "12%",
                  height: "3%",
                  transform: "rotate(-9deg)",
                  background: "linear-gradient(270deg, rgba(255,255,255,0.4), #ffffff, rgba(255,255,255,0.5))",
                  filter: `blur(${isCompact ? 1 : 2}px)`,
                  opacity: 0.72 + lvl * 0.28,
                }}
              />
            </>
          )}

          {/* Forehead V-chevron glowing seam lights matching the parted carbon-fiber armor */}
          <div
            className={`absolute pointer-events-none ${isSpeaking ? "animate-speaking-light-delay" : ""}`}
            style={{
              left: "35.5%",
              top: "20%",
              width: "29%",
              height: "18%",
              background: `radial-gradient(ellipse 68% 58% at 50% 42%, ${coreColor} 0%, ${outerColor} 45%, transparent 78%)`,
              filter: `blur(${isCompact ? 4 : 9}px)`,
              mixBlendMode: "screen",
              opacity: seamOpacity,
              transition: "opacity 160ms ease-out",
            }}
          />

          {/* Left & Right upper forehead diagonal seam lights */}
          <div
            className={`absolute rounded-full pointer-events-none ${isSpeaking ? "animate-speaking-light-delay" : ""}`}
            style={{
              left: "35%",
              top: "29.5%",
              width: "9.5%",
              height: "1.8%",
              transform: "rotate(66deg)",
              background: `linear-gradient(90deg, transparent, #ffffff, ${coreColor}, transparent)`,
              filter: `blur(${isCompact ? 1 : 2.5}px)`,
              mixBlendMode: "screen",
              opacity: seamOpacity,
            }}
          />
          <div
            className={`absolute rounded-full pointer-events-none ${isSpeaking ? "animate-speaking-light-delay" : ""}`}
            style={{
              right: "35%",
              top: "29.5%",
              width: "9.5%",
              height: "1.8%",
              transform: "rotate(-66deg)",
              background: `linear-gradient(270deg, transparent, #ffffff, ${coreColor}, transparent)`,
              filter: `blur(${isCompact ? 1 : 2.5}px)`,
              mixBlendMode: "screen",
              opacity: seamOpacity,
            }}
          />

          {/* Lower cheek/jaw side vent glowing lights */}
          <div
            className={`absolute rounded-full pointer-events-none ${isSpeaking ? "animate-speaking-light" : ""}`}
            style={{
              left: "24.8%",
              top: "62.5%",
              width: "8%",
              height: "1.8%",
              transform: "rotate(56deg)",
              background: `linear-gradient(90deg, transparent, ${coreColor}, transparent)`,
              filter: `blur(${isCompact ? 1.5 : 3}px)`,
              mixBlendMode: "screen",
              opacity: seamOpacity * 0.9,
            }}
          />
          <div
            className={`absolute rounded-full pointer-events-none ${isSpeaking ? "animate-speaking-light" : ""}`}
            style={{
              right: "24.8%",
              top: "62.5%",
              width: "8%",
              height: "1.8%",
              transform: "rotate(-56deg)",
              background: `linear-gradient(270deg, transparent, ${coreColor}, transparent)`,
              filter: `blur(${isCompact ? 1.5 : 3}px)`,
              mixBlendMode: "screen",
              opacity: seamOpacity * 0.9,
            }}
          />

          {/* Subtle glowing mouth-seam light strip when Jarvis speaks (no bouncing bars) */}
          {mouthLightOpacity > 0 && (
            <div
              className="absolute rounded-full pointer-events-none animate-speaking-light"
              style={{
                left: "38%",
                top: "74.6%",
                width: "24%",
                height: "2.4%",
                background: `radial-gradient(ellipse at center, #ffffff 0%, ${coreColor} 45%, ${outerColor} 78%, transparent 100%)`,
                filter: `blur(${isCompact ? 1.5 : 4}px)`,
                mixBlendMode: "screen",
                opacity: mouthLightOpacity,
                transition: "opacity 120ms ease-out",
              }}
            />
          )}

          {/* Crisp luminous visor light sweep across the eyes while thinking */}
          {isThinking && (
            <div
              className="absolute pointer-events-none overflow-hidden"
              style={{
                left: "25%",
                top: "42.5%",
                width: "50%",
                height: "10%",
                mixBlendMode: "screen",
              }}
            >
              <div
                className="h-full w-[38%] animate-mask-scan"
                style={{
                  background:
                    "linear-gradient(90deg, transparent 0%, rgba(165,180,252,0.45) 35%, rgba(255,255,255,0.95) 50%, rgba(125,211,252,0.45) 65%, transparent 100%)",
                  filter: "blur(3px)",
                }}
              />
            </div>
          )}

          {/* Subtle specular flash on single-frame screen capture */}
          {isCapturing && (
            <div
              className="absolute inset-0 pointer-events-none animate-capture-flash"
              style={{
                background:
                  "radial-gradient(circle at 50% 47%, rgba(255,255,255,0.78) 0%, rgba(125,211,252,0.3) 38%, transparent 72%)",
                mixBlendMode: "screen",
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
