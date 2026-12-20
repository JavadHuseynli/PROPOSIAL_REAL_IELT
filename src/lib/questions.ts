// Shared question logic used by the student page, the result pages and the graders.
// Keep this file free of server-only imports: it also runs in the browser.

export interface OptionItem {
  label: string; // "A", "B"... or "i", "ii"... when the options carry their own numerals
  value: string; // text without the label
  raw: string; // text exactly as stored
}

interface QuestionLike {
  questionText: string;
  questionType: string;
  options?: unknown;
  points: number;
}

export const normalizeAnswer = (s: string) =>
  s.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");

const ROMAN_PREFIX = /^([ivx]+)\s*[-–.):]\s+(.+)$/;

// Supports every stored format: string[], {label,value}[], {items}, {rightItems} and JSON strings.
export function parseOptions(raw: unknown): OptionItem[] {
  let data: any = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return [];
    }
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    data = data.items ?? data.rightItems;
  }
  if (!Array.isArray(data)) return [];

  const items: OptionItem[] = data.map((o: any, i: number) => {
    const letter = String.fromCharCode(65 + i);
    if (o && typeof o === "object") {
      const value = String(o.value ?? o.label ?? "");
      return { label: String(o.label ?? letter), value, raw: value };
    }
    return { label: letter, value: String(o), raw: String(o) };
  });

  // Headings such as "iv - A single certainty": the numeral is the label.
  const numerals = items.map((o) => o.raw.match(ROMAN_PREFIX));
  if (items.length > 1 && numerals.every(Boolean)) {
    return items.map((o, i) => ({ label: numerals[i]![1], value: numerals[i]![2], raw: o.raw }));
  }
  return items;
}

// Index of the option that `token` refers to, by label, text or position. -1 if none.
function findOption(token: string, options: OptionItem[]): number {
  const t = token.trim();
  if (!t) return -1;

  const exact = options.findIndex((o) => o.label === t);
  if (exact !== -1) return exact;

  const n = normalizeAnswer(t);
  const byText = options.findIndex(
    (o) => normalizeAnswer(o.raw) === n || normalizeAnswer(o.value) === n
  );
  if (byText !== -1) return byText;

  // Older answers to numeral headings were stored by position ("D" for "iv").
  if (/^[A-Z]$/.test(t)) {
    const pos = t.charCodeAt(0) - 65;
    if (pos < options.length) return pos;
  }
  return options.findIndex((o) => o.label.toLowerCase() === n);
}

// Resolves "C,E" or "first text,second text" to option indexes. Option texts may contain commas.
export function resolveSelections(
  value: string,
  options: OptionItem[]
): { indexes: number[]; unknown: number } {
  const tokens = value.split(",");
  const indexes = new Set<number>();
  let unknown = 0;
  let i = 0;
  while (i < tokens.length) {
    let matched = false;
    for (let end = tokens.length; end > i; end--) {
      const idx = findOption(tokens.slice(i, end).join(","), options);
      if (idx !== -1) {
        indexes.add(idx);
        i = end;
        matched = true;
        break;
      }
    }
    if (!matched) {
      if (tokens[i].trim()) unknown++;
      i++;
    }
  }
  return { indexes: [...indexes], unknown };
}

// How many options the student has to choose.
export function getAnswerCount(q: QuestionLike & { correctAnswer: string }): number {
  if (q.questionType !== "MULTIPLE_CHOICE") return 1;
  const declared = parseInt((q.options as any)?.maxSelections) || 1;
  const key = resolveSelections(q.correctAnswer, parseOptions(q.options));
  return Math.max(declared, key.indexes.length, 1);
}

// Share of the question answered correctly, from 0 to 1.
export function scoreAnswer(
  q: QuestionLike & { correctAnswer: string },
  userAnswer: string
): number {
  if (q.questionType === "NOTE_COMPLETION") {
    const key = parseBlankMap(q.correctAnswer);
    if (key) {
      const user = parseBlankMap(userAnswer) || {};
      const blanks = Object.keys(key);
      if (blanks.length === 0) return 0;
      const hits = blanks.filter((k) => user[k] && matchesKey(String(user[k]), String(key[k] || ""))).length;
      return hits / blanks.length;
    }
  }

  if (["MULTIPLE_CHOICE", "MATCHING", "SENTENCE_COMPLETION"].includes(q.questionType)) {
    const options = parseOptions(q.options);
    const key = resolveSelections(q.correctAnswer, options);
    if (key.indexes.length > 0 && key.unknown === 0) {
      const user = resolveSelections(userAnswer, options);
      const hits = user.indexes.filter((i) => key.indexes.includes(i)).length;
      // Choosing more options than allowed must not pay off.
      const extra = Math.max(0, user.indexes.length + user.unknown - key.indexes.length);
      return Math.max(0, hits - extra) / key.indexes.length;
    }
  }

  return matchesKey(userAnswer, q.correctAnswer) ? 1 : 0;
}

// A key may list accepted alternatives separated by "|", e.g. "beach | beaches".
export function matchesKey(userAnswer: string, key: string): boolean {
  const user = normalizeAnswer(userAnswer);
  if (!user) return false;
  return key.split("|").some((alt) => normalizeAnswer(alt) === user);
}

function parseBlankMap(value: string): Record<string, string> | null {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {}
  return null;
}

// Human-readable answer: "C. 1926" instead of a bare letter or a bare text.
export function formatAnswer(q: { questionType: string; options?: unknown }, value: string): string {
  if (!["MULTIPLE_CHOICE", "MATCHING", "SENTENCE_COMPLETION"].includes(q.questionType)) return value;
  const options = parseOptions(q.options);
  const { indexes, unknown } = resolveSelections(value, options);
  if (indexes.length === 0 || unknown > 0) return value;
  return indexes
    .sort((a, b) => a - b)
    .map((i) => {
      const o = options[i];
      return o.label === o.value ? o.label : `${o.label}. ${o.value}`;
    })
    .join("; ");
}

export interface NumberRange {
  start: number;
  end: number;
}

export const formatRange = (r?: NumberRange) =>
  !r ? "" : r.start === r.end ? String(r.start) : `${r.start}–${r.end}`;

// Exam numbering: a "choose TWO" question takes two numbers, a note with ten blanks takes ten.
// Passage/part placeholders (points = 0) are skipped.
export function buildNumbering(
  questions: (QuestionLike & { id: string; section: number; order: number; answerCount?: number })[]
): Record<string, NumberRange> {
  const map: Record<string, NumberRange> = {};
  let next = 1;
  const sorted = questions
    .filter((q) => q.points > 0)
    .sort((a, b) => (a.section || 1) - (b.section || 1) || a.order - b.order);
  for (const q of sorted) {
    const blanks =
      q.questionType === "NOTE_COMPLETION"
        ? new Set(q.questionText.match(/\{\{\d+\}\}/g) || []).size
        : 0;
    const slots = Math.max(1, blanks, q.answerCount ?? 1);
    map[q.id] = { start: next, end: next + slots - 1 };
    next += slots;
  }
  return map;
}
