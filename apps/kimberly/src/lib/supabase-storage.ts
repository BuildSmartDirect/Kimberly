import "server-only";

import { createClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";

const DOCUMENTS_BUCKET = "documents";

// Service-role key, server-only: bypasses Storage RLS, so every call here
// must already be scoped to the right tenant's storage path by its caller.
const storageClient = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY);

export async function uploadDocumentFile(path: string, bytes: Buffer, contentType: string): Promise<void> {
  const { error } = await storageClient.storage.from(DOCUMENTS_BUCKET).upload(path, bytes, {
    contentType,
    upsert: false,
  });
  if (error) {
    throw new Error(`Failed to upload document to storage: ${error.message}`);
  }
}

export async function deleteDocumentFile(path: string): Promise<void> {
  const { error } = await storageClient.storage.from(DOCUMENTS_BUCKET).remove([path]);
  if (error) {
    throw new Error(`Failed to delete document from storage: ${error.message}`);
  }
}
