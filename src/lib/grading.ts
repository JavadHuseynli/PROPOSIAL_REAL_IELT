import { prisma } from "@/lib/prisma";
import { scoreAnswer } from "@/lib/questions";

export async function gradeAttempt(attemptId: string) {
  const attempt = await prisma.testAttempt.findUnique({
    where: { id: attemptId },
    include: { test: { include: { questions: true } } },
  });

  if (!attempt) return null;
  if (attempt.test.type !== "LISTENING" && attempt.test.type !== "READING") {
    return null;
  }

  const savedAnswers = await prisma.answer.findMany({
    where: { attemptId },
    include: { question: true },
  });

  const totalPoints = attempt.test.questions.reduce((sum, q) => sum + q.points, 0);
  let earnedPoints = 0;

  for (const ans of savedAnswers) {
    // One mark per question number: "Choose TWO" with one right letter earns 1 of 2.
    const share = scoreAnswer(ans.question, ans.userAnswer);
    const earned = Math.round(share * ans.question.points);
    earnedPoints += earned;

    await prisma.answer.update({
      where: { id: ans.id },
      data: { isCorrect: share === 1, points: earned },
    });
  }

  // The score is the number of marks: every question number is worth 1 (e.g. 25 of 40).
  const bandScore = earnedPoints;

  return { bandScore, earnedPoints, totalPoints };
}
