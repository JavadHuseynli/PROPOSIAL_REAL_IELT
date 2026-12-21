import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { gradeAttempt } from "@/lib/grading";
import { getQuestionNumbers } from "@/lib/numbering";
import { rawOutOf40 } from "@/lib/ielts";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const attempt = await prisma.testAttempt.findUnique({
    where: { id },
    include: {
      test: {
        select: {
          id: true,
          title: true,
          type: true,
          description: true,
          duration: true,
        },
      },
      answers: {
        include: {
          question: true,
        },
      },
      writingSubmissions: {
        include: {
          writingTask: true,
          review: {
            include: { inlineComments: true },
          },
        },
      },
    },
  });

  if (!attempt) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }

  const isAdminOrDean =
    session.user.role === "ADMIN" || session.user.role === "DEAN";
  if (!isAdminOrDean && attempt.userId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const numbers = await getQuestionNumbers([attempt.testId]);
  // Raw score: one mark per question number, counted over the whole test (unanswered ones too).
  const questionPoints = await prisma.question.findMany({ where: { testId: attempt.testId }, select: { points: true } });
  const totalPoints = questionPoints.reduce((s, q) => s + q.points, 0);
  const earnedPoints = attempt.answers.reduce((s, a) => s + (a.points || 0), 0);

  return NextResponse.json({
    ...attempt,
    answers: attempt.answers.map((a) => ({ ...a, number: numbers[a.questionId] })),
    summary: { earnedPoints, totalPoints, raw40: rawOutOf40(earnedPoints, totalPoints) },
  });
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const attempt = await prisma.testAttempt.findUnique({
    where: { id },
    include: {
      test: {
        include: {
          questions: true,
        },
      },
    },
  });

  if (!attempt) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }

  if (attempt.userId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  const { answers, status } = body;

  // A finished attempt is final. Repeating "complete" (e.g. a retry after a lost connection)
  // returns the stored result instead of grading again; new answers are refused.
  if (attempt.status !== "IN_PROGRESS") {
    if (status === "COMPLETED" && !(Array.isArray(answers) && answers.length > 0)) {
      const done = await prisma.testAttempt.findUnique({
        where: { id },
        include: { test: { select: { id: true, title: true, type: true } } },
      });
      return NextResponse.json(done);
    }
    return NextResponse.json({ error: "Imtahan artiq tamamlanib, cavablar qebul edilmir" }, { status: 409 });
  }

  // Save answers if provided
  if (answers && Array.isArray(answers)) {
    for (const answer of answers) {
      const { questionId, userAnswer } = answer;
      if (typeof questionId !== "string" || typeof userAnswer !== "string") continue;
      if (!attempt.test.questions.some((q) => q.id === questionId)) continue;

      const existingAnswer = await prisma.answer.findFirst({
        where: { attemptId: id, questionId },
      });

      if (existingAnswer) {
        await prisma.answer.update({
          where: { id: existingAnswer.id },
          data: { userAnswer },
        });
      } else {
        await prisma.answer.create({
          data: {
            attemptId: id,
            questionId,
            userAnswer,
          },
        });
      }
    }
  }

  // Handle completion
  if (status === "COMPLETED") {
    const testType = attempt.test.type;

    if (testType === "LISTENING" || testType === "READING") {
      const result = await gradeAttempt(id);

      const updated = await prisma.testAttempt.update({
        where: { id },
        data: {
          status: "COMPLETED",
          completedAt: new Date(),
          score: result?.bandScore ?? null,
        },
        include: {
          test: {
            select: {
              id: true,
              title: true,
              type: true,
            },
          },
          answers: {
            include: { question: true },
          },
        },
      });

      return NextResponse.json(updated);
    }

    // For WRITING tests, just mark as completed (teacher will grade)
    const updated = await prisma.testAttempt.update({
      where: { id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
      },
      include: {
        test: {
          select: {
            id: true,
            title: true,
            type: true,
          },
        },
      },
    });

    return NextResponse.json(updated);
  }

  // If not completing, just return the attempt
  const updated = await prisma.testAttempt.findUnique({
    where: { id },
    include: {
      test: {
        select: {
          id: true,
          title: true,
          type: true,
        },
      },
      answers: true,
    },
  });

  return NextResponse.json(updated);
}
