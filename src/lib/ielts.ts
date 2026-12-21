// Official IELTS band conversion (raw score out of 40 -> band 0-9).
// Listening and Academic Reading use the published IELTS conversion tables.

type Row = [minRaw: number, band: number];

const LISTENING: Row[] = [
  [39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [26, 6.5], [23, 6], [18, 5.5],
  [16, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [2, 1.5], [1, 1],
];

const READING: Row[] = [
  [39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5],
  [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [2, 1.5], [1, 1],
];

/** Raw score scaled to 40 questions (tests with a different total are scaled). */
export function rawOutOf40(earned: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((earned / total) * 40);
}

export function bandFromRaw(type: "LISTENING" | "READING", raw40: number): number {
  const table = type === "LISTENING" ? LISTENING : READING;
  for (const [min, band] of table) if (raw40 >= min) return band;
  return 0;
}

/** IELTS rounding: an average ending in .25 rounds up to .5, one ending in .75 rounds up to the next whole band. */
export function roundBand(value: number): number {
  return Math.floor(value * 2 + 0.5 + 1e-9) / 2;
}

/** Writing: Task 2 counts twice as much as Task 1. */
export function writingBand(task1: number | null, task2: number | null): number | null {
  if (task1 == null && task2 == null) return null;
  if (task1 == null) return roundBand(task2!);
  if (task2 == null) return roundBand(task1);
  return roundBand((task1 + 2 * task2) / 3);
}

/** Overall band: mean of the available module bands with IELTS rounding. */
export function overallBand(bands: (number | null | undefined)[]): number | null {
  const got = bands.filter((b): b is number => typeof b === "number");
  if (got.length === 0) return null;
  return roundBand(got.reduce((a, b) => a + b, 0) / got.length);
}

export function formatBand(band: number | null | undefined): string {
  return typeof band === "number" ? band.toFixed(1) : "–";
}
