import { useState, useEffect } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import { ANDROID_CODE_KIT } from "../data/androidCodeKit";
import type { AndroidFile } from "../types";

interface AndroidCodeModalProps {
  open: boolean;
  onClose: () => void;
}

export function AndroidCodeModal({ open, onClose }: AndroidCodeModalProps) {
  const [selectedId, setSelectedId] = useState<string>(ANDROID_CODE_KIT[1].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeFile: AndroidFile =
    ANDROID_CODE_KIT.find((f) => f.id === selectedId) ?? ANDROID_CODE_KIT[0];

  const handleCopy = async (file: AndroidFile) => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedId(file.id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === file.id ? null : cur));
      }, 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownload = (file: AndroidFile) => {
    const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 backdrop-blur-md p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Android TV Kotlin source files"
      onClick={onClose}
    >
      <div
        className="tv-glass-panel w-full max-w-5xl max-h-[86vh] rounded-[28px] overflow-hidden flex flex-col animate-text-arrive"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-5 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-white tracking-tight">
              Android TV Source Kit
            </h2>
            <p className="text-sm text-white/60 truncate mt-0.5">
              Kotlin &amp; Jetpack Compose files implementing MediaProjection, SpeechRecognizer, multimodal Gemini, and male voice playback.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tv-glass-control tv-focus-ring flex h-10 w-10 items-center justify-center rounded-full text-white/80 hover:text-white shrink-0 transition-colors cursor-pointer"
            aria-label="Close source kit"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* File selector tabs + actions */}
        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          <aside className="flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto p-3 border-b md:border-b-0 md:border-r border-white/10 md:w-64 shrink-0">
            {ANDROID_CODE_KIT.map((file) => {
              const active = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setSelectedId(file.id)}
                  className={`tv-focus-ring text-left px-3.5 py-2.5 rounded-xl transition-colors whitespace-nowrap md:whitespace-normal shrink-0 cursor-pointer ${
                    active
                      ? "bg-white/14 text-white"
                      : "text-white/65 hover:text-white hover:bg-white/8"
                  }`}
                >
                  <div className="font-mono text-[13px] font-medium truncate">
                    {file.filename}
                  </div>
                  <div className="hidden md:block text-[12px] text-white/45 mt-1 leading-snug line-clamp-2">
                    {file.summary}
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Code view */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#090B11]/65">
            <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-white/8">
              <span className="font-mono text-xs text-white/50 truncate">
                {activeFile.path}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(activeFile)}
                  className="tv-glass-control tv-focus-ring flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white/90 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  {copiedId === activeFile.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(activeFile)}
                  className="tv-glass-control tv-focus-ring flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white/90 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>
            <pre className="code-scroll flex-1 overflow-auto p-5 text-[12.5px] leading-relaxed text-[#E2E8F0] font-mono select-text">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
