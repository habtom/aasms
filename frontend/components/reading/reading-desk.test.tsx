import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/query-client";
import type { ReadingPaper } from "@/lib/reading";
import { ReadingDesk } from "./reading-desk";

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let page: HTMLElement;
const onDecide = vi.fn();
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const note = () => page.querySelector<HTMLTextAreaElement>("#reading-note")!;
const press = async (key: string) => {
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key })));
  await settle();
};
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      note(),
      text,
    );
    note().dispatchEvent(new Event("input", { bubbles: true }));
  });
const paper = (id: string, more: Partial<ReadingPaper> = {}): ReadingPaper => ({
  id,
  decision: null,
  reason: null,
  note: null,
  ...more,
});

describe("ReadingDesk", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    onDecide.mockResolvedValue(undefined);
    window.scrollTo = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const id = /sources\/(\w+)\//.exec(url)![1];
        return Response.json({ id, title: `Title ${id}`, authors: [], keywords: [], votes: [] });
      }),
    );
    page = document.body.appendChild(document.createElement("div"));
    root = createRoot(page);
    await act(async () =>
      root.render(
        <QueryClientProvider client={createQueryClient()}>
          <ReadingDesk
            studyId="study-1"
            papers={[
              paper("p1"),
              paper("p2"),
              paper("p3", { decision: "UNCERTAIN", note: "Which agent?" }),
            ]}
            criteria={[]}
            showTool={false}
            onDecide={onDecide}
            finished={<p>All read</p>}
          />
        </QueryClientProvider>,
      ),
    );
    await settle();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  });

  it("keeps a note when the paper is skipped, and saves it with the decision", async () => {
    await type("Ask Marc");
    await press("ArrowRight");
    expect(note().value).toBe("");
    expect(onDecide).not.toHaveBeenCalled();
    await press("ArrowLeft");
    expect(note().value).toBe("Ask Marc");
    await press("i");
    expect(onDecide).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p1" }),
      expect.objectContaining({ decision: "INCLUDE", note: "Ask Marc" }),
    );
    // On to the next paper without a decision, with its own note
    expect(note().value).toBe("");
  });

  it("saves a note changed after the decision when the reader goes on", async () => {
    await press("ArrowRight");
    await press("ArrowRight");
    expect(note().value).toBe("Which agent?");
    await type("A robot");
    await press("ArrowLeft");
    expect(onDecide).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p3" }),
      expect.objectContaining({ decision: "UNCERTAIN", note: "A robot" }),
    );
    // Nothing changed: nothing to save
    await press("ArrowRight");
    await press("ArrowLeft");
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it("keeps note and paper when a decision is not saved", async () => {
    onDecide.mockRejectedValueOnce(new Error("The database is full"));
    await type("Good one");
    await press("i");
    expect(toast.error).toHaveBeenCalledWith("The decision was not saved. The database is full");
    expect(page.textContent).toContain("Title p1");
    expect(note().value).toBe("Good one");
  });
});
