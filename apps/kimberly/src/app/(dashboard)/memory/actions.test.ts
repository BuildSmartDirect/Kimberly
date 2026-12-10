import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { VOYAGE_API_KEY: "test-voyage-key" } }));

type Row = Record<string, unknown>;

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const state = vi.hoisted(() => ({
  userRow: undefined as Row | undefined,
  documentRow: undefined as Row | undefined,
  inserts: [] as Row[],
}));

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");
  const lookup = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () =>
            Promise.resolve(
              table === schema.users && state.userRow
                ? [state.userRow]
                : table === schema.documents && state.documentRow
                  ? [state.documentRow]
                  : [],
            ),
        }),
      }),
    }),
    insert: (_table: unknown) => ({
      values: (values: Row) => {
        state.inserts.push(values);
        return Promise.resolve();
      },
    }),
  };
  const db = {
    ...lookup,
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(lookup),
  };
  return { db };
});

vi.mock("@kimberly/logger", () => ({ writeAudit: vi.fn(() => Promise.resolve()) }));

const {
  createMemoryMock,
  updateMemoryMock,
  setMemoryActiveMock,
  deleteMemoryMock,
} = vi.hoisted(() => ({
  createMemoryMock: vi.fn(() => Promise.resolve({ id: "memory-1" })),
  updateMemoryMock: vi.fn(() => Promise.resolve()),
  setMemoryActiveMock: vi.fn(() => Promise.resolve()),
  deleteMemoryMock: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/brain/memories", () => ({
  createMemory: createMemoryMock,
  updateMemory: updateMemoryMock,
  setMemoryActive: setMemoryActiveMock,
  deleteMemory: deleteMemoryMock,
}));

const { processDocumentMock, deleteDocumentMock } = vi.hoisted(() => ({
  processDocumentMock: vi.fn(() => Promise.resolve()),
  deleteDocumentMock: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/brain/documents", async () => {
  const actual = await vi.importActual<typeof import("@/brain/documents")>("@/brain/documents");
  return { ...actual, processDocument: processDocumentMock, deleteDocument: deleteDocumentMock };
});

const { scanForMalwareMock } = vi.hoisted(() => ({
  scanForMalwareMock: vi.fn(() => Promise.resolve({ clean: true })),
}));
vi.mock("@/brain/malware-scan", () => ({ scanForMalware: scanForMalwareMock }));

const { uploadDocumentFileMock, deleteDocumentFileMock } = vi.hoisted(() => ({
  uploadDocumentFileMock: vi.fn(() => Promise.resolve()),
  deleteDocumentFileMock: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/lib/supabase-storage", () => ({
  uploadDocumentFile: uploadDocumentFileMock,
  deleteDocumentFile: deleteDocumentFileMock,
}));

const {
  acceptProposedMemoryAction,
  createMemoryAction,
  updateMemoryAction,
  setMemoryActiveAction,
  deleteMemoryAction,
  uploadDocumentAction,
  deleteDocumentAction,
} = await import("./actions");

const OWNER_ROW: Row = { id: "user-1", tenantId: "tenant-1", clerkUserId: "clerk-owner", email: "owner@x.com", role: "owner" };
const STAFF_ROW: Row = { id: "user-2", tenantId: "tenant-1", clerkUserId: "clerk-staff", email: "staff@x.com", role: "staff" };
const MEMORY_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  authMock.mockReset();
  state.userRow = undefined;
  state.documentRow = undefined;
  state.inserts = [];
  createMemoryMock.mockClear();
  updateMemoryMock.mockClear();
  setMemoryActiveMock.mockClear();
  deleteMemoryMock.mockClear();
  processDocumentMock.mockClear();
  deleteDocumentMock.mockClear();
  scanForMalwareMock.mockReset();
  scanForMalwareMock.mockResolvedValue({ clean: true });
  uploadDocumentFileMock.mockClear();
  deleteDocumentFileMock.mockClear();
});

function makeTextFile(name: string, content = "hello world"): File {
  return new File([content], name, { type: "text/plain" });
}

describe("acceptProposedMemoryAction", () => {
  it("owner can accept a proposed memory", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const result = await acceptProposedMemoryAction({ kind: "rule", content: "always add 5% waste" });

    expect(result).toEqual({ ok: true });
    expect(createMemoryMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      kind: "rule",
      content: "always add 5% waste",
      sourceMessageId: null,
      createdByUserId: "user-1",
    });
  });

  it("staff cannot accept a proposed memory", async () => {
    state.userRow = STAFF_ROW;
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionClaims: { fva: [5, 0] } });

    const result = await acceptProposedMemoryAction({ kind: "rule", content: "x" });

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(createMemoryMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid kind", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const result = await acceptProposedMemoryAction({ kind: "not-a-kind", content: "x" });

    expect(result).toEqual({ ok: false, error: "That suggestion isn't valid." });
    expect(createMemoryMock).not.toHaveBeenCalled();
  });
});

describe("createMemoryAction", () => {
  it("owner can add a memory manually", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("kind", "fact");
    formData.set("content", "Dana is the main rebar contact");
    const result = await createMemoryAction(formData);

    expect(result).toEqual({ ok: true });
    expect(createMemoryMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      kind: "fact",
      content: "Dana is the main rebar contact",
      createdByUserId: "user-1",
    });
  });

  it("rejects empty content", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("kind", "fact");
    formData.set("content", "");
    const result = await createMemoryAction(formData);

    expect(result).toEqual({ ok: false, error: "Enter a valid kind and content." });
    expect(createMemoryMock).not.toHaveBeenCalled();
  });
});

describe("updateMemoryAction", () => {
  it("owner can edit a memory's content", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("memoryId", MEMORY_ID);
    formData.set("content", "updated content");
    const result = await updateMemoryAction(formData);

    expect(result).toEqual({ ok: true });
    expect(updateMemoryMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      memoryId: MEMORY_ID,
      content: "updated content",
      actorUserId: "user-1",
    });
  });

  it("staff cannot edit a memory", async () => {
    state.userRow = STAFF_ROW;
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("memoryId", MEMORY_ID);
    formData.set("content", "hijacked");
    const result = await updateMemoryAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(updateMemoryMock).not.toHaveBeenCalled();
  });
});

describe("setMemoryActiveAction", () => {
  it("owner can deactivate a memory", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const result = await setMemoryActiveAction(MEMORY_ID, false);

    expect(result).toEqual({ ok: true });
    expect(setMemoryActiveMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      memoryId: MEMORY_ID,
      active: false,
      actorUserId: "user-1",
    });
  });

  it("rejects an invalid memory id", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const result = await setMemoryActiveAction("not-a-uuid", false);

    expect(result).toEqual({ ok: false, error: "Invalid memory." });
    expect(setMemoryActiveMock).not.toHaveBeenCalled();
  });
});

describe("deleteMemoryAction", () => {
  it("owner can delete a memory", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const result = await deleteMemoryAction(MEMORY_ID);

    expect(result).toEqual({ ok: true });
    expect(deleteMemoryMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      memoryId: MEMORY_ID,
      actorUserId: "user-1",
    });
  });

  it("read_only cannot delete a memory", async () => {
    state.userRow = { ...STAFF_ROW, role: "read_only" };
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionClaims: { fva: [5, 0] } });

    const result = await deleteMemoryAction(MEMORY_ID);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(deleteMemoryMock).not.toHaveBeenCalled();
  });
});

describe("uploadDocumentAction", () => {
  it("owner can upload and process a valid file", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("file", makeTextFile("notes.txt"));
    const result = await uploadDocumentAction(formData);

    expect(result).toEqual({ ok: true });
    expect(uploadDocumentFileMock).toHaveBeenCalledWith(
      expect.stringContaining("tenant-1/"),
      expect.any(Buffer),
      "text/plain",
    );
    expect(processDocumentMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tenantId: "tenant-1", fileType: "txt" }),
    );
    expect(state.inserts[0]).toMatchObject({ fileName: "notes.txt", fileType: "txt", status: "pending" });
  });

  it("staff cannot upload a document", async () => {
    state.userRow = STAFF_ROW;
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("file", makeTextFile("notes.txt"));
    const result = await uploadDocumentAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(uploadDocumentFileMock).not.toHaveBeenCalled();
  });

  it("rejects a disallowed file type", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("file", makeTextFile("virus.exe"));
    const result = await uploadDocumentAction(formData);

    expect(result.ok).toBe(false);
    expect(uploadDocumentFileMock).not.toHaveBeenCalled();
  });

  it("rejects a file over the size limit", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const oversized = new File([new Uint8Array(21 * 1024 * 1024)], "big.txt", { type: "text/plain" });
    const formData = new FormData();
    formData.set("file", oversized);
    const result = await uploadDocumentAction(formData);

    expect(result).toEqual({ ok: false, error: "That file is larger than the 20 MB limit." });
    expect(uploadDocumentFileMock).not.toHaveBeenCalled();
  });

  it("rejects a file that fails the malware scan", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });
    scanForMalwareMock.mockResolvedValueOnce({ clean: false });

    const formData = new FormData();
    formData.set("file", makeTextFile("notes.txt"));
    const result = await uploadDocumentAction(formData);

    expect(result).toEqual({ ok: false, error: "That file failed a malware scan." });
    expect(uploadDocumentFileMock).not.toHaveBeenCalled();
  });
});

describe("deleteDocumentAction", () => {
  it("owner can delete a document and its storage file", async () => {
    state.userRow = OWNER_ROW;
    state.documentRow = { storagePath: "tenant-1/doc-1/notes.txt" };
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const documentId = "22222222-2222-2222-2222-222222222222";
    const result = await deleteDocumentAction(documentId);

    expect(result).toEqual({ ok: true });
    expect(deleteDocumentFileMock).toHaveBeenCalledWith("tenant-1/doc-1/notes.txt");
    expect(deleteDocumentMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      documentId,
      actorUserId: "user-1",
    });
  });

  it("staff cannot delete a document", async () => {
    state.userRow = STAFF_ROW;
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionClaims: { fva: [5, 0] } });

    const result = await deleteDocumentAction("22222222-2222-2222-2222-222222222222");

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(deleteDocumentMock).not.toHaveBeenCalled();
  });
});
