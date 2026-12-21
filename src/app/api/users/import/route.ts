import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import * as XLSX from "xlsx";

// Excel columns (first sheet): Ad Soyad | FIN | Qrup (optional) | Rol (optional, admin only)
// Login and the first password are the FIN code.

const OK = "Ugurla yaradildi";
const pick = (row: Record<string, unknown>, keys: string[]) => {
  for (const k of Object.keys(row)) {
    if (keys.includes(k.trim().toLowerCase())) return String(row[k] ?? "").replace(/\s+/g, " ").trim();
  }
  return "";
};
const NAME = ["ad soyad", "ad_soyad", "name", "ad", "tələbənin soyadı və adı", "soyad ad", "soyadı adı"];
const FIN = ["fin", "fin kod", "fin_kod", "fin kodu"];
const GROUP = ["qrup", "group", "qrup adı"];
const ROLE = ["rol", "role"];

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const isAdmin = session.user.role === "ADMIN";
  if (!isAdmin && session.user.role !== "TEACHER") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  const groupId = (formData.get("groupId") as string | null) || null;
  if (!file) {
    return NextResponse.json({ error: "Fayl tələb olunur" }, { status: 400 });
  }

  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
  if (rows.length === 0) {
    return NextResponse.json({ error: "Excel faylında məlumat yoxdur" }, { status: 400 });
  }

  // Groups: the one chosen in the form wins; otherwise the "Qrup" column (created if missing, admins only).
  const groups = await prisma.group.findMany({ select: { id: true, name: true, teacherId: true } });
  const byName = new Map(groups.map((g) => [g.name.trim().toLowerCase(), g]));
  if (groupId && !groups.some((g) => g.id === groupId)) {
    return NextResponse.json({ error: "Seçilmiş qrup tapılmadı" }, { status: 400 });
  }
  if (groupId && !isAdmin && groups.find((g) => g.id === groupId)?.teacherId !== session.user.id) {
    return NextResponse.json({ error: "Bu qrup sizə aid deyil" }, { status: 403 });
  }

  const results: { name: string; fin: string; group: string; status: string }[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const name = pick(row, NAME);
    const fin = pick(row, FIN).replace(/\s/g, "").toUpperCase();
    const groupName = pick(row, GROUP);
    const role = pick(row, ROLE).toUpperCase() || "STUDENT";
    if (!name && !fin) continue; // empty line

    const push = (status: string, group = groupName) => results.push({ name: name || "?", fin: fin || "?", group, status });
    if (!name) { push("Ad boşdur"); continue; }
    if (!fin) { push("FIN boşdur"); continue; }
    if (!/^[A-Z0-9]{5,10}$/.test(fin)) { push("FIN düzgün deyil (5–10 hərf/rəqəm)"); continue; }
    if (seen.has(fin)) { push("FIN faylda təkrarlanır"); continue; }
    seen.add(fin);

    let targetGroupId = groupId;
    let targetGroupName = groups.find((g) => g.id === groupId)?.name || "";
    if (!targetGroupId && groupName) {
      let g = byName.get(groupName.toLowerCase());
      if (!g) {
        if (!isAdmin) { push(`Qrup tapılmadı: ${groupName}`); continue; }
        g = await prisma.group.create({ data: { name: groupName }, select: { id: true, name: true, teacherId: true } });
        byName.set(groupName.toLowerCase(), g);
      } else if (!isAdmin && g.teacherId !== session.user.id) {
        push(`Qrup sizə aid deyil: ${groupName}`); continue;
      }
      targetGroupId = g.id;
      targetGroupName = g.name;
    }

    const existing = await prisma.user.findFirst({
      where: { OR: [{ fin }, { email: `${fin.toLowerCase()}@student.ielts.az` }] },
      select: { id: true },
    });
    if (existing) { push("Bu FIN artıq mövcuddur", targetGroupName); continue; }

    const finalRole = !isAdmin ? "STUDENT" : (["TEACHER", "STUDENT", "DEAN", "ADMIN"].includes(role) ? role : "STUDENT");
    try {
      await prisma.user.create({
        data: {
          email: `${fin.toLowerCase()}@student.ielts.az`,
          password: await bcrypt.hash(fin, 10),
          name,
          fin,
          role: finalRole as "STUDENT",
          groupId: targetGroupId,
        },
      });
      push(OK, targetGroupName);
    } catch (err) {
      push(`Xəta: ${(err instanceof Error ? err.message : "").split("\n").pop()?.slice(0, 80)}`, targetGroupName);
    }
  }

  const success = results.filter((r) => r.status === OK).length;
  return NextResponse.json({ total: results.length, success, failed: results.length - success, results });
}
