import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// What the server already holds for an attempt; the offline client compares this with its
// local database and uploads only what is missing. No correct answers are included.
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
    select: {
      userId: true,
      status: true,
      answers: { select: { questionId: true, userAnswer: true } },
      writingSubmissions: { select: { writingTaskId: true, content: true }, orderBy: { submittedAt: "asc" } },
    },
  });

  if (!attempt) return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  if (attempt.userId !== session.user.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  return NextResponse.json(
    {
      status: attempt.status,
      answers: Object.fromEntries(attempt.answers.map((a) => [a.questionId, a.userAnswer])),
      writing: Object.fromEntries(attempt.writingSubmissions.map((w) => [w.writingTaskId, w.content])),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
