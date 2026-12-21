"use client";

// Browser-side store for exam answers. Backed by SQLite (WebAssembly + OPFS) in a worker,
// with a localStorage fallback when workers or OPFS are unavailable.

export type AnswerKind = "answer" | "writing";

export interface StoredAnswer {
  kind: AnswerKind;
  itemId: string;
  value: string;
  updatedAt: number;
  syncedAt: number | null;
}

export interface AttemptState {
  submitRequestedAt: number | null;
  closedAt: number | null;
  unsynced: number;
}

export interface PendingAttempt {
  attemptId: string;
  submitRequestedAt: number | null;
  unsynced: number;
}

interface Store {
  mode: () => Promise<string>;
  ensureAttempt: (attemptId: string, testId?: string) => Promise<void>;
  put: (attemptId: string, kind: AnswerKind, itemId: string, value: string) => Promise<void>;
  list: (attemptId: string) => Promise<StoredAnswer[]>;
  markSynced: (attemptId: string, items: { kind: AnswerKind; itemId: string; value: string }[]) => Promise<void>;
  requestSubmit: (attemptId: string) => Promise<void>;
  markClosed: (attemptId: string) => Promise<void>;
  attemptState: (attemptId: string) => Promise<AttemptState | null>;
  pending: () => Promise<PendingAttempt[]>;
}

function workerStore(): Store {
  const worker = new Worker("/offline/answers-worker.mjs", { type: "module" });
  let seq = 0;
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  worker.onmessage = (e) => {
    const { id, ok, result, error } = e.data;
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (ok) w.resolve(result);
    else w.reject(new Error(error));
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || "worker error"));
    waiting.clear();
  };
  const call = (op: string, args?: unknown) =>
    new Promise<any>((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, op, args });
    });

  return {
    mode: async () => (await call("info")).mode,
    ensureAttempt: (attemptId, testId) => call("ensureAttempt", { attemptId, testId }),
    put: (attemptId, kind, itemId, value) => call("put", { attemptId, kind, itemId, value }),
    list: (attemptId) => call("list", { attemptId }),
    markSynced: (attemptId, items) => call("markSynced", { attemptId, items }),
    requestSubmit: (attemptId) => call("requestSubmit", { attemptId }),
    markClosed: (attemptId) => call("markClosed", { attemptId }),
    attemptState: (attemptId) => call("attemptState", { attemptId }),
    pending: () => call("pending"),
  };
}

// Same behaviour on top of localStorage, used only if the SQLite worker cannot start.
function localStore(): Store {
  const KEY = "ielts-offline-v1";
  type Data = {
    answers: Record<string, StoredAnswer & { attemptId: string }>;
    attempts: Record<string, { submitRequestedAt: number | null; closedAt: number | null }>;
  };
  const load = (): Data => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "") as Data;
    } catch {
      return { answers: {}, attempts: {} };
    }
  };
  const save = (d: Data) => localStorage.setItem(KEY, JSON.stringify(d));
  const k = (a: string, kind: string, item: string) => `${a}|${kind}|${item}`;
  const unsynced = (d: Data, a: string) =>
    Object.values(d.answers).filter((x) => x.attemptId === a && x.syncedAt === null).length;

  return {
    mode: async () => "localStorage",
    ensureAttempt: async (attemptId) => {
      const d = load();
      d.attempts[attemptId] ??= { submitRequestedAt: null, closedAt: null };
      save(d);
    },
    put: async (attemptId, kind, itemId, value) => {
      const d = load();
      const cur = d.answers[k(attemptId, kind, itemId)];
      if (cur && cur.value === value) return;
      d.answers[k(attemptId, kind, itemId)] = { attemptId, kind, itemId, value, updatedAt: Date.now(), syncedAt: null };
      d.attempts[attemptId] ??= { submitRequestedAt: null, closedAt: null };
      save(d);
    },
    list: async (attemptId) => Object.values(load().answers).filter((x) => x.attemptId === attemptId),
    markSynced: async (attemptId, items) => {
      const d = load();
      for (const it of items) {
        const cur = d.answers[k(attemptId, it.kind, it.itemId)];
        if (cur && cur.value === it.value) cur.syncedAt = Date.now();
      }
      save(d);
    },
    requestSubmit: async (attemptId) => {
      const d = load();
      d.attempts[attemptId] ??= { submitRequestedAt: null, closedAt: null };
      d.attempts[attemptId].submitRequestedAt ??= Date.now();
      save(d);
    },
    markClosed: async (attemptId) => {
      const d = load();
      if (d.attempts[attemptId]) d.attempts[attemptId].closedAt = Date.now();
      save(d);
    },
    attemptState: async (attemptId) => {
      const d = load();
      const a = d.attempts[attemptId];
      return a ? { ...a, unsynced: unsynced(d, attemptId) } : null;
    },
    pending: async () => {
      const d = load();
      return Object.entries(d.attempts)
        .filter(([id, a]) => !a.closedAt && (a.submitRequestedAt || unsynced(d, id) > 0))
        .map(([attemptId, a]) => ({ attemptId, submitRequestedAt: a.submitRequestedAt, unsynced: unsynced(d, attemptId) }));
    },
  };
}

let instance: Promise<Store> | null = null;

// One store per tab: the OPFS database allows a single open connection.
export function getAnswerStore(): Promise<Store> {
  if (!instance) {
    instance = (async () => {
      try {
        const s = workerStore();
        const mode = await Promise.race([
          s.mode(),
          new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000)),
        ]);
        if (mode === "memory") console.warn("[offline] SQLite in memory only; also mirroring to localStorage");
        return mode === "memory" ? mirrored(s, localStore()) : s;
      } catch (err) {
        console.warn("[offline] SQLite unavailable, using localStorage", err);
        return localStore();
      }
    })();
  }
  return instance;
}

// Writes go to both stores; reads come from the durable one.
function mirrored(primary: Store, durable: Store): Store {
  return {
    ...durable,
    mode: async () => "memory+localStorage",
    put: async (...a) => { await primary.put(...a).catch(() => {}); await durable.put(...a); },
  };
}
