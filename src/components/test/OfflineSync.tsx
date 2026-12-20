"use client";

import { useEffect } from "react";
import { syncAllPending } from "@/lib/offline/sync";

// Mounted on every student page: whenever the connection returns, upload anything that was
// saved locally while offline (including tests submitted without a connection).
export function OfflineSync() {
  useEffect(() => {
    const run = () => { syncAllPending().catch(() => {}); };
    run();
    window.addEventListener("online", run);
    const timer = setInterval(run, 30000);
    return () => {
      window.removeEventListener("online", run);
      clearInterval(timer);
    };
  }, []);
  return null;
}
