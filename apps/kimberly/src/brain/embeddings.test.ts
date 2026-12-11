import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { VOYAGE_API_KEY: "test-voyage-key" } }));

import { embedForQuery, embedForStorage } from "./embeddings";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

function okResponse(embeddings: number[][]) {
  return {
    ok: true,
    json: async () => ({
      data: embeddings.map((embedding, index) => ({ embedding, index })),
    }),
  };
}

describe("embedForStorage", () => {
  it("requests input_type=document for every text, in order", async () => {
    fetchMock.mockResolvedValue(okResponse([[0.1, 0.2], [0.3, 0.4]]));

    const result = await embedForStorage(["first", "second"]);

    expect(result).toEqual([[0.1, 0.2], [0.3, 0.4]]);
    expect(fetchMock.mock.calls[0]).toBeDefined();
    const [url, options] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://api.voyageai.com/v1/embeddings");
    expect(options.headers.Authorization).toBe("Bearer test-voyage-key");
    const body = JSON.parse(options.body);
    expect(body).toEqual({ input: ["first", "second"], model: "voyage-4", input_type: "document" });
  });

  it("re-orders the response by index, in case the API returns them out of order", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          { embedding: [9, 9], index: 1 },
          { embedding: [1, 1], index: 0 },
        ],
      }),
    });

    const result = await embedForStorage(["a", "b"]);

    expect(result).toEqual([[1, 1], [9, 9]]);
  });

  it("throws with the response body when the API call fails", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => '{"detail":"invalid API key"}',
    });

    await expect(embedForStorage(["x"])).rejects.toThrow(/401.*invalid API key/);
  });
});

describe("embedForQuery", () => {
  it("requests input_type=query for a single text", async () => {
    fetchMock.mockResolvedValue(okResponse([[0.5, 0.6]]));

    const result = await embedForQuery("find me something");

    expect(result).toEqual([0.5, 0.6]);
    expect(fetchMock.mock.calls[0]).toBeDefined();
    const [, options] = fetchMock.mock.calls[0] as [string, { body: string }];
    const body = JSON.parse(options.body);
    expect(body).toEqual({ input: ["find me something"], model: "voyage-4", input_type: "query" });
  });
});
