import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/query-client";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";
import { FixedSetupCard, RunSetupMark, useFixSetup, useFixing } from "./fixed-setup";
import { ConfirmScreeningDialog } from "./screening-estimate";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the fixed set-up on the Screening page", () => {
  let root: Root | null = null;
  let page: HTMLElement;
  const asked: { url: string; method: string; body: unknown }[] = [];
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const text = () => (page.textContent ?? "").replace(/\s+/g, " ");
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

  const show = async (ui: React.ReactNode, answers: (url: string, method: string) => unknown) => {
    asked.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        asked.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return Response.json(answers(url, method));
      }),
    );
    page = document.body.appendChild(document.createElement("div"));
    root = createRoot(page);
    await act(async () =>
      root!.render(<QueryClientProvider client={createQueryClient()}>{ui}</QueryClientProvider>),
    );
    await settle();
  };

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    page?.remove();
    vi.unstubAllGlobals();
  });

  const fixed = {
    id: "fix-1",
    runId: "main",
    fixedAt: "2027-01-05T12:00:00.000Z",
    fixedByName: "Marc",
    note: "main run of the calibration",
  };
  const cheaper = [{ what: "Model of OpenAI", fixed: "gpt-6.1-terra", here: "gpt-6-luna" }];

  it("says how to fix one while none is fixed", async () => {
    await show(<FixedSetupCard studyId="s1" fixed={null} hasRuns />, () => ({ elsewhere: [] }));
    expect(text()).toContain("No set-up is fixed.");
    expect(text()).not.toContain("another study");
  });

  it("says nothing in a study without a run when no other study has fixed a set-up", async () => {
    await show(<FixedSetupCard studyId="s1" fixed={null} hasRuns={false} />, () => ({
      elsewhere: [],
    }));
    expect(text()).toBe("");
  });

  it("offers the set-up that another study has fixed, also before the first run", async () => {
    const calibration = {
      fixId: "fix-9",
      study: "Calibration",
      fixedAt: "2027-01-05T12:00:00.000Z",
      models: ["gpt-6.1-terra", "claude-haiku-5-5"],
      promptFingerprint: "d1e8fc5f1057",
    };
    await show(<FixedSetupCard studyId="s2" fixed={null} hasRuns={false} />, (_url, method) =>
      method === "POST" ? { fixed } : { fixed: null, now: null, elsewhere: [calibration] },
    );
    expect(text()).toContain(
      "Calibration, fixed 5 Jan 2027 (gpt-6.1-terra, claude-haiku-5-5, prompts d1e8fc5f1057)",
    );
    await act(async () => button("Take it for this study")!.click());
    await settle();
    expect(asked.find((a) => a.method === "POST")).toMatchObject({
      url: "/api/studies/s2/fixed-setup",
      body: { fixId: "fix-9" },
    });
  });

  it("names the study a set-up was taken over from", async () => {
    await show(<FixedSetupCard studyId="s2" fixed={{ ...fixed, runId: null }} hasRuns />, () => ({
      fixed: { ...fixed, runId: null, runStartedAt: null, takenFrom: "Calibration" },
      now: { fixId: "fix-1", fixedAt: fixed.fixedAt, differences: [] },
    }));
    expect(text()).toContain(
      "The set-up of the study \u201cCalibration\u201d is fixed for this study (since 5 Jan 2027",
    );
  });

  it("says that a screening started now would screen the same way", async () => {
    await show(<FixedSetupCard studyId="s1" fixed={fixed} hasRuns />, () => ({
      fixed: { ...fixed, runStartedAt: "2027-01-05T10:00:00.000Z" },
      now: { fixId: "fix-1", fixedAt: fixed.fixedAt, differences: [] },
    }));
    expect(text()).toContain("since 5 Jan 2027, by Marc): main run of the calibration.");
    expect(text()).toContain("A screening started now would screen the same way.");
  });

  it("names what a screening started now would do otherwise, and lifts the fix when asked", async () => {
    await show(<FixedSetupCard studyId="s1" fixed={fixed} hasRuns />, (_url, method) =>
      method === "DELETE"
        ? { fixed: null }
        : { fixed, now: { fixId: "fix-1", fixedAt: fixed.fixedAt, differences: cheaper } },
    );
    expect(text()).toContain("A screening started now would differ:");
    expect(text()).toContain("Model of OpenAI: now gpt-6-luna, fixed gpt-6.1-terra");
    // Not at one click: it asks first
    await act(async () => button("Lift")!.click());
    expect(document.body.textContent).toContain("Lift the fixed set-up?");
    expect(asked.some((a) => a.method === "DELETE")).toBe(false);
    await act(async () => button("Lift it")!.click());
    await settle();
    expect(asked.some((a) => a.method === "DELETE" && a.url.endsWith("/s1/fixed-setup"))).toBe(
      true,
    );
  });

  it("fixes the first set-up at once, and asks before another one takes its place", async () => {
    function Page({ inForce }: { inForce: typeof fixed | null }) {
      const { ask, dialog } = useFixSetup("s1", inForce);
      return (
        <>
          <button onClick={() => ask("r2")}>fix r2</button>
          {dialog}
        </>
      );
    }
    const posted = () => asked.filter((a) => a.method === "POST");
    await show(<Page inForce={null} />, () => ({ fixed }));
    await act(async () => button("fix r2")!.click());
    await settle();
    expect(posted()).toMatchObject([{ body: { runId: "r2" } }]);
    await act(async () => root?.unmount());

    await show(<Page inForce={fixed} />, () => ({ fixed }));
    await act(async () => button("fix r2")!.click());
    await settle();
    expect(document.body.textContent).toContain("Fix the set-up of this run instead?");
    expect(document.body.textContent).toContain("since 5 Jan 2027");
    expect(posted()).toEqual([]);
    await act(async () => button("Fix this one")!.click());
    await settle();
    expect(posted()).toMatchObject([{ body: { runId: "r2" } }]);
  });

  it("marks a run as fixed, the same or different, and fixes the set-up of a run", async () => {
    const run = (setup: unknown, more: Record<string, unknown> = {}) => ({
      id: "r1",
      stage: "SCREENING",
      status: "FINISHED",
      config: { mode: "per_criterion" },
      setup: setup as never,
      ...more,
    });
    const mark = (state: string, more: Record<string, unknown> = {}) => ({
      fixId: "fix-1",
      fixedAt: fixed.fixedAt,
      state,
      differences: [],
      versions: [],
      ...more,
    });

    const onFix = vi.fn();
    await show(<RunSetupMark run={run(mark("fixed"))} onFix={onFix} />, () => ({}));
    expect(text()).toBe("Fixed set-up");
    await act(async () => root?.unmount());

    await show(<RunSetupMark run={run(mark("same"))} onFix={onFix} />, () => ({}));
    expect(text()).toContain("Same set-up as fixed");
    await act(async () => root?.unmount());

    const moved = {
      what: "Version of gpt-6.1-terra that answered",
      fixed: "gpt-6.1-terra-2026-11-20",
      here: "gpt-6.1-terra-2027-02-01",
    };
    await show(
      <RunSetupMark
        run={run(mark("differs", { differences: cheaper, versions: [moved] }))}
        onFix={onFix}
      />,
      () => ({}),
    );
    expect(text()).toContain("Differs from the fixed set-up (1)");
    expect(text()).toContain("here gpt-6-luna, fixed gpt-6.1-terra");
    expect(text()).toContain(
      "gpt-6.1-terra-2027-02-01; the fixed run had gpt-6.1-terra-2026-11-20",
    );
    await act(async () => button("Fix this set-up")!.click());
    expect(onFix).toHaveBeenCalledWith("r1");
    await act(async () => root?.unmount());

    // Nothing to fix: a full-text run, a run that still goes on, a run without a record
    await show(<RunSetupMark run={run(null, { stage: "FULL_TEXT" })} onFix={onFix} />, () => ({}));
    expect(text()).toBe("");
    await act(async () => root?.unmount());
    await show(<RunSetupMark run={run(null, { status: "RUNNING" })} onFix={onFix} />, () => ({}));
    expect(button("Fix this set-up")).toBeUndefined();
    await act(async () => root?.unmount());
    await show(<RunSetupMark run={run(null, { config: null })} onFix={onFix} />, () => ({}));
    expect(button("Fix this set-up")).toBeUndefined();
    await act(async () => root?.unmount());
    // And where the page cannot fix, the mark alone
    await show(<RunSetupMark run={run(mark("same"))} />, () => ({}));
    expect(button("Fix this set-up")).toBeUndefined();
    expect(text()).toContain("Same set-up as fixed");
  });

  it("asks the server to fix the set-up of a run", async () => {
    function Fixer() {
      const { fix } = useFixing("s1");
      return <button onClick={() => fix.mutate("r1")}>go</button>;
    }
    await show(<Fixer />, () => ({ fixed }));
    await act(async () => button("go")!.click());
    await settle();
    expect(asked.find((a) => a.method === "POST")).toMatchObject({
      url: "/api/studies/s1/fixed-setup",
      body: { runId: "r1" },
    });
  });

  it("starts a screening that differs only after a yes", async () => {
    const estimate = {
      papers: 3,
      calls: 9,
      mode: "per_criterion",
      voting: true,
      models: [],
      cost_usd: null,
      unpriced_models: [],
      minutes: { low: 1, mid: 1, high: 1 },
      time_basis: "typical",
      prices_as_of: "2026-12-22",
      test_mode: false,
      setup: { fixId: "fix-1", fixedAt: fixed.fixedAt, differences: cheaper },
    } as unknown as ScreeningEstimate;
    const onConfirm = vi.fn();
    await show(
      <ConfirmScreeningDialog
        open
        onOpenChange={() => {}}
        studyId="s1"
        stage="SCREENING"
        sourceIds={["a"]}
        title="Screen 3 papers"
        description="Their titles and abstracts."
        onConfirm={onConfirm}
      />,
      () => estimate,
    );
    const start = button("Start")!;
    expect(document.body.textContent).toContain("This screening would differ from the set-up");
    expect(start.disabled).toBe(true);
    await act(async () => (document.querySelector('[role="checkbox"]') as HTMLElement).click());
    expect(start.disabled).toBe(false);
    await act(async () => start.click());
    expect(onConfirm).toHaveBeenCalledWith(estimate);
  });
});
