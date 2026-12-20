"use client";

import { getAnswerStore, type AnswerKind } from "./answer-store";

export type SyncState =
  | "synced" // the server holds every local answer (and the attempt is completed, if requested)
  | "offline" // no connection; everything stays in the local database
  | "closed" // the server no longer accepts answers for this attempt
  | "forbidden" // the attempt belongs to another account
  | "error";

export interface SyncResult {
  state: SyncState;
  uploaded: number;
  completed: boolean;
  message?: string;
}

interface ServerState {
  status: string;
  answers: Record<string, string>;
  writing: Record<string, string>;
}

const running = new Map<string, Promise<SyncResult>>();

export function isOnline() {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

async function fetchState(attemptId: string): Promise<ServerState | { error: SyncState; message?: string }> {
  const res = await fetch(`/api/attempts/${attemptId}/sync`, { cache: "no-store" });
  if (res.status === 403 || res.status === 404) return { error: "forbidden" };
  if (!res.ok) return { error: "error", message: `HTTP ${res.status}` };
  return res.json();
}

/**
 * Asks the server what it already has for this attempt, uploads whatever is missing or
 * different, and, if the student pressed "finish", completes the attempt afterwards.
 * Safe to call repeatedly; concurrent calls for the same attempt share one run.
 */
export function syncAttempt(attemptId: string, opts: { complete?: boolean } = {}): Promise<SyncResult> {
  const prev = running.get(attemptId);
  const run = (prev ?? Promise.resolve()).catch(() => {}).then(() => doSync(attemptId, opts));
  running.set(attemptId, run);
  run.finally(() => {
    if (running.get(attemptId) === run) running.delete(attemptId);
  });
  return run;
}

async function doSync(attemptId: string, opts: { complete?: boolean }): Promise<SyncResult> {
  const store = await getAnswerStore();
  const local = await store.list(attemptId);
  const localState = await store.attemptState(attemptId);
  const complete = !!opts.complete || !!localState?.submitRequestedAt;
  if (localState?.closedAt) return { state: "synced", uploaded: 0, completed: true };
  if (!isOnline()) return { state: "offline", uploaded: 0, completed: false };

  try {
    const server = await fetchState(attemptId);
    if ("error" in server) return { state: server.error, uploaded: 0, completed: false, message: server.message };

    // An emptied essay is not uploaded (the server needs text); it counts as settled.
    const differs = (kind: AnswerKind, itemId: string, value: string) =>
      !(kind === "writing" && !value.trim()) &&
      ((kind === "answer" ? server.answers : server.writing)[itemId] ?? "") !== value;
    const toUpload = local.filter((a) => differs(a.kind, a.itemId, a.value));
    const confirmed = local.filter((a) => !differs(a.kind, a.itemId, a.value));

    if (server.status !== "IN_PROGRESS") {
      // Already completed on the server: nothing more can be accepted.
      await store.markSynced(attemptId, confirmed);
      await store.markClosed(attemptId);
      return toUpload.length === 0
        ? { state: "synced", uploaded: 0, completed: true }
        : { state: "closed", uploaded: 0, completed: true, message: `${toUpload.length} cavab imtahan bağlandıqdan sonra qəbul edilmədi` };
    }

    const answers = toUpload.filter((a) => a.kind === "answer");
    const writing = toUpload.filter((a) => a.kind === "writing");

    for (const w of writing) {
      const res = await fetch("/api/writing-submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attemptId, writingTaskId: w.itemId, content: w.value, wordCount: countWords(w.value) }),
      });
      if (!res.ok) return failure(res, writing.length + answers.length);
    }

    if (answers.length > 0 || complete) {
      const res = await fetch(`/api/attempts/${attemptId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: answers.map((a) => ({ questionId: a.itemId, userAnswer: a.value })),
          ...(complete ? { status: "COMPLETED" } : {}),
        }),
      });
      if (!res.ok) return failure(res, toUpload.length);
    }

    // Verify: read back what the server now holds before trusting it.
    const after = await fetchState(attemptId);
    if ("error" in after) return { state: after.error, uploaded: toUpload.length, completed: false };
    const ok = local.filter(
      (a) =>
        (a.kind === "writing" && !a.value.trim()) ||
        ((a.kind === "answer" ? after.answers : after.writing)[a.itemId] ?? "") === a.value
    );
    await store.markSynced(attemptId, ok);
    const done = after.status !== "IN_PROGRESS";
    if (done) await store.markClosed(attemptId);
    if (ok.length < local.length || (complete && !done)) {
      return { state: "error", uploaded: toUpload.length, completed: done, message: "Server bütün cavabları təsdiqləmədi" };
    }
    return { state: "synced", uploaded: toUpload.length, completed: done };
  } catch {
    // fetch throws when the connection drops mid-way
    return { state: isOnline() ? "error" : "offline", uploaded: 0, completed: false };
  }
}

async function failure(res: Response, n: number): Promise<SyncResult> {
  const body = await res.json().catch(() => ({}));
  if (res.status === 409) return { state: "closed", uploaded: 0, completed: true, message: body.error };
  if (res.status === 403) return { state: "forbidden", uploaded: 0, completed: false };
  return { state: "error", uploaded: 0, completed: false, message: body.error || `HTTP ${res.status} (${n} cavab gözləyir)` };
}

function countWords(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** Sends everything this browser still holds for any attempt (used after reconnecting). */
export async function syncAllPending(): Promise<SyncResult[]> {
  if (!isOnline()) return [];
  const store = await getAnswerStore();
  const pending = await store.pending();
  const results: SyncResult[] = [];
  for (const p of pending) results.push(await syncAttempt(p.attemptId, { complete: !!p.submitRequestedAt }));
  return results;
}
