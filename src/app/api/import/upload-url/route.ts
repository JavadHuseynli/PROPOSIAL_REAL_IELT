import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { STORAGE_BUCKET, storageConfigured } from "@/lib/storage";

const safeName = (name: string) =>
  name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-120);

// Where the browser should upload an exam file: Supabase Storage (production), or, in local
// development without Supabase, this server's public/uploads folder.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { name } = await req.json();
  if (!name || typeof name !== "string") return NextResponse.json({ error: "name lazimdir" }, { status: 400 });
  const path = `imports/${Date.now()}-${safeName(name)}`;

  if (storageConfigured()) {
    const { data, error } = await supabaseAdmin.storage.from(STORAGE_BUCKET).createSignedUploadUrl(path);
    if (error || !data) {
      return NextResponse.json({ error: "Signed URL yaradila bilmedi: " + (error?.message || "") }, { status: 500 });
    }
    const { data: pub } = supabaseAdmin.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    return NextResponse.json({ mode: "supabase", path, token: data.token, publicUrl: pub.publicUrl });
  }

  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Fayl saxlama (Supabase) qurulmayib" }, { status: 500 });
  }
  return NextResponse.json({
    mode: "local",
    uploadUrl: `/api/import/local-file?path=${encodeURIComponent(path)}`,
    publicUrl: `/uploads/${path}`,
  });
}
