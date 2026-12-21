// IELTS Academic Listening / Reading: number of correct answers (out of 40) -> band score.
const TABLE: [number, number][] = [
  [39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5],
  [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [2, 1.5], [1, 1],
];

/** Band for `correct` answers; a test with other than 40 marks is scaled to 40 first. */
export function bandFromCorrect(correct: number, total = 40): number {
  const raw = total > 0 && total !== 40 ? Math.round((correct * 40) / total) : Math.round(correct);
  for (const [min, band] of TABLE) if (raw >= min) return band;
  return 0;
}

export function formatBand(b: number): string {
  return b.toFixed(1);
}
