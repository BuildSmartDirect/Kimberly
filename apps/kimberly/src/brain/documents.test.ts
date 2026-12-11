import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { VOYAGE_API_KEY: "test-voyage-key" } }));

const { embedForStorageMock } = vi.hoisted(() => ({
  embedForStorageMock: vi.fn((texts: string[]) => Promise.resolve(texts.map(() => [0.1, 0.2]))),
}));
vi.mock("./embeddings", () => ({ embedForStorage: embedForStorageMock }));

const { writeAuditMock } = vi.hoisted(() => ({ writeAuditMock: vi.fn(() => Promise.resolve()) }));
vi.mock("@kimberly/logger", () => ({ writeAudit: writeAuditMock }));

const extractTextMock = vi.fn(() => Promise.resolve({ totalPages: 1, text: "pdf text content" }));
const getDocumentProxyMock = vi.fn(() => Promise.resolve({}));
vi.mock("unpdf", () => ({ extractText: extractTextMock, getDocumentProxy: getDocumentProxyMock }));

const extractRawTextMock = vi.fn(() => Promise.resolve({ value: "docx text content" }));
vi.mock("mammoth", () => ({ extractRawText: extractRawTextMock }));

type Row = Record<string, unknown>;

function fakeDb() {
  const state = { updates: [] as Row[], inserts: [] as Row[], deletes: [] as Row[] };
  const tx = {
    update: (_table: unknown) => ({
      set: (values: Row) => ({
        where: () => {
          state.updates.push(values);
          return Promise.resolve();
        },
      }),
    }),
    insert: (_table: unknown) => ({
      values: (values: Row | Row[]) => {
        state.inserts.push(...(Array.isArray(values) ? values : [values]));
        return Promise.resolve();
      },
    }),
    delete: (_table: unknown) => ({
      where: () => {
        state.deletes.push({});
        return Promise.resolve();
      },
    }),
  };
  const db = {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  };
  return { db: db as unknown as import("@kimberly/db").Database, state };
}

vi.mock("@kimberly/db", async () => {
  const actual = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");
  return {
    ...actual,
    withTenant: (db: unknown, _tenantId: string, fn: (tx: unknown) => Promise<unknown>) =>
      (db as { transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown> }).transaction(fn),
  };
});

const { chunkText, processDocument, deleteDocument } = await import("./documents");

beforeEach(() => {
  embedForStorageMock.mockClear();
  writeAuditMock.mockClear();
  extractTextMock.mockClear();
  extractRawTextMock.mockClear();
});

describe("chunkText", () => {
  it("returns no chunks for empty text", () => {
    expect(chunkText("   ")).toEqual([]);
  });

  it("returns a single chunk when text fits in one window", () => {
    expect(chunkText("short text")).toEqual(["short text"]);
  });

  it("splits long text into overlapping chunks", () => {
    const text = "a".repeat(4500);
    const chunks = chunkText(text);

    expect(chunks.length).toBeGreaterThan(1);
    // Overlap: the end of one chunk reappears at the start of the next.
    expect(chunks[0]?.slice(-200)).toEqual(chunks[1]?.slice(0, 200));
    expect(chunks.join("").length).toBeGreaterThanOrEqual(text.length);
  });
});

describe("processDocument", () => {
  it("extracts, chunks, embeds, and marks a PDF ready", async () => {
    const { db, state } = fakeDb();

    await processDocument(db, {
      tenantId: "tenant-1",
      documentId: "doc-1",
      fileType: "pdf",
      bytes: Buffer.from("fake pdf bytes"),
    });

    expect(getDocumentProxyMock).toHaveBeenCalled();
    expect(embedForStorageMock).toHaveBeenCalledWith(["pdf text content"]);
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({ documentId: "doc-1", chunkIndex: 0, content: "pdf text content" });
    expect(state.updates.at(-1)).toMatchObject({ status: "ready" });
  });

  it("extracts a DOCX file via mammoth", async () => {
    const { db } = fakeDb();

    await processDocument(db, {
      tenantId: "tenant-1",
      documentId: "doc-2",
      fileType: "docx",
      bytes: Buffer.from("fake docx bytes"),
    });

    expect(extractRawTextMock).toHaveBeenCalled();
    expect(embedForStorageMock).toHaveBeenCalledWith(["docx text content"]);
  });

  it("decodes txt/md files directly without an extraction library", async () => {
    const { db } = fakeDb();

    await processDocument(db, {
      tenantId: "tenant-1",
      documentId: "doc-3",
      fileType: "txt",
      bytes: Buffer.from("plain text content"),
    });

    expect(embedForStorageMock).toHaveBeenCalledWith(["plain text content"]);
  });

  it("marks the document failed and rethrows when extraction finds no text", async () => {
    extractTextMock.mockResolvedValueOnce({ totalPages: 1, text: "   " });
    const { db, state } = fakeDb();

    await expect(
      processDocument(db, { tenantId: "tenant-1", documentId: "doc-4", fileType: "pdf", bytes: Buffer.from("x") }),
    ).rejects.toThrow("No extractable text found");

    const failedUpdate = state.updates.find((u) => u.status === "failed");
    expect(failedUpdate).toMatchObject({ status: "failed", errorMessage: "No extractable text found in this document" });
  });

  it("marks the document failed when embedding throws", async () => {
    embedForStorageMock.mockRejectedValueOnce(new Error("Voyage is down"));
    const { db, state } = fakeDb();

    await expect(
      processDocument(db, { tenantId: "tenant-1", documentId: "doc-5", fileType: "txt", bytes: Buffer.from("hi") }),
    ).rejects.toThrow("Voyage is down");

    expect(state.updates.find((u) => u.status === "failed")).toMatchObject({ errorMessage: "Voyage is down" });
  });
});

describe("deleteDocument", () => {
  it("deletes the row and writes an audit entry", async () => {
    const { db, state } = fakeDb();

    await deleteDocument(db, { tenantId: "tenant-1", documentId: "doc-1", actorUserId: "user-1" });

    expect(state.deletes).toHaveLength(1);
    expect(writeAuditMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ action: "document.delete", target: "document:doc-1" }),
    );
  });
});
