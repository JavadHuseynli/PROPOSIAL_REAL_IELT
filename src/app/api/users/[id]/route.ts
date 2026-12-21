import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      groupId: true,
      createdAt: true,
      group: { select: { id: true, name: true } },
      teacherOfGroups: { select: { id: true, name: true } },
    },
  });

  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json(user);
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Məlumat düzgün göndərilmədi" }, { status: 400 });
  }
  const { role, groupId, password, teacherGroupIds } = body;

  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "İstifadəçi tapılmadı" }, { status: 404 });
  }

  const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim() : undefined;
  // An empty e-mail keeps the current one (e-mail is required and unique).
  const email = typeof body.email === "string" && body.email.trim() ? body.email.trim() : undefined;
  const fin = body.fin === undefined ? undefined : (typeof body.fin === "string" && body.fin.trim() ? body.fin.replace(/\s/g, "") : null);

  if (name !== undefined && !name) {
    return NextResponse.json({ error: "Ad boş ola bilməz" }, { status: 400 });
  }
  if (role !== undefined && !["ADMIN", "TEACHER", "STUDENT", "DEAN"].includes(role)) {
    return NextResponse.json({ error: "Rol düzgün deyil" }, { status: 400 });
  }
  const finalRole = role ?? existing.role;
  if (finalRole === "STUDENT" && fin === null) {
    return NextResponse.json({ error: "Tələbə üçün FIN tələb olunur (giriş FIN ilə olur)" }, { status: 400 });
  }

  // Clear messages instead of a database error when the FIN or e-mail belongs to someone else.
  if (fin) {
    const other = await prisma.user.findFirst({ where: { fin: { equals: fin, mode: "insensitive" }, NOT: { id } }, select: { name: true } });
    if (other) return NextResponse.json({ error: `Bu FIN artıq başqa istifadəçidədir: ${other.name}` }, { status: 409 });
  }
  if (email) {
    const other = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, NOT: { id } }, select: { name: true } });
    if (other) return NextResponse.json({ error: `Bu e-poçt artıq başqa istifadəçidədir: ${other.name}` }, { status: 409 });
  }

  const hashedPassword =
    typeof password === "string" && password.trim().length > 0
      ? await bcrypt.hash(password, 10)
      : undefined;

  let user;
  try {
    user = await prisma.user.update({
      where: { id },
      data: {
        ...(email !== undefined && { email }),
        ...(name !== undefined && { name }),
        ...(role !== undefined && { role }),
        // Only students belong to a group.
        ...(finalRole !== "STUDENT" ? { groupId: null } : groupId !== undefined && { groupId: groupId || null }),
        ...(fin !== undefined && { fin }),
        ...(hashedPassword && { password: hashedPassword }),
      },
      select: {
        id: true,
        email: true,
        name: true,
        fin: true,
        role: true,
        groupId: true,
        createdAt: true,
      },
    });
  } catch (err) {
    console.error("User update failed:", err);
    return NextResponse.json(
      { error: "Yadda saxlanmadı: " + (err instanceof Error ? err.message.split("\n").pop() : "naməlum xəta") },
      { status: 500 }
    );
  }

  // For teachers: update which groups they teach
  if (Array.isArray(teacherGroupIds)) {
    // Remove this teacher from all their current groups
    await prisma.group.updateMany({
      where: { teacherId: id },
      data: { teacherId: null },
    });
    // Assign them to the selected groups
    if (teacherGroupIds.length > 0) {
      await prisma.group.updateMany({
        where: { id: { in: teacherGroupIds } },
        data: { teacherId: id },
      });
    }
  }

  return NextResponse.json(user);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  await prisma.user.delete({ where: { id } });

  return NextResponse.json({ message: "User deleted" });
}
