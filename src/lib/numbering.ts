import { prisma } from "@/lib/prisma";
import { buildNumbering, formatRange, getAnswerCount } from "@/lib/questions";

// Maps question id -> exam number label ("11" or "21–22") for the given tests.
export async function getQuestionNumbers(testIds: string[]) {
  const questions = await prisma.question.findMany({
    where: { testId: { in: testIds } },
    select: {
      id: true,
      testId: true,
      questionText: true,
      questionType: true,
      options: true,
      correctAnswer: true,
      section: true,
      order: true,
      points: true,
    },
  });

  const labels: Record<string, string> = {};
  for (const testId of new Set(testIds)) {
    const numbering = buildNumbering(
      questions
        .filter((q) => q.testId === testId)
        .map((q) => ({ ...q, answerCount: getAnswerCount(q) }))
    );
    for (const [id, range] of Object.entries(numbering)) labels[id] = formatRange(range);
  }
  return labels;
}
