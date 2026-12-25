"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { countWords } from "@/lib/utils";
import { buildNumbering, formatRange, parseOptions, resolveSelections } from "@/lib/questions";
import { ProctorGuard } from "@/components/test/ProctorGuard";
import ExamFullscreen from "@/components/test/ExamFullscreen";
import { getAnswerStore } from "@/lib/offline/answer-store";
import { isOnline, syncAttempt, type SyncResult } from "@/lib/offline/sync";

interface Question {
  id: string;
  questionText: string;
  questionType: string;
  options: unknown;
  answerCount: number;
  imageUrl: string | null;
  section: number;
  passageText: string | null;
  passageTitle: string | null;
  instruction?: string | null;
  order: number;
  points: number;
}

interface AudioFile {
  id: string;
  filePath: string;
  duration: number | null;
  section: number;
  order: number;
}

interface WritingTask {
  id: string;
  taskType: string;
  prompt: string;
  imageUrl: string | null;
  minWords: number;
  maxWords: number;
}

interface Test {
  id: string;
  title: string;
  type: string;
  description: string | null;
  duration: number | null;
  questions: Question[];
  audioFiles: AudioFile[];
  writingTasks: WritingTask[];
}

interface Attempt {
  id: string;
  status: string;
  test: {
    id: string;
    title: string;
    type: string;
    duration: number | null;
  };
}

export default function TestTakingPage() {
  const params = useParams();
  const router = useRouter();
  const testId = params.testId as string;

  const STORAGE_KEY = `ielts-test-${testId}`;

  const [test, setTest] = useState<Test | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}-answers`);
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });
  const [writingContent, setWritingContent] = useState<Record<string, string>>(
    () => {
      if (typeof window === "undefined") return {};
      try {
        const saved = localStorage.getItem(`${STORAGE_KEY}-writing`);
        return saved ? JSON.parse(saved) : {};
      } catch { return {}; }
    }
  );
  const [currentQuestion, setCurrentQuestion] = useState(0);
  // Reading shows one passage at a time, as in the computer-based IELTS.
  const [readingPart, setReadingPart] = useState<number | null>(null);

  // Exam mode: the app menu is hidden while a test is open (see globals.css).
  useEffect(() => {
    document.body.dataset.examMode = "1";
    return () => {
      delete document.body.dataset.examMode;
    };
  }, []);
  const [timeLeft, setTimeLeft] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}-timeLeft`);
      return saved ? parseInt(saved) : null;
    } catch { return null; }
  });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [examDeadline, setExamDeadline] = useState<Date | null>(null);
  const [examTimeLeft, setExamTimeLeft] = useState<string | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  // Offline support: every change goes to the local SQLite store first, then to the server.
  const [online, setOnline] = useState(true);
  const [unsynced, setUnsynced] = useState(0);
  const [submitPending, setSubmitPending] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const syncTimer = useRef<NodeJS.Timeout | null>(null);

  // Fetch exam schedule deadline
  useEffect(() => {
    async function fetchSchedule() {
      try {
        const res = await fetch("/api/exam-schedules/active");
        if (!res.ok) return;
        const data = await res.json();
        if (!data) return;
        // API returns array — find the active schedule
        const schedules = Array.isArray(data) ? data : [data];
        const now = new Date();
        for (const s of schedules) {
          if (!s.examDate || !s.endTime) continue;
          const dateStr = new Date(s.examDate).toISOString().split("T")[0];
          const start = new Date(`${dateStr}T${s.startTime}:00`);
          const end = new Date(`${dateStr}T${s.endTime}:00`);
          if (end.getTime() <= start.getTime()) end.setDate(end.getDate() + 1);
          if (now >= start && now <= end) {
            setExamDeadline(end);
            return;
          }
        }
      } catch {}
    }
    fetchSchedule();
  }, []);

  // Exam deadline countdown + auto-submit
  useEffect(() => {
    if (!examDeadline) return;
    const interval = setInterval(() => {
      const now = new Date();
      const diff = examDeadline.getTime() - now.getTime();
      if (diff <= 0) {
        setExamTimeLeft("Vaxt bitdi!");
        clearInterval(interval);
        // Auto submit
        if (attempt && !submitting) {
          handleSubmit();
        }
        return;
      }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setExamTimeLeft(`${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`);
    }, 1000);
    return () => clearInterval(interval);
  }, [examDeadline, attempt, submitting]);

  // Auto-save to localStorage
  useEffect(() => {
    if (Object.keys(answers).length > 0) {
      localStorage.setItem(`${STORAGE_KEY}-answers`, JSON.stringify(answers));
    }
  }, [answers, STORAGE_KEY]);

  useEffect(() => {
    if (Object.keys(writingContent).length > 0) {
      localStorage.setItem(`${STORAGE_KEY}-writing`, JSON.stringify(writingContent));
    }
  }, [writingContent, STORAGE_KEY]);

  useEffect(() => {
    if (timeLeft !== null) {
      localStorage.setItem(`${STORAGE_KEY}-timeLeft`, timeLeft.toString());
    }
  }, [timeLeft, STORAGE_KEY]);

  // Fetch test data
  useEffect(() => {
    async function fetchTest() {
      try {
        const res = await fetch(`/api/tests/${testId}`);
        if (!res.ok) throw new Error("Test tapılmadı");
        const data = await res.json();
        setTest(data);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Xəta baş verdi");
        setLoading(false);
      }
    }
    fetchTest();
  }, [testId]);

  // Start attempt
  useEffect(() => {
    if (!test) return;

    async function startAttempt() {
      try {
        const res = await fetch("/api/attempts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ testId: test!.id }),
        });
        if (!res.ok) {
          const data = await res.json();
          if (res.status === 409) {
            setError("Bu testi bugun artiq tamamlamisiniz.");
            setLoading(false);
            return;
          }
          throw new Error(data.error || "Cəhd başladıla bilmədi");
        }
        const isNewAttempt = res.status === 201;
        const data = await res.json();
        setAttempt(data);

        if (test!.duration) {
          if (isNewAttempt) {
            // New attempt: always start from full duration, clear stale localStorage
            localStorage.removeItem(`${STORAGE_KEY}-timeLeft`);
            setTimeLeft(test!.duration * 60);
          } else if (timeLeft === null) {
            // Resumed in-progress attempt with no saved time
            setTimeLeft(test!.duration * 60);
          }
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Xəta baş verdi");
      } finally {
        setLoading(false);
      }
    }
    startAttempt();
  }, [test]);

  // Timer countdown
  useEffect(() => {
    if (timeLeft === null || timeLeft <= 0) return;

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev === null || prev <= 1) {
          if (timerRef.current) clearInterval(timerRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timeLeft !== null]);

  // The test timer never runs past the end of the exam: with 45 minutes of the exam left,
  // a 60-minute test starts at 45:00.
  useEffect(() => {
    if (!examDeadline || timeLeft === null) return;
    const remaining = Math.max(0, Math.floor((examDeadline.getTime() - Date.now()) / 1000));
    if (timeLeft > remaining) setTimeLeft(remaining);
  }, [examDeadline, timeLeft]);

  // When the exam ends before the test would, the test timer already counts down to the
  // exam's end, so a second "exam" countdown would only confuse: show it only when it differs.
  const examLeftSec = examDeadline ? Math.max(0, Math.floor((examDeadline.getTime() - Date.now()) / 1000)) : null;
  const showExamClock = !!examTimeLeft && (timeLeft === null || examLeftSec === null || examLeftSec > timeLeft + 60);

  // Auto-submit when timer reaches 0
  useEffect(() => {
    if (timeLeft === 0 && attempt && !submitting) {
      handleSubmit();
    }
  }, [timeLeft]);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const refreshUnsynced = useCallback(async (attemptId: string) => {
    const st = await (await getAnswerStore()).attemptState(attemptId);
    setUnsynced(st?.unsynced ?? 0);
  }, []);

  const runSync = useCallback(async (complete = false): Promise<SyncResult | null> => {
    if (!attempt) return null;
    const result = await syncAttempt(attempt.id, { complete });
    setOnline(isOnline() && result.state !== "offline");
    if (result.message) setSyncMessage(result.message);
    await refreshUnsynced(attempt.id);
    return result;
  }, [attempt, refreshUnsynced]);

  const scheduleSync = useCallback(() => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => { runSync(); }, 2000);
  }, [runSync]);

  const saveLocal = useCallback((kind: "answer" | "writing", itemId: string, value: string) => {
    if (!attempt) return;
    getAnswerStore()
      .then((store) => store.put(attempt.id, kind, itemId, value))
      .then(() => refreshUnsynced(attempt.id))
      .catch((err) => console.error("[offline] save failed", err));
    scheduleSync();
  }, [attempt, refreshUnsynced, scheduleSync]);

  const setAnswer = useCallback((questionId: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    saveLocal("answer", questionId, value);
  }, [saveLocal]);

  const setWriting = useCallback((taskId: string, value: string) => {
    setWritingContent((prev) => ({ ...prev, [taskId]: value }));
    saveLocal("writing", taskId, value);
  }, [saveLocal]);

  // When an attempt opens: restore answers (local database first, then the server) and
  // copy answers kept only in localStorage into the local database.
  useEffect(() => {
    if (!attempt) return;
    let cancelled = false;
    (async () => {
      const store = await getAnswerStore();
      await store.ensureAttempt(attempt.id, testId);
      const local = await store.list(attempt.id);
      let server: { answers: Record<string, string>; writing: Record<string, string> } | null = null;
      try {
        const res = await fetch(`/api/attempts/${attempt.id}/sync`, { cache: "no-store" });
        if (res.ok) server = await res.json();
      } catch {}
      if (cancelled) return;
      const has = (kind: string, id: string) => local.some((a) => a.kind === kind && a.itemId === id);
      const fromLocal = (kind: string) =>
        Object.fromEntries(local.filter((a) => a.kind === kind).map((a) => [a.itemId, a.value]));
      setAnswers((prev) => {
        for (const [k, v] of Object.entries(prev)) if (!has("answer", k)) store.put(attempt.id, "answer", k, v);
        return { ...(server?.answers || {}), ...prev, ...fromLocal("answer") };
      });
      setWritingContent((prev) => {
        for (const [k, v] of Object.entries(prev)) if (!has("writing", k)) store.put(attempt.id, "writing", k, v);
        return { ...(server?.writing || {}), ...prev, ...fromLocal("writing") };
      });
      const st = await store.attemptState(attempt.id);
      if (st?.submitRequestedAt && !st.closedAt) setSubmitPending(true);
      await refreshUnsynced(attempt.id);
    })();
    return () => { cancelled = true; };
  }, [attempt, testId, refreshUnsynced]);

  // Background sync: every 15 s (5 s while a submit waits) and as soon as the connection returns.
  useEffect(() => {
    if (!attempt) return;
    const update = () => setOnline(isOnline());
    const back = () => { update(); runSync(submitPending); };
    update();
    window.addEventListener("online", back);
    window.addEventListener("offline", update);
    const timer = setInterval(() => { runSync(submitPending); }, submitPending ? 5000 : 15000);
    return () => {
      window.removeEventListener("online", back);
      window.removeEventListener("offline", update);
      clearInterval(timer);
    };
  }, [attempt, runSync, submitPending]);

  const finishLocally = useCallback(() => {
    localStorage.removeItem(`${STORAGE_KEY}-answers`);
    localStorage.removeItem(`${STORAGE_KEY}-writing`);
    localStorage.removeItem(`${STORAGE_KEY}-timeLeft`);
    router.push(`/student/tests/${testId}/result`);
  }, [STORAGE_KEY, router, testId]);

  // A submit made offline completes here once the server confirms it.
  useEffect(() => {
    if (!submitPending || !attempt) return;
    const check = async () => {
      const st = await (await getAnswerStore()).attemptState(attempt.id);
      if (st?.closedAt) finishLocally();
    };
    const timer = setInterval(check, 2000);
    return () => clearInterval(timer);
  }, [submitPending, attempt, finishLocally]);

  const handleSubmit = async () => {
    if (!attempt || submitting || submitPending) return;
    setSubmitting(true);
    setSyncMessage("");

    try {
      // Record the final state and the submit request locally before touching the network,
      // so nothing is lost if the connection drops now.
      const store = await getAnswerStore();
      await store.ensureAttempt(attempt.id, testId);
      for (const [questionId, value] of Object.entries(answers)) await store.put(attempt.id, "answer", questionId, value);
      for (const [taskId, value] of Object.entries(writingContent)) await store.put(attempt.id, "writing", taskId, value);
      await store.requestSubmit(attempt.id);

      const result = await runSync(true);
      if (result?.completed) {
        if (result.state === "closed" && result.message) alert(result.message);
        finishLocally();
        return;
      }
      // Offline or server trouble: answers are safe locally and will be sent automatically.
      setSubmitPending(true);
      setSubmitting(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Xəta baş verdi");
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-muted-foreground">Test yüklənir...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-destructive">{error}</p>
      </div>
    );
  }

  if (!test || !attempt) return null;

  const questions = test.questions;

  // Exam numbers per question; a "choose TWO" question covers two numbers (e.g. 21–22).
  const numbering = buildNumbering(questions);

  // Question numbers per part for the navigation (side panel, or bottom bar in Reading).
  const navParts = (() => {
                const realQs = questions.filter(q => q.points > 0);
                const parts = new Map<number, typeof realQs>();
                for (const q of realQs) {
                  const sec = q.section || 1;
                  if (!parts.has(sec)) parts.set(sec, []);
                  parts.get(sec)!.push(q);
                }
                return Array.from(parts.entries()).sort((a, b) => a[0] - b[0]).map(([partNum, partQs]) => {
                  // Expand NOTE_COMPLETION into individual blank numbers
                  const items: { id: string; num: number; answered: boolean }[] = [];
                  for (const q of partQs) {
                    if (q.questionType === "NOTE_COMPLETION") {
                      const blanks = q.questionText.match(/\{\{(\d+)\}\}/g) || [];
                      if (blanks.length > 0) {
                        let userAnswers: Record<string, string> = {};
                        try { userAnswers = answers[q.id] ? JSON.parse(answers[q.id]) : {}; } catch {}
                        for (const b of blanks) {
                          const num = parseInt(b.replace(/[{}]/g, ""));
                          items.push({ id: q.id, num, answered: !!userAnswers[String(num)]?.trim() });
                        }
                      } else {
                        // Fallback: no {{number}} blanks found, show by sequential number
                        items.push({ id: q.id, num: numbering[q.id].start, answered: !!answers[q.id] });
                      }
                    } else {
                      const { start, end } = numbering[q.id];
                      const chosen =
                        end > start
                          ? resolveSelections(answers[q.id] || "", parseOptions(q.options)).indexes.length
                          : answers[q.id] ? 1 : 0;
                      for (let num = start; num <= end; num++) {
                        items.push({ id: q.id, num, answered: num - start < chosen });
                      }
                    }
                  }
                  items.sort((a, b) => a.num - b.num);
                  return { partNum, items };
                });
  })();
  const isReading = test.type === "READING";
  const readingParts = navParts.map((p) => p.partNum);
  const activePart = readingPart ?? readingParts[0] ?? 1;
  const scrollToQuestion = (id: string) => {
    const go = () => {
      const el = document.getElementById(`q-${id}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    const part = questions.find((q) => q.id === id)?.section || 1;
    if (isReading && part !== activePart) {
      setReadingPart(part);
      setTimeout(go, 50); // wait for the passage of that part to render
    } else go();
  };

  return (
    <div className={isReading ? "pb-28" : "flex gap-6"}>
      {attempt && <ProctorGuard attemptId={attempt.id} enabled={true} />}
      <ExamFullscreen attemptId={attempt?.id} />
      {isReading && (
        /* Reading: question numbers, timers and submit in a bar along the bottom, as in the computer-based IELTS */
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-card/95 px-4 py-2 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] backdrop-blur">
          <div className="flex items-center gap-4">
            <div className="shrink-0 text-center">
              {timeLeft !== null && (
                <p className={`text-lg font-bold leading-tight ${timeLeft < 300 ? "text-destructive" : "text-foreground"}`}>
                  {formatTime(timeLeft)}
                </p>
              )}
              {showExamClock && (
                <p className={`text-[10px] ${examTimeLeft === "Vaxt bitdi!" ? "text-destructive" : "text-orange-700"}`}>
                  İmtahan: {examTimeLeft}
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 py-0.5">
              {navParts.map(({ partNum, items }) => (
                <div
                  key={partNum}
                  className={`flex flex-wrap items-center gap-0.5 rounded-md px-1.5 py-0.5 ${
                    partNum === activePart ? "bg-purple-50 ring-1 ring-purple-300" : ""
                  }`}
                >
                  <button
                    onClick={() => setReadingPart(partNum)}
                    className={`mr-1 rounded px-1 text-[11px] font-bold ${
                      partNum === activePart ? "text-purple-700" : "text-purple-500 hover:underline"
                    }`}
                  >
                    Part {partNum}
                  </button>
                  {items.map((item, idx) => (
                    <button
                      key={`${item.id}-${item.num}-${idx}`}
                      onClick={() => scrollToQuestion(item.id)}
                      title={item.answered ? "Cavablanıb" : "Cavablanmayıb"}
                      className={`flex h-6 min-w-6 items-center justify-center rounded px-0.5 text-[10px] font-medium transition-colors ${
                        item.answered
                          ? "bg-green-100 text-green-700"
                          : "bg-muted text-muted-foreground hover:bg-accent"
                      }`}
                    >
                      {item.num}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span
                title={unsynced === 0 ? "Bütün cavablar serverdə saxlanıb." : `${unsynced} cavab bu kompüterdə saxlanıb`}
                className={`text-[11px] font-semibold ${online ? "text-green-700" : "text-amber-700"}`}
              >
                {online ? "● Onlayn" : "● İnternet yoxdur"}
                {unsynced > 0 && ` · ${unsynced} cavab bu kompüterdə saxlanıb`}
              </span>
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {submitting ? "Göndərilir..." : "Testi Bitir"}
              </button>
              <button
                onClick={() => window.dispatchEvent(new Event("ielts:logout"))}
                className="rounded-md border border-destructive/40 px-3 py-2 text-sm font-medium text-destructive hover:bg-destructive/10"
              >
                Çıxış
              </button>
            </div>
          </div>
        </div>
      )}
      {submitPending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-card p-6 text-center shadow-xl">
            <h2 className="mb-2 text-lg font-bold text-foreground">Test bitirildi</h2>
            <p className="text-sm text-foreground">
              {online
                ? "Cavablarınız serverə göndərilir..."
                : "İnternet bağlantısı yoxdur. Cavablarınız bu kompüterdə təhlükəsiz saxlanıb və bağlantı bərpa olunan kimi avtomatik göndəriləcək."}
            </p>
            <p className="mt-3 text-xs font-semibold text-destructive">Səhifəni və brauzeri bağlamayın.</p>
            {syncMessage && <p className="mt-2 text-xs text-muted-foreground">{syncMessage}</p>}
          </div>
        </div>
      )}
      {/* Sidebar - Question Navigation (Reading uses the bottom bar instead) */}
      <div className={isReading ? "hidden" : "w-48 shrink-0"}>
        <div className="sticky top-6 space-y-4">
          {/* Exam deadline timer */}
          {showExamClock && (
            <div className={`rounded-lg border p-4 text-center ${
              examTimeLeft === "Vaxt bitdi!" ? "border-destructive bg-destructive/10" : "border-orange-300 bg-orange-50"
            }`}>
              <p className="text-xs text-muted-foreground">Imtahan bitmesine</p>
              <p className={`text-xl font-bold ${
                examTimeLeft === "Vaxt bitdi!" ? "text-destructive" : "text-orange-700"
              }`}>
                {examTimeLeft}
              </p>
            </div>
          )}

          {/* Test timer */}
          {timeLeft !== null && (
            <div
              className={`rounded-lg border border-border bg-card p-4 text-center ${
                timeLeft < 300 ? "border-destructive" : ""
              }`}
            >
              <p className="text-xs text-muted-foreground">Test vaxti</p>
              <p
                className={`text-2xl font-bold ${
                  timeLeft < 300 ? "text-destructive" : "text-foreground"
                }`}
              >
                {formatTime(timeLeft)}
              </p>
            </div>
          )}

          {/* Question numbers by Part */}
          {test.type !== "WRITING" && questions.filter(q => q.points > 0).length > 0 && (
            <div className="rounded-lg border border-border bg-card p-4">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Suallar</p>
              {navParts.map(({ partNum, items }) => (
                    <div key={partNum} className="mb-2">
                      <p className="mb-1 text-[10px] font-bold text-purple-600">Part {partNum}</p>
                      <div className="grid grid-cols-5 gap-1">
                        {items.map((item, idx) => (
                          <button
                            key={`${item.id}-${item.num}-${idx}`}
                            onClick={() => scrollToQuestion(item.id)}
                            className={`flex h-7 w-7 items-center justify-center rounded text-[10px] font-medium transition-colors ${
                              item.answered
                                ? "bg-green-100 text-green-700"
                                : "bg-muted text-muted-foreground hover:bg-accent"
                            }`}
                          >
                            {item.num}
                          </button>
                        ))}
                      </div>
                    </div>
              ))}
            </div>
          )}

          {/* Submit */}
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {submitting ? "Göndərilir..." : "Testi Bitir"}
          </button>
          <button
            onClick={() => window.dispatchEvent(new Event("ielts:logout"))}
            className="w-full rounded-md border border-destructive/40 px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/10"
          >
            Sistemdən çıxış
          </button>

          <div
            className={`rounded-lg border p-3 text-xs ${
              online ? "border-green-200 bg-green-50 text-green-800" : "border-amber-300 bg-amber-50 text-amber-900"
            }`}
          >
            <p className="font-semibold">{online ? "● Onlayn" : "● İnternet yoxdur"}</p>
            <p className="mt-1">
              {unsynced === 0
                ? "Bütün cavablar serverdə saxlanıb."
                : `${unsynced} cavab bu kompüterdə saxlanıb${online ? ", göndərilir..." : ". İnternet gələndə göndəriləcək."}`}
            </p>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{test.title}</h1>
          <p className="text-sm text-muted-foreground">
            {test.type === "LISTENING"
              ? "Listening Test"
              : test.type === "READING"
                ? "Reading Test"
                : "Writing Test"}
          </p>
        </div>

        {/* LISTENING: Parts with Audio + Questions */}
        {test.type === "LISTENING" && (() => {
          const sections = new Map<number, Question[]>();
          for (const q of questions) {
            const sec = q.section || 1;
            if (!sections.has(sec)) sections.set(sec, []);
            sections.get(sec)!.push(q);
          }
          const sortedParts = Array.from(sections.entries()).sort((a, b) => a[0] - b[0]);

          return (
            <div className="space-y-6">
              {sortedParts.map(([partNum, partQuestions]) => {
                const audio = test.audioFiles.find((a) => a.section === partNum);
                const partTitle = partQuestions[0]?.passageTitle;
                const realQuestions = partQuestions.filter((q) => q.points > 0);

                return (
                  <div key={partNum} className="rounded-lg border border-border bg-card overflow-hidden">
                    <div className="border-b border-border bg-purple-50 px-5 py-3">
                      <h3 className="text-sm font-bold text-purple-700">
                        PART {partNum}
                        {partTitle && <span className="ml-2 font-medium text-foreground">{partTitle}</span>}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          Questions {numbering[realQuestions[0]?.id]?.start}-{numbering[realQuestions[realQuestions.length - 1]?.id]?.end}
                        </span>
                      </h3>
                    </div>

                    {audio && (
                      <div className="border-b border-border bg-purple-50/30 px-5 py-3">
                        <ListeningAudioPlayer
                          src={
                            /^(https?:|data:|\/)/.test(audio.filePath)
                              ? audio.filePath
                              : `/uploads/${audio.filePath}`
                          }
                          partNum={partNum}
                        />
                      </div>
                    )}

                    <div className="space-y-4 p-5">
                      {(() => {
                        // Group questions: show image once before the group of questions that share it
                        const shownImages = new Set<string>();
                        return realQuestions.map((q) => {
                          const showImage = q.imageUrl && !shownImages.has(q.imageUrl);
                          if (q.imageUrl) shownImages.add(q.imageUrl);
                          return (
                            <div key={q.id}>
                              {showImage && (
                                <div className="mb-4 rounded-lg border border-border bg-white p-4">
                                  <img
                                    src={q.imageUrl!}
                                    alt={`Sual ${q.order} şəkli`}
                                    className="mx-auto max-h-[400px] rounded-md"
                                  />
                                </div>
                              )}
                              <QuestionRenderer
                                question={{...q, imageUrl: null}}
                                number={formatRange(numbering[q.id])}
                                answer={answers[q.id] || ""}
                                onAnswer={setAnswer}
                              />
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* READING: All passages with their questions */}
        {test.type === "READING" && (() => {
          // Group questions by section
          const sections = new Map<number, Question[]>();
          for (const q of questions) {
            const sec = q.section || 1;
            if (!sections.has(sec)) sections.set(sec, []);
            sections.get(sec)!.push(q);
          }
          const sortedSections = Array.from(sections.entries()).sort((a, b) => a[0] - b[0]);

          return (
            <div className="space-y-8">
              {sortedSections.filter(([secNum]) => secNum === activePart).map(([secNum, secQuestions]) => {
                // Find passage text - from first question's passageText or test description for section 1
                const firstQ = secQuestions[0];
                const passageText = firstQ?.passageText || (secNum === 1 ? test.description : null);
                const passageTitle = firstQ?.passageTitle || `Passage ${secNum}`;

                return (
                  <div key={secNum} className="rounded-lg border border-border bg-card overflow-hidden">
                    {/* Passage header */}
                    <div className="border-b border-border bg-muted/30 px-6 py-3">
                      <h3 className="text-sm font-bold text-primary">READING PASSAGE {secNum}</h3>
                    </div>

                    <div className="grid grid-cols-1 gap-0 lg:grid-cols-2">
                      {/* Passage text - left */}
                      <div className="border-r border-border p-6 lg:max-h-[calc(100vh-14rem)] lg:overflow-y-auto">
                        <h4 className="mb-3 text-lg font-bold text-foreground">{passageTitle}</h4>
                        <div className="prose max-w-none text-sm leading-relaxed text-foreground whitespace-pre-wrap">
                          {passageText || "Metn movcud deyil."}
                        </div>
                      </div>

                      {/* Questions - right */}
                      <div className="p-6 lg:max-h-[calc(100vh-14rem)] lg:overflow-y-auto">
                        <h4 className="mb-4 text-sm font-semibold text-muted-foreground">
                          {(() => {
                            const realSec = secQuestions.filter(q => q.points > 0);
                            if (realSec.length === 0) return "";
                            const first = numbering[realSec[0].id].start;
                            const last = numbering[realSec[realSec.length - 1].id].end;
                            return `Questions ${first}-${last}`;
                          })()}
                        </h4>
                        <div className="space-y-4">
                          {secQuestions.filter(q => q.points > 0).map((q) => (
                            <QuestionRenderer
                              key={q.id}
                              question={q}
                              number={formatRange(numbering[q.id])}
                              answer={answers[q.id] || ""}
                              onAnswer={setAnswer}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* WRITING: Prompt + Text Editor */}
        {test.type === "WRITING" && (
          <div className="space-y-6">
            {test.writingTasks.map((task) => (
              <div key={task.id} className="space-y-4">
                <div className="rounded-lg border border-border bg-card p-6">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="rounded bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-700">
                      {task.taskType === "TASK1" ? "Task 1" : "Task 2"}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Min: {task.minWords} - Max: {task.maxWords} söz
                    </span>
                  </div>
                  <p className="text-sm text-foreground whitespace-pre-wrap">
                    {task.prompt}
                  </p>
                  {task.imageUrl && (
                    <img
                      src={task.imageUrl}
                      alt="Writing task image"
                      className="mt-4 max-w-full rounded-md"
                    />
                  )}
                </div>
                <div className="rounded-lg border border-border bg-card p-4">
                  <textarea
                    value={writingContent[task.id] || ""}
                    onChange={(e) => setWriting(task.id, e.target.value)}
                    placeholder="Cavabınızı buraya yazın..."
                    className="min-h-[300px] w-full resize-y rounded-md border border-input bg-background p-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      Söz sayı:{" "}
                      {countWords(writingContent[task.id] || "")}
                    </span>
                    <span>
                      {task.minWords}-{task.maxWords} söz tələb olunur
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Question Renderer Component
function QuestionRenderer({
  question,
  number,
  answer,
  onAnswer,
}: {
  question: Question;
  number: string;
  answer: string;
  onAnswer: (questionId: string, value: string) => void;
}) {
  const options = parseOptions(question.options);
  const maxSelections = question.answerCount || 1;
  // Summary completion with a word list: the student picks a letter instead of typing.
  const hasWordList = question.questionType === "SENTENCE_COMPLETION" && options.length > 0;

  // Detect if question text has underscore blanks (e.g. "_____")
  const hasUnderscoreBlanks = /_{2,}/.test(question.questionText);
  const isBlankTextType =
    question.questionType === "FILL_BLANK" ||
    question.questionType === "SENTENCE_COMPLETION" ||
    question.questionType === "NOTE_COMPLETION";
  const renderInlineBlanks = hasUnderscoreBlanks && isBlankTextType && !hasWordList;

  // If inline blanks, parse answer into indexed map
  let inlineAnswers: Record<string, string> = {};
  if (renderInlineBlanks) {
    try {
      inlineAnswers = answer ? JSON.parse(answer) : {};
      if (typeof inlineAnswers !== "object" || Array.isArray(inlineAnswers)) {
        inlineAnswers = { "1": answer };
      }
    } catch {
      inlineAnswers = answer ? { "1": answer } : {};
    }
  }

  const updateInlineBlank = (num: string, value: string) => {
    const updated = { ...inlineAnswers, [num]: value };
    // For single blank, store as plain string for backward compat
    const keys = Object.keys(updated).filter((k) => updated[k] !== undefined);
    if (keys.length === 1) {
      onAnswer(question.id, updated[keys[0]] || "");
    } else {
      onAnswer(question.id, JSON.stringify(updated));
    }
  };

  const renderTextWithInlineBlanks = (text: string) => {
    let blankCounter = 0;
    const parts = text.split(/(_{2,})/g);
    return parts.map((part, pIdx) => {
      if (/^_{2,}$/.test(part)) {
        blankCounter += 1;
        const num = String(blankCounter);
        return (
          <input
            key={pIdx}
            type="text"
            value={inlineAnswers[num] || ""}
            onChange={(e) => updateInlineBlank(num, e.target.value)}
            placeholder="..."
            className="mx-1 inline-block w-32 rounded border-2 border-primary/40 bg-rose-50 px-2 py-0.5 text-sm font-medium text-foreground focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
          />
        );
      }
      return <span key={pIdx}>{part}</span>;
    });
  };

  return (
    <div id={`q-${question.id}`} className="rounded-lg border border-border bg-card p-6">
      {question.instruction && (
        <div className="mb-4 whitespace-pre-line rounded-md border-l-4 border-primary bg-primary/5 px-4 py-2 text-sm font-medium text-foreground">
          {question.instruction}
        </div>
      )}
      {question.imageUrl && (
        <div className="mb-4">
          {/* Above the question: "label the diagram" questions refer to it */}
          <img
            src={question.imageUrl}
            alt={`Sual ${number} şəkli`}
            className="max-w-full rounded-md border border-border"
          />
        </div>
      )}
      <p className="mb-4 text-sm font-medium leading-7 text-foreground">
        <span className="mr-2 text-primary">Sual {number}.</span>
        {renderInlineBlanks ? renderTextWithInlineBlanks(question.questionText) : question.questionText}
      </p>


      {/* MULTIPLE_CHOICE */}
      {question.questionType === "MULTIPLE_CHOICE" && (
        <div className="space-y-2">
          {maxSelections > 1 && (
            <p className="mb-2 text-xs text-muted-foreground">
              {maxSelections} cavab seçin
            </p>
          )}
          {options.length === 0 && (
            <p className="rounded-md border border-dashed border-destructive/50 p-3 text-sm text-destructive">
              Variantlar yoxdur — admin panelindən əlavə edin.
            </p>
          )}
          {options.map((opt, i) => {
            const selected = resolveSelections(answer, options).indexes;
            const isChecked = selected.includes(i);
            return (
              <label
                key={i}
                className="flex cursor-pointer items-center gap-3 rounded-md border border-border p-3 transition-colors hover:bg-accent"
              >
                <input
                  type={maxSelections > 1 ? "checkbox" : "radio"}
                  name={`q-${question.id}`}
                  value={opt.label}
                  checked={isChecked}
                  onChange={() => {
                    if (maxSelections > 1) {
                      let next = selected;
                      if (isChecked) next = selected.filter((s) => s !== i);
                      else if (selected.length < maxSelections) next = [...selected, i];
                      onAnswer(question.id, next.map((s) => options[s].raw).join(","));
                    } else {
                      onAnswer(question.id, opt.raw);
                    }
                  }}
                  className="h-4 w-4 text-primary"
                />
                <span className="text-sm text-foreground">
                  <span className="mr-2 font-semibold">{opt.label}</span>
                  {opt.value}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {/* TRUE_FALSE_NG */}
      {question.questionType === "TRUE_FALSE_NG" && (
        <div className="space-y-2">
          {["True", "False", "Not Given"].map((opt) => (
            <label
              key={opt}
              className="flex cursor-pointer items-center gap-3 rounded-md border border-border p-3 transition-colors hover:bg-accent"
            >
              <input
                type="radio"
                name={`q-${question.id}`}
                value={opt}
                checked={answer === opt}
                onChange={() => onAnswer(question.id, opt)}
                className="h-4 w-4 text-primary"
              />
              <span className="text-sm text-foreground">{opt}</span>
            </label>
          ))}
        </div>
      )}

      {/* YES_NO_NG */}
      {question.questionType === "YES_NO_NG" && (
        <div className="space-y-2">
          {["Yes", "No", "Not Given"].map((opt) => (
            <label
              key={opt}
              className="flex cursor-pointer items-center gap-3 rounded-md border border-border p-3 transition-colors hover:bg-accent"
            >
              <input
                type="radio"
                name={`q-${question.id}`}
                value={opt}
                checked={answer === opt}
                onChange={() => onAnswer(question.id, opt)}
                className="h-4 w-4 text-primary"
              />
              <span className="text-sm text-foreground">{opt}</span>
            </label>
          ))}
        </div>
      )}

      {/* FILL_BLANK - only show separate input if no inline underscores */}
      {question.questionType === "FILL_BLANK" && !renderInlineBlanks && (
        <input
          type="text"
          value={answer}
          onChange={(e) => onAnswer(question.id, e.target.value)}
          placeholder="Cavabınızı yazın..."
          className="w-full rounded-md border-2 border-primary/40 bg-rose-50 px-3 py-2 text-sm font-medium text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
        />
      )}

      {/* SENTENCE_COMPLETION - only show separate input if no inline underscores */}
      {question.questionType === "SENTENCE_COMPLETION" && !renderInlineBlanks && !hasWordList && (
        <input
          type="text"
          value={answer}
          onChange={(e) => onAnswer(question.id, e.target.value)}
          placeholder="Cümləni tamamlayın..."
          className="w-full rounded-md border-2 border-primary/40 bg-rose-50 px-3 py-2 text-sm font-medium text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
        />
      )}

      {/* MATCHING, and summary completion with a word list */}
      {(question.questionType === "MATCHING" || hasWordList) && (
        <select
          value={answer}
          onChange={(e) => onAnswer(question.id, e.target.value)}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Seçin...</option>
          {options.map((opt) => (
            <option key={opt.label} value={opt.label}>
              {opt.label === opt.value ? opt.label : `${opt.label}. ${opt.value}`}
            </option>
          ))}
        </select>
      )}

      {/* NOTE_COMPLETION - skip if inline blanks already rendered in text */}
      {question.questionType === "NOTE_COMPLETION" && !renderInlineBlanks && (
        <NoteCompletionRenderer
          template={question.questionText}
          answer={answer}
          onAnswer={(val) => onAnswer(question.id, val)}
        />
      )}
    </div>
  );
}

// Note Completion Renderer
function NoteCompletionRenderer({
  template,
  answer,
  onAnswer,
}: {
  template: string;
  answer: string;
  onAnswer: (value: string) => void;
}) {
  // If template has no {{N}} blank markers but has underscore blanks (___),
  // auto-convert underscores to numbered blanks for inline input rendering.
  const hasBlanks = /\{\{\d+\}\}/.test(template);
  const hasUnderscores = /_{2,}/.test(template);

  let processedTemplate = template;
  if (!hasBlanks && hasUnderscores) {
    let counter = 0;
    processedTemplate = template.replace(/_{2,}/g, () => {
      counter += 1;
      return `{{${counter}}}`;
    });
  }

  // Still no blanks at all → render a single plain text input as fallback.
  if (!hasBlanks && !hasUnderscores) {
    return (
      <input
        type="text"
        value={answer}
        onChange={(e) => onAnswer(e.target.value)}
        placeholder="Cavabınızı yazın..."
        className="w-full rounded-md border border-input bg-rose-50 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
      />
    );
  }

  template = processedTemplate;

  let blankAnswers: Record<string, string> = {};
  try {
    blankAnswers = answer ? JSON.parse(answer) : {};
  } catch {
    blankAnswers = {};
  }

  const updateBlank = (blankNum: string, value: string) => {
    const updated = { ...blankAnswers, [blankNum]: value };
    onAnswer(JSON.stringify(updated));
  };

  // Parse template into structured lines
  const lines = template.split("\n").filter((l) => l.trim());

  return (
    <div className="space-y-1">
      {lines.map((line, idx) => {
        const trimmed = line.trim();

        // Main heading: **text**
        if (trimmed.startsWith("**") && trimmed.endsWith("**")) {
          return (
            <h3 key={idx} className="mt-4 text-base font-bold text-foreground">
              {trimmed.slice(2, -2)}
            </h3>
          );
        }

        // Sub heading: ##text##
        if (trimmed.startsWith("##") && trimmed.endsWith("##")) {
          return (
            <h4 key={idx} className="mt-3 text-sm font-bold text-foreground">
              {trimmed.slice(2, -2)}
            </h4>
          );
        }

        // Regular line with possible blanks {{N}}
        const parts = trimmed.split(/(\{\{\d+\}\})/g);

        return (
          <div key={idx} className="flex flex-wrap items-center gap-0 py-1 pl-4 text-sm text-foreground before:mr-2 before:content-['•']">
            <span className="flex flex-wrap items-center gap-1">
              {parts.map((part, pIdx) => {
                const blankMatch = part.match(/^\{\{(\d+)\}\}$/);
                if (blankMatch) {
                  const num = blankMatch[1];
                  return (
                    <span key={pIdx} className="inline-flex items-center gap-1">
                      <span className="text-xs font-bold text-primary">{num}</span>
                      <input
                        type="text"
                        value={blankAnswers[num] || ""}
                        onChange={(e) => updateBlank(num, e.target.value)}
                        className="inline-block w-40 rounded border border-input bg-rose-50 px-2 py-1 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
                        placeholder="..."
                      />
                    </span>
                  );
                }
                return <span key={pIdx}>{part}</span>;
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// Navigation Buttons
function QuestionNavButtons({
  current,
  total,
  onChange,
}: {
  current: number;
  total: number;
  onChange: (idx: number) => void;
}) {
  if (total <= 1) return null;

  return (
    <div className="flex items-center justify-between">
      <button
        onClick={() => onChange(Math.max(0, current - 1))}
        disabled={current === 0}
        className="rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
      >
        Əvvəlki
      </button>
      <span className="text-sm text-muted-foreground">
        {current + 1} / {total}
      </span>
      <button
        onClick={() => onChange(Math.min(total - 1, current + 1))}
        disabled={current === total - 1}
        className="rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
      >
        Növbəti
      </button>
    </div>
  );
}

// Listening Audio Player - max 2 plays, no seek
function ListeningAudioPlayer({ src, partNum }: { src: string; partNum: number }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playCount, setPlayCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [started, setStarted] = useState(false);
  const maxPlays = 2;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onLoadedMetadata = () => setDuration(audio.duration);
    const onEnded = () => {
      setIsPlaying(false);
      setPlayCount((prev) => prev + 1);
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
    };
  }, []);

  const handleStart = () => {
    if (playCount >= maxPlays) return;
    const audio = audioRef.current;
    if (!audio) return;

    if (!started) {
      setStarted(true);
      audio.currentTime = 0;
    }
    audio.play();
  };

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
  const exhausted = playCount >= maxPlays;

  return (
    <div>
      <audio ref={audioRef} src={src} preload="metadata" />

      {exhausted ? (
        <div className="rounded-md bg-red-50 px-4 py-2 text-center text-xs font-medium text-red-600">
          Part {partNum} audio limiti bitdi (2/2 dinleme istifade olundu)
        </div>
      ) : !started ? (
        <button
          onClick={handleStart}
          className="w-full rounded-md bg-purple-600 px-4 py-3 text-sm font-medium text-white hover:bg-purple-700"
        >
          Part {partNum} Audio Bashlat ({maxPlays - playCount} dinleme haqqi)
        </button>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            {!isPlaying ? (
              <button
                onClick={handleStart}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-purple-600 text-white hover:bg-purple-700"
              >
                &#9654;
              </button>
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-purple-400 text-white">
                &#9654;
              </div>
            )}
            <div className="flex-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-purple-100">
                <div className="h-2 rounded-full bg-purple-600 transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Part {partNum}</span>
            <span>{playCount + (isPlaying ? 1 : 0)}/{maxPlays} dinleme</span>
          </div>
        </div>
      )}
    </div>
  );
}
