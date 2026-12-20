"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabase";
import {
  missingFiles,
  parseWorkbook,
  QUESTION_COLUMNS,
  SECTION_COLUMNS,
  SHEETS,
  WRITING_COLUMNS,
  type Problem,
  type RawWorkbook,
} from "@/lib/test-import";

function readWorkbook(buf: ArrayBuffer): RawWorkbook {
  const wb = XLSX.read(buf, { type: "array" });
  const find = (names: string[]) => {
    const n = wb.SheetNames.find((s) => names.some((x) => x.toLowerCase() === s.trim().toLowerCase()));
    return n ? wb.Sheets[n] : undefined;
  };
  const rows = (names: string[]) => {
    const sh = find(names);
    return sh ? XLSX.utils.sheet_to_json<Record<string, string>>(sh, { defval: "", raw: false }) : [];
  };
  const info = find(SHEETS.info);
  return {
    info: info ? XLSX.utils.sheet_to_json<string[]>(info, { header: 1, defval: "", raw: false }) : [],
    sections: rows(SHEETS.sections),
    questions: rows(SHEETS.questions),
    writing: rows(SHEETS.writing),
  };
}

function downloadTemplate() {
  const wb = XLSX.utils.book_new();
  const sheet = (name: string, aoa: unknown[][], widths: number[]) => {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  sheet("Test", [
    ["Variant", "A"], ["Başlıq", "IELTS – Variant A"],
    ["Listening müddəti (dəq)", 30], ["Reading müddəti (dəq)", 60], ["Writing müddəti (dəq)", 60],
    [], ["Tiplər", "GAP (mətndə ___), TRUE/FALSE/NOT GIVEN, YES/NO/NOT GIVEN, MC, MATCHING"],
    ["Cavab", "MC/MATCHING: hərf (iki cavab: A, C). GAP: alternativlər | ilə (beach | beaches)"],
    ["Variantlar", "Hər variant ayrı sətirdə; hərflər avtomatik verilir"],
    ["Nömrə", "Bir sual iki nömrə tutursa: 11-12"],
    ["Təlimat", "Qrupun ilk sualında yazılır"],
  ], [26, 90]);
  sheet("Bölmələr", [SECTION_COLUMNS,
    ["READING", 1, "Passage 1 başlığı", "Mətn...", "", ""],
    ["LISTENING", 1, "Part 1 başlığı", "", "part1.mp3", ""]], [11, 8, 40, 80, 24, 24]);
  sheet("Suallar", [QUESTION_COLUMNS,
    ["READING", 1, 1, "GAP", "Choose ONE WORD ONLY from the passage.", "Clothing had a ___ shape", "", "masculine", ""],
    ["READING", 1, 2, "TRUE/FALSE/NOT GIVEN", "Do the following statements agree...?", "Statement...", "", "NOT GIVEN", ""],
    ["LISTENING", 1, "1-2", "MC", "Choose TWO letters, A–E.", "Which TWO ...?", "first\nsecond\nthird\nfourth\nfifth", "A, C", ""]],
    [11, 8, 7, 22, 45, 70, 40, 26, 30]);
  sheet("Writing", [WRITING_COLUMNS,
    [1, "The graph below shows...", "task1.png", 150, 300],
    [2, "Some people believe...", "", 250, 500]], [6, 90, 28, 10, 10]);
  XLSX.writeFile(wb, "imtahan-shablon.xlsx");
}

// Reads a JSON reply; a crashed or unreachable server gives a readable message instead of a parse error.
async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { error: `Server xətası (HTTP ${res.status})` };
  }
}

function replyError(res: Response, data: any, fallback: string) {
  if (data?.error) return data.error;
  if (res.status === 401) return "Sessiya bitib, yenidən daxil olun.";
  if (res.status === 413) return "Fayl çox böyükdür.";
  return `${fallback} (HTTP ${res.status})`;
}

async function uploadFile(file: File): Promise<string> {
  const res = await fetch("/api/import/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: file.name }),
  });
  const target = await readJson(res);
  if (!res.ok) throw new Error(replyError(res, target, "Yükləmə ünvanı alınmadı"));
  if (target.mode === "supabase") {
    const { error } = await supabase.storage
      .from("uploads")
      .uploadToSignedUrl(target.path, target.token, file, { contentType: file.type, upsert: true });
    if (error) throw new Error(`${file.name}: ${error.message}`);
  } else {
    const put = await fetch(target.uploadUrl, { method: "PUT", body: file });
    if (!put.ok) throw new Error(`${file.name}: yüklənmədi`);
  }
  return target.publicUrl;
}

const TYPE_LABEL: Record<string, string> = {
  SENTENCE_COMPLETION: "Boşluq",
  TRUE_FALSE_NG: "T/F/NG",
  YES_NO_NG: "Y/N/NG",
  MULTIPLE_CHOICE: "Çoxvariantlı",
  MATCHING: "Uyğunlaşdırma",
};

export default function ImportTestsPage() {
  const [workbook, setWorkbook] = useState<RawWorkbook | null>(null);
  const [fileName, setFileName] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [serverProblems, setServerProblems] = useState<Problem[]>([]);
  const router = useRouter();
  const [created, setCreated] = useState<{ id: string; type: string; title: string; questions: number }[] | null>(null);

  const parsed = useMemo(() => (workbook ? parseWorkbook(workbook) : null), [workbook]);
  const problems = useMemo(() => {
    if (!parsed) return [];
    return [...parsed.problems, ...missingFiles(parsed.plan, files.map((f) => f.name)), ...serverProblems];
  }, [parsed, files, serverProblems]);
  const errors = problems.filter((p) => p.level === "error");

  const onExcel = async (f: File | undefined) => {
    setError(""); setCreated(null); setServerProblems([]);
    if (!f) return;
    try {
      setWorkbook(readWorkbook(await f.arrayBuffer()));
      setFileName(f.name);
    } catch {
      setError("Excel faylı oxunmadı");
    }
  };

  const onImport = async () => {
    if (!parsed || errors.length > 0) return;
    setError(""); setServerProblems([]);
    try {
      const needed = new Set(parsed.plan.files.map((f) => f.toLowerCase()));
      const urls: Record<string, string> = {};
      const toUpload = files.filter((f) => needed.has(f.name.toLowerCase()));
      for (const [i, f] of toUpload.entries()) {
        setBusy(`Fayl yüklənir ${i + 1}/${toUpload.length}: ${f.name}`);
        urls[f.name] = await uploadFile(f);
      }
      setBusy("Testlər yaradılır...");
      const res = await fetch("/api/tests/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workbook, files: urls }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setServerProblems(data.problems || []);
        throw new Error(replyError(res, data, "İdxal alınmadı"));
      }
      setCreated(data.created);
      // Show the success message briefly, then open the new tests.
      const ids = (data.created as { id: string }[]).map((t) => t.id).join(",");
      setTimeout(() => router.push(`/admin/tests?imported=${ids}`), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Xəta baş verdi");
    } finally {
      setBusy("");
    }
  };

  const plan = parsed?.plan;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Test idxalı (Excel)</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Excel faylı bir variantın Listening, Reading və Writing testlərini yaradır. Testlər aktiv olmayan halda yaranır.
          </p>
        </div>
        <button onClick={downloadTemplate} className="shrink-0 rounded-md border border-border bg-card px-3 py-2 text-sm hover:bg-accent">
          Boş şablon yüklə
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block rounded-lg border border-dashed border-border bg-card p-5">
          <span className="text-sm font-semibold">1. Excel faylı</span>
          <input type="file" accept=".xlsx,.xls" className="mt-2 block w-full text-sm" onChange={(e) => onExcel(e.target.files?.[0])} />
          {fileName && <span className="mt-1 block text-xs text-muted-foreground">{fileName}</span>}
        </label>
        <label className="block rounded-lg border border-dashed border-border bg-card p-5">
          <span className="text-sm font-semibold">2. Audio və şəkillər</span>
          <input type="file" multiple accept="audio/*,image/*" className="mt-2 block w-full text-sm"
            onChange={(e) => { setFiles(Array.from(e.target.files || [])); setServerProblems([]); }} />
          {plan && plan.files.length > 0 && (
            <span className="mt-1 block text-xs text-muted-foreground">Lazım olan: {plan.files.join(", ")}</span>
          )}
        </label>
      </div>

      {plan && (
        <>
          <div className="rounded-lg border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">{plan.title || "(başlıq yoxdur)"}</h2>
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
              {(["LISTENING", "READING"] as const).map((t) => {
                const qs = plan.questions.filter((q) => q.test === t);
                const numbers = qs.reduce((n, q) => n + q.end - q.start + 1, 0);
                return (
                  <div key={t} className="rounded-md bg-muted/40 p-3">
                    <p className="font-semibold">{t === "LISTENING" ? "Listening" : "Reading"}</p>
                    <p>{numbers} nömrə, {plan.sections.filter((s) => s.test === t).length} bölmə</p>
                    <p className="text-muted-foreground">{plan.durations[t] ?? "-"} dəq</p>
                  </div>
                );
              })}
              <div className="rounded-md bg-muted/40 p-3">
                <p className="font-semibold">Writing</p>
                <p>{plan.writing.length} tapşırıq</p>
                <p className="text-muted-foreground">{plan.durations.WRITING ?? "-"} dəq</p>
              </div>
            </div>
          </div>

          <div className={`rounded-lg border p-4 ${errors.length ? "border-destructive/50 bg-destructive/5" : "border-green-300 bg-green-50"}`}>
            <p className="text-sm font-semibold">
              {errors.length ? `${errors.length} xəta düzəldilməlidir` : "Xəta yoxdur, idxal etmək olar"}
            </p>
            {problems.length > 0 && (
              <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
                {problems.map((p, i) => (
                  <li key={i} className={p.level === "error" ? "text-destructive" : "text-amber-700"}>
                    {p.level === "error" ? "✕" : "!"} <b>{p.where}:</b> {p.message}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <details className="rounded-lg border border-border bg-card" open>
            <summary className="cursor-pointer p-4 text-sm font-semibold">
              Reading mətnləri və Listening hissələri: {plan.sections.length}
            </summary>
            <div className="space-y-3 border-t border-border p-4">
              {plan.sections.length === 0 && (
                <p className="text-sm text-destructive">"Bölmələr" vərəqində heç bir mətn yoxdur.</p>
              )}
              {plan.sections.map((s) => (
                <div key={`${s.test}-${s.section}`} className="rounded-md border border-border p-3">
                  <p className="text-xs font-bold text-primary">
                    {s.test === "READING" ? `READING PASSAGE ${s.section}` : `LISTENING PART ${s.section}`}
                    <span className="ml-2 font-medium text-foreground">{s.title}</span>
                  </p>
                  {s.test === "READING" ? (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        {s.text ? `${s.text.length} simvol, ${s.text.split(/\s+/).length} söz – mətni göstər` : "mətn yoxdur"}
                      </summary>
                      <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed">{s.text}</p>
                    </details>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">Audio: {s.audio || "—"}</p>
                  )}
                </div>
              ))}
            </div>
          </details>

          <details className="rounded-lg border border-border bg-card">
            <summary className="cursor-pointer p-4 text-sm font-semibold">Önizləmə: {plan.questions.length} sual</summary>
            <div className="max-h-[480px] overflow-auto border-t border-border">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted">
                  <tr><th className="p-2">Test</th><th className="p-2">№</th><th className="p-2">Tip</th><th className="p-2">Sual</th><th className="p-2">Cavab</th></tr>
                </thead>
                <tbody>
                  {plan.questions.map((q, i) => (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="p-2">{q.test === "LISTENING" ? "L" : "R"}{q.section}</td>
                      <td className="p-2 font-medium">{q.label}</td>
                      <td className="p-2">{TYPE_LABEL[q.questionType] || q.questionType}</td>
                      <td className="p-2">
                        {q.instruction && <span className="mb-1 block whitespace-pre-line text-muted-foreground">{q.instruction}</span>}
                        {q.questionText}
                      </td>
                      <td className="p-2 font-medium text-green-700">{q.correctAnswer}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <div className="flex items-center gap-4">
            <button
              onClick={onImport}
              disabled={errors.length > 0 || !!busy}
              className="rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              İdxal et
            </button>
            {busy && <span className="text-sm text-muted-foreground">{busy}</span>}
          </div>
        </>
      )}

      {error && <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

      {created && (
        <div className="rounded-lg border border-green-300 bg-green-50 p-5 text-sm">
          <p className="text-base font-semibold text-green-800">✓ Uğurla əlavə edildi</p>
          <p className="mt-1 text-green-800">Testlər yaradıldı (aktiv deyil). Testlər səhifəsinə keçirilirsiniz…</p>
          <ul className="mt-2 list-disc pl-5">
            {created.map((t) => <li key={t.id}>{t.title}: {t.questions} {t.type === "WRITING" ? "tapşırıq" : "sual"}</li>)}
          </ul>
          <p className="mt-3">
            Keçid olmasa, <Link href={`/admin/tests?imported=${created.map((t) => t.id).join(",")}`} className="font-medium text-primary underline">Testlər</Link> səhifəsini açın.
          </p>
        </div>
      )}
    </div>
  );
}
