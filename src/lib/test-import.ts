// Reads the exam workbook (sheets "Test", "Bölmələr", "Suallar", "Writing") into an import plan
// and lists every problem found. Pure code: used for the preview in the browser and again on
// the server before anything is written to the database.

export type Cell = string | number | boolean | null | undefined;
export type Row = Record<string, Cell>;

export interface RawWorkbook {
  info: Cell[][];
  sections: Row[];
  questions: Row[];
  writing: Row[];
}

export interface Problem {
  level: "error" | "warning";
  where: string;
  message: string;
}

export type SectionTest = "LISTENING" | "READING";

export interface PlannedSection {
  test: SectionTest;
  section: number;
  title: string;
  text: string;
  audio: string;
}

export interface PlannedQuestion {
  test: SectionTest;
  section: number;
  start: number;
  end: number;
  label: string;
  questionType: string;
  questionText: string;
  options: unknown;
  correctAnswer: string;
  points: number;
  instruction: string | null;
  /** Optional picture file shown above the question (e.g. a diagram to label). */
  image: string;
}

export interface PlannedWriting {
  taskType: "TASK1" | "TASK2";
  prompt: string;
  image: string;
  minWords: number;
  maxWords: number;
}

export interface ImportPlan {
  variant: string;
  title: string;
  durations: Record<"LISTENING" | "READING" | "WRITING", number | null>;
  sections: PlannedSection[];
  questions: PlannedQuestion[];
  writing: PlannedWriting[];
  files: string[];
}

export const SHEETS = {
  info: ["Test"],
  sections: ["Bölmələr", "Bolmeler", "Sections"],
  questions: ["Suallar", "Questions"],
  writing: ["Writing"],
};

export const QUESTION_COLUMNS = ["Test", "Section", "No", "Type", "Instruction", "Question", "Options", "Answer", "Note"];
export const SECTION_COLUMNS = ["Test", "Section", "Title", "Text", "Audio", "Note"];
export const WRITING_COLUMNS = ["Task", "Prompt", "Image", "MinWords", "MaxWords"];

const TFNG = ["TRUE", "FALSE", "NOT GIVEN"];
const YNNG = ["YES", "NO", "NOT GIVEN"];
const TODO_MARK = "❗";

const str = (v: Cell) => (v === null || v === undefined ? "" : String(v)).trim();

function typeOf(raw: string): { db: string; kind: "gap" | "tfng" | "ynng" | "mc" | "matching" } | null {
  const t = raw.toUpperCase().replace(/\s+/g, "");
  if (["GAP", "BOŞLUQ", "FILL", "FILL_BLANK", "SENTENCE_COMPLETION", "NOTE_COMPLETION"].includes(t))
    return { db: "SENTENCE_COMPLETION", kind: "gap" };
  if (["TRUE/FALSE/NOTGIVEN", "TFNG", "TRUE_FALSE_NG"].includes(t)) return { db: "TRUE_FALSE_NG", kind: "tfng" };
  if (["YES/NO/NOTGIVEN", "YNNG", "YES_NO_NG"].includes(t)) return { db: "YES_NO_NG", kind: "ynng" };
  if (["MC", "MULTIPLE_CHOICE", "ÇOXVARIANTLI"].includes(t)) return { db: "MULTIPLE_CHOICE", kind: "mc" };
  if (["MATCHING", "UYĞUNLAŞDIRMA"].includes(t)) return { db: "MATCHING", kind: "matching" };
  return null;
}

function judgement(raw: string, allowed: string[]): string | null {
  const v = raw.toUpperCase().replace(/\s+/g, " ").trim();
  const map: Record<string, string> = { NG: "NOT GIVEN", T: "TRUE", F: "FALSE", Y: "YES", N: "NO" };
  const out = map[v] ?? v;
  return allowed.includes(out) ? out : null;
}

function testOf(raw: string): SectionTest | null {
  const t = raw.toUpperCase();
  if (t.startsWith("LISTEN")) return "LISTENING";
  if (t.startsWith("READ")) return "READING";
  return null;
}

export function parseWorkbook(wb: RawWorkbook): { plan: ImportPlan; problems: Problem[] } {
  const problems: Problem[] = [];
  const err = (where: string, message: string) => problems.push({ level: "error", where, message });
  const warn = (where: string, message: string) => problems.push({ level: "warning", where, message });

  // ---- Test sheet: key/value rows ----
  const info: Record<string, string> = {};
  for (const row of wb.info || []) {
    const k = str(row?.[0]).toLowerCase();
    if (k) info[k] = str(row?.[1]);
  }
  const pick = (...keys: string[]) => keys.map((k) => info[k.toLowerCase()]).find((v) => v) || "";
  const minutes = (...keys: string[]) => {
    const n = parseInt(pick(...keys), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const variant = pick("Variant");
  const title = pick("Başlıq", "Basliq", "Title") || (variant ? `Variant ${variant}` : "");
  if (!title) err("Test", "Başlıq (və ya Variant) yazılmayıb");
  const durations = {
    LISTENING: minutes("Listening müddəti (dəq)", "Listening"),
    READING: minutes("Reading müddəti (dəq)", "Reading"),
    WRITING: minutes("Writing müddəti (dəq)", "Writing"),
  };

  // ---- Sections ----
  const sections: PlannedSection[] = [];
  (wb.sections || []).forEach((r, i) => {
    const where = `Bölmələr, sətir ${i + 2}`;
    const test = testOf(str(r.Test));
    const section = parseInt(str(r.Section), 10);
    if (!str(r.Test) && !str(r.Section) && !str(r.Title)) return;
    if (!test) return err(where, `Test "${str(r.Test)}" tanınmadı (LISTENING və ya READING)`);
    if (!Number.isFinite(section) || section < 1) return err(where, "Section nömrəsi səhvdir");
    const s: PlannedSection = { test, section, title: str(r.Title), text: str(r.Text), audio: str(r.Audio) };
    if (s.title.includes(TODO_MARK)) err(where, "Başlıq tamamlanmayıb");
    if (test === "READING" && !s.text) err(where, "Reading mətni boşdur");
    if (test === "LISTENING" && !s.audio) err(where, "Audio faylın adı yazılmayıb");
    if (sections.some((x) => x.test === test && x.section === section)) err(where, `${test} ${section} iki dəfə yazılıb`);
    sections.push(s);
  });

  // ---- Questions ----
  const questions: PlannedQuestion[] = [];
  let lastInstruction: Record<string, string> = {};
  (wb.questions || []).forEach((r, i) => {
    const where = `Suallar, sətir ${i + 2} (№ ${str(r.No) || "?"})`;
    if (!str(r.Test) && !str(r.No) && !str(r.Question)) return;
    const test = testOf(str(r.Test));
    const section = parseInt(str(r.Section), 10);
    const no = str(r.No).replace(/[–—]/g, "-").replace(/\s+/g, "");
    const m = no.match(/^(\d+)(?:-(\d+))?$/);
    const type = typeOf(str(r.Type));
    const text = str(r.Question);
    const answer = str(r.Answer);
    const options = str(r.Options).split(/\r?\n/).map((o) => o.trim()).filter(Boolean);
    const instruction = str(r.Instruction);

    if (!test) return err(where, `Test "${str(r.Test)}" tanınmadı`);
    if (!Number.isFinite(section)) return err(where, "Section yazılmayıb");
    if (!m) return err(where, `Nömrə "${str(r.No)}" səhvdir (məs. 5 və ya 11-12)`);
    if (!type) return err(where, `Tip "${str(r.Type)}" tanınmadı`);
    const start = parseInt(m[1], 10);
    const end = m[2] ? parseInt(m[2], 10) : start;
    if (end < start) return err(where, "Nömrə aralığı səhvdir");
    if (!sections.some((s) => s.test === test && s.section === section))
      err(where, `${test} ${section} "Bölmələr" vərəqində yoxdur`);
    if (!text || text.includes(TODO_MARK)) err(where, "Sual mətni yoxdur");
    if (instruction.includes(TODO_MARK)) err(where, "Təlimat tamamlanmayıb");
    if (!answer) err(where, "Cavab yazılmayıb");

    let correctAnswer = answer;
    let opts: unknown = null;
    const span = end - start + 1;

    if (type.kind === "gap") {
      if (span !== 1) err(where, "Boşluq sualı bir nömrə tutmalıdır");
      if (!/_{3,}/.test(text) && !text.includes(TODO_MARK)) err(where, "Mətndə ___ boşluğu yoxdur");
      if (options.length > 0) opts = options; // word list: the answer may be a letter
    } else if (type.kind === "tfng" || type.kind === "ynng") {
      const allowed = type.kind === "tfng" ? TFNG : YNNG;
      const j = judgement(answer, allowed);
      if (answer && !j) err(where, `Cavab ${allowed.join(" / ")} olmalıdır`);
      correctAnswer = j ?? answer;
      opts = allowed;
    } else {
      const letters = answer.split(/[,;\s]+/).map((l) => l.trim().toUpperCase()).filter(Boolean);
      if (options.length < 2) err(where, "Ən azı 2 variant lazımdır (hər biri ayrı sətirdə)");
      if (letters.some((l) => !/^[A-Z]$/.test(l) || l.charCodeAt(0) - 65 >= options.length))
        err(where, `Cavab "${answer}" variantlar arasında yoxdur`);
      if (new Set(letters).size !== letters.length) err(where, "Cavabda təkrar hərf var");
      if (type.kind === "mc" && letters.length !== span)
        err(where, `${span} nömrə üçün ${letters.length} cavab yazılıb`);
      if (type.kind === "matching" && span !== 1) err(where, "Uyğunlaşdırma sualı bir nömrə tutmalıdır");
      correctAnswer = letters.join(",");
      opts = type.kind === "mc" ? { items: options, maxSelections: letters.length || 1 } : options;
    }

    // An instruction applies to the following rows of the same section until a new one appears.
    const groupKey = `${test}-${section}`;
    const isNewGroup = instruction && instruction !== lastInstruction[groupKey];
    if (instruction) lastInstruction[groupKey] = instruction;

    questions.push({
      test, section, start, end,
      label: start === end ? String(start) : `${start}-${end}`,
      questionType: type.db,
      questionText: text,
      options: opts,
      correctAnswer,
      points: span,
      instruction: isNewGroup ? instruction : null,
      image: str(r.Image),
    });
  });
  lastInstruction = {};

  for (const test of ["LISTENING", "READING"] as const) {
    const qs = questions.filter((q) => q.test === test);
    if (qs.length === 0) {
      warn(test, "Sual yoxdur, bu test yaradılmayacaq");
      continue;
    }
    const seen = new Map<number, string>();
    for (const q of qs)
      for (let n = q.start; n <= q.end; n++) {
        if (seen.has(n)) err(test, `Sual ${n} iki dəfə var`);
        seen.set(n, q.label);
      }
    const max = Math.max(...seen.keys());
    const missing = Array.from({ length: max }, (_, i) => i + 1).filter((n) => !seen.has(n));
    if (missing.length) err(test, `Çatışmayan nömrələr: ${missing.join(", ")}`);
    if (max !== 40) warn(test, `Cəmi ${max} sual var (IELTS-də 40)`);
    const sorted = [...qs].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i].section < sorted[i - 1].section)
        err(test, `Sual ${sorted[i].label} əvvəlki bölmədən sonra gəlməlidir`);
    for (const s of sections.filter((x) => x.test === test))
      if (!qs.some((q) => q.section === s.section)) warn(test, `Bölmə ${s.section} üçün sual yoxdur`);
  }

  // ---- Writing ----
  const writing: PlannedWriting[] = [];
  (wb.writing || []).forEach((r, i) => {
    const where = `Writing, sətir ${i + 2}`;
    if (!str(r.Task) && !str(r.Prompt)) return;
    const task = parseInt(str(r.Task), 10);
    if (task !== 1 && task !== 2) return err(where, "Task 1 və ya 2 olmalıdır");
    const prompt = str(r.Prompt);
    if (!prompt || prompt.includes(TODO_MARK)) err(where, "Tapşırıq mətni yoxdur");
    const minWords = parseInt(str(r.MinWords), 10) || (task === 1 ? 150 : 250);
    const maxWords = parseInt(str(r.MaxWords), 10) || minWords * 2;
    if (maxWords < minWords) err(where, "MaxWords MinWords-dən kiçikdir");
    if (writing.some((w) => w.taskType === `TASK${task}`)) err(where, `Task ${task} iki dəfə yazılıb`);
    writing.push({ taskType: task === 1 ? "TASK1" : "TASK2", prompt, image: str(r.Image), minWords, maxWords });
  });

  const files = Array.from(new Set([
    ...sections.map((s) => s.audio).filter(Boolean),
    ...writing.map((w) => w.image).filter(Boolean),
    ...questions.map((q) => q.image).filter(Boolean),
  ]));

  return { plan: { variant, title, durations, sections, questions, writing, files }, problems };
}

/** Problems caused by files named in the workbook but not supplied. */
export function missingFiles(plan: ImportPlan, supplied: string[]): Problem[] {
  const have = new Set(supplied.map((f) => f.toLowerCase()));
  return plan.files
    .filter((f) => !have.has(f.toLowerCase()))
    .map((f) => ({ level: "error" as const, where: "Fayllar", message: `"${f}" yüklənməyib` }));
}
