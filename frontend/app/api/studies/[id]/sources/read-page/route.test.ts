// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), askForPage: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { study: { findUnique: mocks.findUnique } } }));
vi.mock("@/lib/services/pages/read", async (original) => ({
  ...(await original<typeof import("@/lib/services/pages/read")>()),
  askForPage: mocks.askForPage,
}));

import { PageError } from "@/lib/services/pages/read";
import { POST } from "./route";

const ask = (body: unknown) =>
  POST(
    new NextRequest("http://localhost:3000/x", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "study" }) },
  );

describe("POST .../sources/read-page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.findUnique.mockResolvedValue({ id: "study" });
  });

  it("tells the form what the page says of itself, without its text", async () => {
    mocks.askForPage.mockResolvedValue({
      read: true,
      asked: "https://blog.example.org/notes",
      kind: "page",
      url: "https://blog.example.org/notes",
      title: "Hybrid Planning Notes",
      authors: ["Ada Example"],
      published: "2025-03-14",
      site: "The Example Blog",
      description: "Notes.",
      doi: "",
      keywords: [],
      language: "en",
      found: { title: "the tags for social sites" },
      text: "The whole text of the page.",
      html: "<p>The whole text of the page.</p>",
      words: 420,
      thin: false,
      record_only: false,
      whole_page: false,
      pdf: null,
      notes: [],
    });
    const response = await ask({ url: "  https://blog.example.org/notes " });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(mocks.askForPage).toHaveBeenCalledWith("https://blog.example.org/notes");
    expect(data).toMatchObject({
      read: true,
      title: "Hybrid Planning Notes",
      venue: "The Example Blog",
      publicationDate: "2025-03-14",
      words: 420,
    });
    expect(JSON.stringify(data)).not.toContain("The whole text of the page");
  });

  it("passes on why a page was not read", async () => {
    mocks.askForPage.mockResolvedValue({ read: false, asked: "x", reason: "No page there (404)." });
    const { data } = await (await ask({ url: "https://blog.example.org/gone" })).json();
    expect(data).toEqual({ read: false, reason: "No page there (404)." });
  });

  it.each([[{}], [{ url: "" }], [{ url: 5 }], ["not json"]])(
    "wants an address: %j",
    async (body) => {
      const response = await ask(body);
      expect(response.status).toBe(400);
      expect(mocks.askForPage).not.toHaveBeenCalled();
    },
  );

  it("knows no study of that name", async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect((await ask({ url: "https://blog.example.org/notes" })).status).toBe(404);
  });

  it("says so when the python service does not answer", async () => {
    mocks.askForPage.mockRejectedValue(new PageError("The python service does not answer."));
    const response = await ask({ url: "https://blog.example.org/notes" });
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe("The python service does not answer.");
  });
});
