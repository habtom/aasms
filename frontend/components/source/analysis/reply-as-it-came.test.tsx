import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/query-client";
import { ReplyAsItCame, VotedPaper, storedVoteOf, type StoredVote } from "./reply-as-it-came";

const stored = (fields: Partial<StoredVote>): StoredVote => ({
  stage: "SCREENING",
  criterionType: "INCLUSION",
  criterionIndex: 0,
  provider: "openai",
  reasoning: "fits",
  error: null,
  reply: '{"answer": "yes"}',
  createdAt: "2026-12-23T10:00:00.000Z",
  ...fields,
});

describe("the stored vote behind a vote on the page", () => {
  const at = { type: "inclusion" as const, index: 0 };

  it("is the one of this criterion and provider", () => {
    const votes = [
      stored({ provider: "claude", reply: "claude's" }),
      stored({ criterionIndex: 1, reply: "of the second criterion" }),
      stored({ criterionType: "EXCLUSION", reply: "of an exclusion criterion" }),
      stored({ reply: "the one" }),
    ];
    expect(storedVoteOf(votes, at, { provider: "openai", reasoning: "fits" })?.reply).toBe(
      "the one",
    );
    expect(storedVoteOf(votes, at, { provider: "gemini" })).toBeNull();
  });

  it("is the one that says the same, where the paper was screened on abstract and full text", () => {
    const votes = [
      stored({ reasoning: "the abstract names a planner", reply: "on the abstract" }),
      stored({
        stage: "FULL_TEXT",
        reasoning: "section 3 describes the planner",
        reply: "on the full text",
        createdAt: "2026-12-24T10:00:00.000Z",
      }),
    ];
    const shown = { provider: "openai", reasoning: "the abstract names a planner" };
    expect(storedVoteOf(votes, at, shown)?.reply).toBe("on the abstract");
    // Where none says the same, the newest
    expect(storedVoteOf(votes, at, { provider: "openai", reasoning: "?" })?.reply).toBe(
      "on the full text",
    );
    const failed = [stored({ reasoning: null, error: "cut off", reply: '{"quo' })];
    expect(storedVoteOf(failed, at, { provider: "openai", error: "cut off" })?.reply).toBe('{"quo');
  });
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ReplyAsItCame", () => {
  let root: Root | null = null;
  let page: HTMLElement;
  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    page?.remove();
    vi.unstubAllGlobals();
  });
  const vote = { provider: "openai", decision: true, confidence: 0.9, reasoning: "fits" };
  const at = { type: "inclusion" as const, index: 0 };
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const onPaperPage = async (votes: StoredVote[]) => {
    const asked = vi.fn<(url: string) => Promise<Response>>(async () =>
      Response.json({ data: { votes } }),
    );
    vi.stubGlobal("fetch", asked);
    page = document.body.appendChild(document.createElement("div"));
    root = createRoot(page);
    await act(async () =>
      root!.render(
        <QueryClientProvider client={createQueryClient()}>
          <VotedPaper.Provider value={{ studyId: "s1", sourceId: "p1" }}>
            <ReplyAsItCame vote={vote} at={at} />
          </VotedPaper.Provider>
        </QueryClientProvider>,
      ),
    );
    return asked;
  };
  const open = async () => {
    await act(async () => page.querySelector("button")!.click());
    await settle();
  };
  const shown = () => page.querySelector('[data-testid="reply-as-it-came"]')?.textContent;

  it("shows nothing where no paper is known", () => {
    expect(renderToStaticMarkup(<ReplyAsItCame vote={vote} at={at} />)).toBe("");
  });

  it("loads the reply only when it is asked for, and shows it as it came", async () => {
    const reply = '{"quote": "a planner", "answer": "yes",\n "explanation": "fits"}';
    const asked = await onPaperPage([stored({ reply })]);
    expect(page.querySelector("button")?.textContent).toBe("The reply as it came");
    expect(asked).not.toHaveBeenCalled();
    await open();
    expect(shown()).toBe(reply);
    expect(String(asked.mock.calls[0][0])).toContain("/api/studies/s1/sources/p1/analysis/votes");
  });

  it("says so when no reply is on record", async () => {
    await onPaperPage([stored({ reply: null })]);
    await open();
    expect(shown()).toContain("No reply is on record for this vote");
  });
});
