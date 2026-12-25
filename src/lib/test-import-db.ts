import { prisma } from "@/lib/prisma";
import type { ImportPlan } from "@/lib/test-import";

/**
 * Creates the Listening, Reading and Writing tests of a plan in one transaction.
 * Tests are created inactive so an admin can review them before students see them.
 */
export async function createTestsFromPlan(plan: ImportPlan, fileUrls: Record<string, string>, userId: string) {
  const url = (name: string) => (name ? fileUrls[name.toLowerCase()] ?? null : null);

  return prisma.$transaction(async (tx) => {
    const created: { id: string; type: string; title: string; questions: number }[] = [];

    for (const type of ["LISTENING", "READING"] as const) {
      const qs = plan.questions.filter((q) => q.test === type).sort((a, b) => a.start - b.start);
      if (qs.length === 0) continue;
      const secs = plan.sections.filter((s) => s.test === type);
      const test = await tx.test.create({
        data: {
          title: `${plan.title} – ${type === "LISTENING" ? "Listening" : "Reading"}`,
          type,
          description: plan.variant ? `Variant ${plan.variant}` : null,
          createdById: userId,
          isActive: false,
          duration: plan.durations[type],
        },
      });

      const firstOfSection = new Set<number>();
      await tx.question.createMany({
        data: qs.map((q) => {
          const isFirst = !firstOfSection.has(q.section);
          firstOfSection.add(q.section);
          const sec = secs.find((s) => s.section === q.section);
          return {
            testId: test.id,
            questionText: q.questionText,
            questionType: q.questionType as never,
            options: (q.options ?? undefined) as never,
            correctAnswer: q.correctAnswer,
            section: q.section,
            order: q.start,
            points: q.points,
            instruction: q.instruction,
            imageUrl: url(q.image),
            passageTitle: isFirst ? sec?.title || null : null,
            passageText: isFirst && type === "READING" ? sec?.text || null : null,
          };
        }),
      });

      if (type === "LISTENING") {
        await tx.audioFile.createMany({
          data: secs
            .filter((s) => url(s.audio))
            .map((s) => ({ testId: test.id, filePath: url(s.audio)!, section: s.section, order: s.section })),
        });
      }
      created.push({ id: test.id, type, title: test.title, questions: qs.length });
    }

    if (plan.writing.length > 0) {
      const test = await tx.test.create({
        data: {
          title: `${plan.title} – Writing`,
          type: "WRITING",
          description: plan.variant ? `Variant ${plan.variant}` : null,
          createdById: userId,
          isActive: false,
          duration: plan.durations.WRITING,
        },
      });
      await tx.writingTask.createMany({
        data: plan.writing.map((w) => ({
          testId: test.id,
          taskType: w.taskType,
          prompt: w.prompt,
          imageUrl: url(w.image),
          minWords: w.minWords,
          maxWords: w.maxWords,
        })),
      });
      created.push({ id: test.id, type: "WRITING", title: test.title, questions: plan.writing.length });
    }

    return created;
  });
}
