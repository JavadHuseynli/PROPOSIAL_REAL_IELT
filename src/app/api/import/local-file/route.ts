import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { auth } from "@/lib/auth";

// Development only: stores an uploaded exam file under public/uploads/imports.
export async function PUT(req: NextRequest) {
  if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const session = await auth();
  if (session?.user?.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const rel = new URL(req.url).searchParams.get("path") || "";
  if (!/^imports\/[\w.\-]+$/.test(rel)) return NextResponse.json({ error: "Bad path" }, { status: 400 });

  const target = path.join(process.cwd(), "public", "uploads", rel);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(await req.arrayBuffer()));
  return NextResponse.json({ publicUrl: `/uploads/${rel}` });
}
