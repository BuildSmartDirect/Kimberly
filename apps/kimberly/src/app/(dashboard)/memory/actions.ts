"use server";

import { randomUUID } from "node:crypto";

import { auth } from "@clerk/nextjs/server";
import {
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  UnauthenticatedError,
} from "@kimberly/auth";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { documents, withTenant } from "@kimberly/db";
import { writeAudit } from "@kimberly/logger";
import { eq } from "drizzle-orm";

import {
  ALLOWED_FILE_TYPES,
  deleteDocument,
  MAX_FILE_SIZE_BYTES,
  processDocument,
  type DocumentFileType,
} from "@/brain/documents";
import { createMemory, deleteMemory, setMemoryActive, updateMemory } from "@/brain/memories";
import { scanForMalware } from "@/brain/malware-scan";
import { db } from "@/lib/db";
import { deleteDocumentFile, uploadDocumentFile } from "@/lib/supabase-storage";

export type ActionResult = { ok: true } | { ok: false; error: string };

async function requireMemoryManager() {
  const { userId, sessionClaims } = await auth();
  requireVerifiedSecondFactor(sessionClaims);
  return requireRole(db, userId, ["owner", "admin"]);
}

const acceptProposedMemoryInput = z.object({
  kind: z.enum(["fact", "rule", "decision", "preference"]),
  content: z.string().trim().min(1).max(20_000),
  sourceMessageId: z.string().uuid().optional(),
});

/**
 * Accepts a memory Kimberly proposed mid-chat (the propose_memory tool call
 * with no server-side execute — the client renders it as a card and calls
 * this action only when the owner clicks Accept). Rejecting needs no server
 * round-trip: the client just dismisses the card.
 */
export async function acceptProposedMemoryAction(input: {
  kind: string;
  content: string;
  sourceMessageId?: string;
}): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = acceptProposedMemoryInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "That suggestion isn't valid." };
  }

  try {
    await createMemory(db, {
      tenantId: actor.tenantId,
      kind: parsed.data.kind,
      content: parsed.data.content,
      sourceMessageId: parsed.data.sourceMessageId ?? null,
      createdByUserId: actor.id,
    });
  } catch (err) {
    console.error("acceptProposedMemoryAction failed", err);
    return { ok: false, error: "Couldn't save that memory. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}

const createMemoryInput = z.object({
  kind: z.enum(["fact", "rule", "decision", "preference"]),
  content: z.string().trim().min(1).max(20_000),
});

/** The Memory page's manual "add a memory" form. */
export async function createMemoryAction(formData: FormData): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = createMemoryInput.safeParse({
    kind: formData.get("kind"),
    content: formData.get("content"),
  });
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid kind and content." };
  }

  try {
    await createMemory(db, {
      tenantId: actor.tenantId,
      kind: parsed.data.kind,
      content: parsed.data.content,
      createdByUserId: actor.id,
    });
  } catch (err) {
    console.error("createMemoryAction failed", err);
    return { ok: false, error: "Couldn't save that memory. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}

const updateMemoryInput = z.object({
  memoryId: z.string().uuid(),
  content: z.string().trim().min(1).max(20_000),
});

export async function updateMemoryAction(formData: FormData): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = updateMemoryInput.safeParse({
    memoryId: formData.get("memoryId"),
    content: formData.get("content"),
  });
  if (!parsed.success) {
    return { ok: false, error: "Enter valid content." };
  }

  try {
    await updateMemory(db, {
      tenantId: actor.tenantId,
      memoryId: parsed.data.memoryId,
      content: parsed.data.content,
      actorUserId: actor.id,
    });
  } catch (err) {
    console.error("updateMemoryAction failed", err);
    return { ok: false, error: "Couldn't save that memory. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}

const memoryIdInput = z.object({ memoryId: z.string().uuid() });

export async function setMemoryActiveAction(memoryId: string, active: boolean): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = memoryIdInput.safeParse({ memoryId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid memory." };
  }

  try {
    await setMemoryActive(db, {
      tenantId: actor.tenantId,
      memoryId: parsed.data.memoryId,
      active,
      actorUserId: actor.id,
    });
  } catch (err) {
    console.error("setMemoryActiveAction failed", err);
    return { ok: false, error: "Couldn't update that memory. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}

export async function deleteMemoryAction(memoryId: string): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = memoryIdInput.safeParse({ memoryId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid memory." };
  }

  try {
    await deleteMemory(db, { tenantId: actor.tenantId, memoryId: parsed.data.memoryId, actorUserId: actor.id });
  } catch (err) {
    console.error("deleteMemoryAction failed", err);
    return { ok: false, error: "Couldn't delete that memory. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}

function inferFileType(fileName: string): DocumentFileType | null {
  const ext = fileName.split(".").pop()?.toLowerCase();
  return ext && (ALLOWED_FILE_TYPES as string[]).includes(ext) ? (ext as DocumentFileType) : null;
}

/** Validates, stores, and processes an uploaded document (extract -> chunk -> embed). */
export async function uploadDocumentAction(formData: FormData): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose a file to upload." };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return { ok: false, error: "That file is larger than the 20 MB limit." };
  }
  const fileType = inferFileType(file.name);
  if (!fileType) {
    return { ok: false, error: `Allowed file types: ${ALLOWED_FILE_TYPES.join(", ")}.` };
  }

  const bytes = Buffer.from(await file.arrayBuffer());

  const scan = await scanForMalware(bytes);
  if (!scan.clean) {
    return { ok: false, error: "That file failed a malware scan." };
  }

  const documentId = randomUUID();
  const storagePath = `${actor.tenantId}/${documentId}/${file.name}`;
  const contentType =
    fileType === "pdf"
      ? "application/pdf"
      : fileType === "docx"
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : fileType === "md"
          ? "text/markdown"
          : "text/plain";

  try {
    await withTenant(db, actor.tenantId, (tx) =>
      tx.insert(documents).values({
        id: documentId,
        tenantId: actor.tenantId,
        fileName: file.name,
        fileType,
        fileSizeBytes: file.size,
        storagePath,
        status: "pending",
        uploadedByUserId: actor.id,
      }),
    );

    await uploadDocumentFile(storagePath, bytes, contentType);

    await writeAudit(db, {
      tenantId: actor.tenantId,
      actorUserId: actor.id,
      action: "document.upload",
      target: `document:${documentId}`,
      inputsSummary: { fileName: file.name, fileType, fileSizeBytes: file.size },
      result: "success",
    });

    await processDocument(db, { tenantId: actor.tenantId, documentId, fileType, bytes });
  } catch (err) {
    console.error("uploadDocumentAction failed", err);
    return { ok: false, error: "Couldn't process that document. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}

export async function deleteDocumentAction(documentId: string): Promise<ActionResult> {
  let actor;
  try {
    actor = await requireMemoryManager();
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return { ok: false, error: "Not permitted." };
    }
    throw err;
  }

  const parsed = z.object({ documentId: z.string().uuid() }).safeParse({ documentId });
  if (!parsed.success) {
    return { ok: false, error: "Invalid document." };
  }

  try {
    const [row] = await withTenant(db, actor.tenantId, (tx) =>
      tx
        .select({ storagePath: documents.storagePath })
        .from(documents)
        .where(eq(documents.id, parsed.data.documentId))
        .limit(1),
    );
    if (row?.storagePath) {
      await deleteDocumentFile(row.storagePath);
    }
    await deleteDocument(db, { tenantId: actor.tenantId, documentId: parsed.data.documentId, actorUserId: actor.id });
  } catch (err) {
    console.error("deleteDocumentAction failed", err);
    return { ok: false, error: "Couldn't delete that document. Try again." };
  }

  revalidatePath("/memory");
  return { ok: true };
}
