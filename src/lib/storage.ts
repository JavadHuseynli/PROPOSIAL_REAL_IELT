// Exam files (audio, images) live in the Supabase Storage bucket "uploads".

export const STORAGE_BUCKET = "uploads";

const supabaseUrl = () => (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "");

export function storageConfigured() {
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return /^https?:\/\//.test(supabaseUrl()) && key.length > 40;
}

/** Public URL prefix of the bucket, e.g. https://xyz.supabase.co/storage/v1/object/public/uploads/ */
export function publicBucketPrefix() {
  return `${supabaseUrl()}/storage/v1/object/public/${STORAGE_BUCKET}/`;
}

/** Accepts only files from our own bucket (or, in development, our own /uploads folder). */
export function isOwnFileUrl(url: string) {
  if (storageConfigured() && url.startsWith(publicBucketPrefix())) return true;
  return process.env.NODE_ENV !== "production" && /^\/uploads\/imports\/[\w.\-]+$/.test(url);
}
