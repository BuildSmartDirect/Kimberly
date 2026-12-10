import { documents, memories, withTenant } from "@kimberly/db";
import { desc } from "drizzle-orm";

import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

import { AddMemoryForm } from "./add-memory-form";
import { DocumentList } from "./document-list";
import { MemoryList } from "./memory-list";
import { UploadDocumentForm } from "./upload-document-form";

export default async function MemoryPage() {
  const user = await getCurrentUserOrRedirect(["owner", "admin"]);

  const [memoryRows, documentRows] = await Promise.all([
    withTenant(db, user.tenantId, (tx) =>
      tx
        .select({ id: memories.id, kind: memories.kind, content: memories.content, active: memories.active })
        .from(memories)
        .orderBy(desc(memories.createdAt)),
    ),
    withTenant(db, user.tenantId, (tx) =>
      tx
        .select({
          id: documents.id,
          fileName: documents.fileName,
          status: documents.status,
          errorMessage: documents.errorMessage,
        })
        .from(documents)
        .orderBy(desc(documents.createdAt)),
    ),
  ]);

  return (
    <div>
      <h1 className="text-2xl font-semibold">Memory</h1>
      <p className="mt-2 text-slate-500">Facts, rules, decisions, and preferences Kimberly remembers.</p>
      <AddMemoryForm />
      <MemoryList memories={memoryRows} />

      <h2 className="mt-10 text-xl font-semibold">Knowledge base</h2>
      <p className="mt-2 text-slate-500">Documents Kimberly can answer from and cite.</p>
      <UploadDocumentForm />
      <DocumentList documents={documentRows} />
    </div>
  );
}
