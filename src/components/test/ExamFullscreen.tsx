"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Keeps the exam in fullscreen. Browsers only enter fullscreen after a click, so the
 * student is shown a button; leaving fullscreen (Esc) covers the test again and is
 * logged as a violation. Fullscreen is left when the exam page closes.
 */
export default function ExamFullscreen({ attemptId }: { attemptId?: string }) {
  const [isFull, setIsFull] = useState(true);
  const [supported, setSupported] = useState(true);
  const entered = useRef(false);

  useEffect(() => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (!el.requestFullscreen && !el.webkitRequestFullscreen) {
      setSupported(false);
      return;
    }
    const current = () => !!(document.fullscreenElement || (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement);
    setIsFull(current());
    const onChange = () => {
      const full = current();
      setIsFull(full);
      if (full) entered.current = true;
      else if (entered.current && attemptId) {
        fetch("/api/violations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attemptId, type: "FULLSCREEN_EXIT", detail: "Tam ekrandan çıxıb" }),
        }).catch(() => {});
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      if (current()) document.exitFullscreen?.().catch(() => {});
    };
  }, [attemptId]);

  const enter = () => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else el.webkitRequestFullscreen?.();
  };

  if (!supported || isFull) return null;
  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/80">
      <div className="w-full max-w-sm rounded-lg bg-white p-6 text-center shadow-2xl">
        <div className="mb-3 text-4xl">⛶</div>
        <h2 className="mb-2 text-lg font-bold text-gray-900">
          {entered.current ? "Tam ekrandan çıxdınız" : "İmtahan tam ekranda keçirilir"}
        </h2>
        <p className="mb-4 text-sm text-gray-600">
          {entered.current
            ? "Davam etmək üçün tam ekrana qayıdın. Tam ekrandan çıxmaq qeydə alınır."
            : "Testə başlamaq üçün tam ekrana keçin."}
        </p>
        <button
          onClick={enter}
          className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90"
        >
          Tam ekrana keç
        </button>
      </div>
    </div>
  );
}
