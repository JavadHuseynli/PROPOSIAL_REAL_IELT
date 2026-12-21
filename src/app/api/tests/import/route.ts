import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { missingFiles, parseWorkbook, type RawWorkbook } from "@/lib/test-import";
import { createTestsFromPlan } from "@/lib/test-import-db";
import { isOwnFileUrl } from "@/lib/storage";
import { prisma } from "@/lib/prisma";

// Creates tests from an exam workbook. The browser sends the sheet rows (already parsed from
// the .xlsx) and the URLs of the uploaded audio/image files; everything is validated again here.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json()) as { workbook: RawWorkbook; files: Record<string, string> };
  if (!body?.workbook) return NextResponse.json({ error: "workbook lazimdir" }, { status: 400 });

  const files = Object.fromEntries(
    Object.entries(body.files || {}).map(([name, url]) => [name.toLowerCase(), String(url)])
  );
  for (const u of Object.values(files)) {
    if (!isOwnFileUrl(u)) {
      return NextResponse.json({ error: "Fayl ünvanı qəbul edilmədi" }, { status: 400 });
    }
  }

  const { plan, problems } = parseWorkbook(body.workbook);
  const all = [...problems, ...missingFiles(plan, Object.keys(files))];
  const errors = all.filter((p) => p.level === "error");
  if (errors.length > 0) {
    return NextResponse.json({ error: "Faylda xətalar var", problems: all }, { status: 422 });
  }

  // A session can outlive its user (e.g. after the database was reset): ask to sign in again.
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true } });
  if (!user) {
    return NextResponse.json(
      { error: "Sessiyanız köhnədir (istifadəçi bazada tapılmadı). Çıxış edib yenidən daxil olun." },
      { status: 401 }
    );
  }

  try {
    const created = await createTestsFromPlan(plan, files, user.id);
    return NextResponse.json({ created, warnings: all }, { status: 201 });
  } catch (err) {
    console.error("Test import failed:", err);
    return NextResponse.json(
      { error: "Testlər bazaya yazılmadı: " + (err instanceof Error ? err.message.split("\n").pop() : "naməlum xəta") },
      { status: 500 }
    );
  }
}
