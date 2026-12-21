import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { parseBand, taskBand, updateWritingAttemptScore } from "@/lib/writing-score";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const isAdmin = session.user.role === "ADMIN";
  if (session.user.role !== "TEACHER" && !isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  const {
    submissionId,
    score,         // admin: one IELTS band (0–9) for the task
    taskAchievement,
    coherenceCohesion,
    lexicalResource,
    grammaticalRange,
    overallBand,
    correctedContent,
    comments,
    inlineComments,
  } = body;

  if (!submissionId) {
    return NextResponse.json({ error: "submissionId is required" }, { status: 400 });
  }

  // IELTS bands 0–9 (step 0.5). Admin may send one band for the task; a teacher sends the four criteria.
  const criteria = isAdmin && score != null
    ? { taskAchievement: parseBand(score), coherenceCohesion: parseBand(score), lexicalResource: parseBand(score), grammaticalRange: parseBand(score) }
    : { taskAchievement: parseBand(taskAchievement), coherenceCohesion: parseBand(coherenceCohesion), lexicalResource: parseBand(lexicalResource), grammaticalRange: parseBand(grammaticalRange) };
  if (Object.values(criteria).some((v) => v == null)) {
    return NextResponse.json({ error: "Bütün ballar 0–9 arasında olmalıdır (0.5 addımla)" }, { status: 400 });
  }
  const finalTA = criteria.taskAchievement!;
  const finalCC = criteria.coherenceCohesion!;
  const finalLR = criteria.lexicalResource!;
  const finalGR = criteria.grammaticalRange!;
  const finalScore = taskBand({ taskAchievement: finalTA, coherenceCohesion: finalCC, lexicalResource: finalLR, grammaticalRange: finalGR });
  void overallBand;

  // Verify the submission exists
  const submission = await prisma.writingSubmission.findUnique({
    where: { id: submissionId },
    include: { review: true },
  });

  if (!submission) {
    return NextResponse.json(
      { error: "Submission not found" },
      { status: 404 }
    );
  }

  if (submission.review) {
    return NextResponse.json(
      { error: "This submission already has a review" },
      { status: 409 }
    );
  }

  // Create review with inline comments in a transaction
  const review = await prisma.$transaction(async (tx) => {
    const createdReview = await tx.writingReview.create({
      data: {
        submissionId,
        teacherId: session.user.id,
        taskAchievement: finalTA,
        coherenceCohesion: finalCC,
        lexicalResource: finalLR,
        grammaticalRange: finalGR,
        overallBand: finalScore,
        correctedContent: correctedContent || null,
        comments: comments || null,
      },
    });

    // Create inline comments if provided
    if (inlineComments && Array.isArray(inlineComments)) {
      for (const ic of inlineComments) {
        await tx.inlineComment.create({
          data: {
            reviewId: createdReview.id,
            startIndex: ic.startIndex,
            endIndex: ic.endIndex,
            originalText: ic.originalText,
            suggestedText: ic.suggestedText || null,
            comment: ic.comment,
          },
        });
      }
    }

    // Writing score of the attempt: (Task 1 + 2 × Task 2) / 3; GRADED once every task is reviewed.
    await updateWritingAttemptScore(tx, submission.attemptId);

    return createdReview;
  });

  // Fetch the full review with inline comments
  const fullReview = await prisma.writingReview.findUnique({
    where: { id: review.id },
    include: {
      inlineComments: true,
      teacher: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  return NextResponse.json(fullReview, { status: 201 });
}
