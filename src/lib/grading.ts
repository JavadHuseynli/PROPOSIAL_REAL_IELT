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
    const share = scoreAnswer(ans.question, ans.userAnswer);
    const earned = share * ans.question.points;
    earnedPoints += earned;

    await prisma.answer.update({
      where: { id: ans.id },
      data: { isCorrect: share === 1, points: Math.round(earned) },
    });
  }

  const bandScore = totalPoints > 0
    ? Math.round((earnedPoints / totalPoints) * 10)
    : 0;

  return { bandScore, earnedPoints, totalPoints };
}
