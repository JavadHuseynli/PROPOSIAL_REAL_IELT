import type { Prisma, PrismaClient } from "@prisma/client";
import { roundBand, writingBand } from "@/lib/ielts";

type Db = PrismaClient | Prisma.TransactionClient;

/** A band entered by a teacher: 0–9 in steps of 0.5, or null when invalid. */
export function parseBand(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 9) return null;
  return Math.round(n * 2) / 2;
}

/** Task band: the mean of the four criteria with IELTS rounding. */
export function taskBand(c: { taskAchievement: number; coherenceCohesion: number; lexicalResource: number; grammaticalRange: number }) {
  return roundBand((c.taskAchievement + c.coherenceCohesion + c.lexicalResource + c.grammaticalRange) / 4);
}

/**
 * Writing score of an attempt: Task 2 weighs twice as much as Task 1.
 * The attempt is GRADED once every submitted task has a review.
 */
export async function updateWritingAttemptScore(db: Db, attemptId: string) {
  const subs = await db.writingSubmission.findMany({
    where: { attemptId },
    select: { review: { select: { overallBand: true } }, writingTask: { select: { taskType: true } } },
  });
  const band = (type: string) => subs.find((s) => s.writingTask.taskType === type)?.review?.overallBand ?? null;
  const score = writingBand(band("TASK1"), band("TASK2"));
  const allReviewed = subs.length > 0 && subs.every((s) => s.review);
  await db.testAttempt.update({
    where: { id: attemptId },
    data: { score, ...(allReviewed && { status: "GRADED" }) },
  });
  return score;
}
