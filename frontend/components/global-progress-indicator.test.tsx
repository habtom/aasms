import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ pathname: "", push: vi.fn(), state: {} as object }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.pathname,
  useRouter: () => ({ push: at.push }),
  useParams: () => ({}),
}));
vi.mock("@/context/import-context", () => ({ useImport: () => at.state }));

import { GlobalProgressIndicator } from "./global-progress-indicator";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the progress card", () => {
  const reset = vi.fn();
  const problem = "OpenAI answers no more: the account has no credit left.";
  let root: Root;
  let page: HTMLElement;

  const progress = {
    ...{ total: 9, processed: 4, included: 1, excluded: 2, needsReview: 0, errors: 1 },
    ...{ pdfsTotal: 0, pdfsProcessed: 0, pdfsRetrieved: 0 },
    ...{ costUsd: 0.5, expectedCostUsd: 1, postponed: 0 },
  };

  /** The card on a page, in a state of the import. */
  const show = (pathname: string, status: string, state: object = {}) => {
    at.pathname = pathname;
    at.state = {
      status,
      isImporting: status === "importing",
      mode: "resume",
      progress,
      problem: status === "stopped" ? problem : null,
      offeredOn: "Sources",
      activeStudyId: "s1",
      batchId: null,
      reset,
      ...state,
    };
    act(() => root.render(<GlobalProgressIndicator />));
    return page.textContent;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    page = document.createElement("div");
    root = createRoot(page);
  });
  afterEach(() => act(() => root.unmount()));

  it("says why a screening stopped, and leads to the page that offers the rest", () => {
    const text = show("/studies/s1/analysis", "stopped");
    expect(text).toContain(problem);
    expect(text).toContain("The Sources page offers to screen the 6 that are left");
    const [button] = [...page.querySelectorAll("button")].filter((b) => /Go to/.test(b.innerHTML));
    act(() => button.click());
    expect(at.push).toHaveBeenCalledWith("/studies/s1/sources");
    expect(reset).toHaveBeenCalled();
  });

  it("leaves it to that page, whose button it would cover", () => {
    expect(show("/studies/s1/sources", "stopped")).toBe("");
    expect(show("/studies/s1/screening", "stopped", { offeredOn: "Screening" })).toBe("");
    // The rest is screened from there: its progress is shown
    expect(show("/studies/s1/screening", "importing", { offeredOn: "Screening" })).toContain(
      "4 / 9",
    );
    expect(reset).not.toHaveBeenCalled();
  });

  it("does not repeat on the next page what a page has said", () => {
    expect(show("/studies/s1/sources/add", "complete")).toBe("");
    expect(reset).not.toHaveBeenCalled();
    show("/studies/s1/sources", "complete");
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
