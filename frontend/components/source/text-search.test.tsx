import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { usePassages, useTextSearch } from "@/hooks/use-text-search";
import { createQueryClient } from "@/lib/query-client";
import { MARK_END as z, MARK_START as a, type SearchAnswer } from "@/lib/services/texts/found";
import type { TextsOverview } from "@/lib/services/texts/overview";
import { FoundIn } from "./found-in";
import { TextSearchStatus } from "./text-search-status";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a paper that the search in the texts found", () => {
  const paper = { id: "s1", text: "pdf", pages: 5, inRecord: true } as const;

  it("shows the pieces of its pages with the words marked, and where else they stand", () => {
    const html = renderToStaticMarkup(
      <FoundIn
        paper={paper}
        passages={[
          { from: "pdf", page: 2, text: `tested on the ${a}quokka${z} benchmark` },
          { from: "abstract", page: null, text: `the ${a}quokka${z} suite & <more>` },
        ]}
      />,
    );
    expect(html.match(/<mark[^>]*>quokka<\/mark>/g)).toHaveLength(2);
    const text = html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
    expect(text).toContain("|p. 2|\u2026 tested on the |quokka| benchmark \u2026|");
    expect(text).toContain("|abstract|");
    expect(text).toContain("|On 5 pages of its PDF, and in its record|");
    // What stands in a paper is text, never markup
    expect(html).toContain("&amp; &lt;more&gt;");
  });

  it("says where the words stand before the passages are there, and nothing for a paper without them", () => {
    expect(renderToStaticMarkup(<FoundIn paper={paper} />)).toContain("On 5 pages of its PDF");
    const lacks = { id: "s2", text: "pdf", pages: 0, inRecord: false } as const;
    expect(renderToStaticMarkup(<FoundIn paper={lacks} />)).toBe("");
  });
});

describe("the search in the texts on the Sources page", () => {
  let root: Root | null = null;
  let page: HTMLElement;
  let asked: { url: string; method: string; body: unknown }[] = [];
  let overview: TextsOverview;
  /** What the overview says from the moment a reading is started */
  let onceStarted: TextsOverview | null = null;
  let answers: Record<string, SearchAnswer | { error: string }>;
  const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  /** Waits until what is expected holds: the page asks the server, and answers take their time. */
  const eventually = async (expectation: () => void, within = 4000) => {
    const end = Date.now() + within;
    for (;;) {
      try {
        expectation();
        return;
      } catch (error) {
        if (Date.now() > end) throw error;
        await wait(25);
      }
    }
  };
  const text = () => (page.textContent ?? "").replace(/\s+/g, " ");
  const button = (name: string) =>
    [...page.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
  const requests = (part: string, method = "GET") =>
    asked.filter((request) => request.url.includes(part) && request.method === method);

  const everything: TextsOverview = {
    withFile: 2,
    read: 2,
    toRead: 0,
    withoutText: [],
    incomplete: [],
    withoutFile: 1,
    running: false,
  };

  /** The box and what stands under it, as the page puts them together. */
  function Harness({ start = "" }: { start?: string }) {
    const [typed, setTyped] = useState(start);
    const [on, setOn] = useState(true);
    const search = useTextSearch("s1", on, typed);
    const passages = usePassages("s1", search.q, ["p1"], Boolean(search.found));
    return (
      <div>
        <input aria-label="box" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button onClick={() => setOn(!on)}>switch</button>
        {on && (
          <TextSearchStatus
            studyId="s1"
            search={search}
            shown={search.found?.size ?? 0}
            among={3}
            inOrder
          />
        )}
        <output>{passages ? Object.keys(passages).join(",") : "no passages"}</output>
      </div>
    );
  }

  const show = async (ui: React.ReactNode) => {
    asked = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        asked.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith("/texts")) return Response.json(overview);
        if (url.endsWith("/texts/read")) {
          if (onceStarted) overview = onceStarted;
          return Response.json({ papers: 2 }, { status: 202 });
        }
        if (url.endsWith("/texts/passages")) return Response.json({ passages: { p1: [] } });
        if (url.includes("/runs/live")) return Response.json({ runs: [], stopped: [] });
        const q = new URL(url, "http://x").searchParams.get("q") ?? "";
        const answer = answers[q] ?? { papers: [], ignored: [], marks: true };
        return Response.json(answer, { status: "error" in answer ? 400 : 200 });
      }),
    );
    page = document.body.appendChild(document.createElement("div"));
    root = createRoot(page);
    await act(async () =>
      root!.render(<QueryClientProvider client={createQueryClient()}>{ui}</QueryClientProvider>),
    );
    await wait(30);
  };

  const type = async (value: string) => {
    const box = page.querySelector("input")!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      set.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    page?.remove();
    onceStarted = null;
    vi.unstubAllGlobals();
  });

  it("says how much of the texts it reads, and asks nothing while nothing is typed", async () => {
    overview = everything;
    answers = {};
    await show(<Harness />);
    expect(text()).toContain("The search reads the text of 2 papers");
    expect(text()).toContain("1 paper has no PDF or page stored, and only its record is searched.");
    expect(requests("/texts/search")).toEqual([]);
    expect(requests("/texts/read", "POST")).toEqual([]);
    expect(text()).not.toContain("Found in");
  });

  it("searches once the typing stands still, and says what it found and what it left out", async () => {
    overview = everything;
    answers = {
      "planner or scheduler": {
        papers: [
          { id: "p1", text: "pdf", pages: 3, inRecord: false },
          { id: "p2", text: null, pages: 0, inRecord: true },
        ],
        ignored: ["or"],
        marks: true,
      },
    };
    await show(<Harness />);
    for (const typed of ["pl", "planner", "planner or", "planner or scheduler"]) await type(typed);
    expect(requests("/texts/search")).toEqual([]);
    await eventually(() =>
      expect(text()).toContain("Found in 2 of 3 papers, those with the words on most pages first."),
    );
    // One request for what was typed in the end, none for the letters on the way
    expect(requests("/texts/search").map((r) => r.url)).toEqual([
      "/api/studies/s1/texts/search?q=planner%20or%20scheduler",
    ]);
    expect(text()).toContain("Not searched for, being too common or no word: or.");
    expect(text()).toContain("Write OR in capitals to join alternatives.");
    const download = page.querySelector("a[href*='download=1']")!;
    expect(download.getAttribute("href")).toBe(
      "/api/studies/s1/texts/search?download=1&q=planner%20or%20scheduler",
    );
    // The passages are asked for the papers that are shown and were found
    await eventually(() => expect(page.querySelector("output")!.textContent).toBe("p1"));
    expect(requests("/texts/passages", "POST").at(-1)!.body).toEqual({
      q: "planner or scheduler",
      ids: ["p1"],
    });
  });

  it("says when nothing of the query is searched for, and what the server refuses", async () => {
    overview = everything;
    answers = {
      "the of": { papers: null, ignored: ["the", "of"], marks: false },
      long: { error: "The search is longer than 500 characters." },
    };
    await show(<Harness start="the of" />);
    await eventually(() =>
      expect(text()).toContain("Nothing of this is searched for, so every paper is shown."),
    );
    expect(text()).toContain("too common or no word: the, of.");
    expect(page.querySelector("a[href*='download=1']")).toBeNull();
    await type("long");
    await eventually(() =>
      expect(page.querySelector("[role=alert]")?.textContent).toBe(
        "The search is longer than 500 characters.",
      ),
    );
    expect(text()).not.toContain("Found in");
  });

  it("reads the texts that were not read yet, by itself and once", async () => {
    overview = { ...everything, read: 0, toRead: 2 };
    answers = { quokka: { papers: [], ignored: [], marks: true } };
    // The server starts the reading before it answers, so the page finds it on its way
    onceStarted = { ...everything, read: 1, toRead: 1, running: true };
    await show(<Harness start="quokka" />);
    await eventually(() =>
      expect(text()).toContain("1 text is still being read: the search does not see it yet."),
    );
    expect(requests("/texts/read", "POST").map((r) => r.body)).toEqual([{ again: false }]);
    await eventually(() => expect(text()).toContain("Found in 0 of 3 papers"));
    const searches = requests("/texts/search").length;

    // The page asks how far the reading is, and searches again once more texts are read
    overview = everything;
    await eventually(() => expect(text()).toContain("The search reads the text of 2 papers"));
    expect(text()).not.toContain("still being read");
    await eventually(() => expect(requests("/texts/search").length).toBeGreaterThan(searches));
    expect(requests("/texts/read", "POST")).toHaveLength(1);
  });

  it("offers to read texts that came later, and names the files without text", async () => {
    overview = {
      ...everything,
      read: 1,
      withoutText: [{ id: "p9", title: "A Scanned Report", why: "The PDF is a scan." }],
      incomplete: [{ id: "p8", title: "A Book", why: "Only 5000 of its 9000 pages were read." }],
    };
    answers = {};
    await show(<Harness />);
    expect(text()).toContain("1 stored file holds no text that could be searched");
    expect(text()).toContain("A Scanned Report: The PDF is a scan.");
    expect(page.querySelector("a[href='/studies/s1/sources/p9']")).not.toBeNull();
    expect(text()).toContain("1 file is longer than the search keeps");
    expect(text()).toContain("A Book: Only 5000 of its 9000 pages were read.");
    // Nothing was waiting to be read, so nothing was started; a person asks for this file
    expect(requests("/texts/read", "POST")).toEqual([]);
    await act(async () => button("Read this file again")!.click());
    await eventually(() =>
      expect(requests("/texts/read", "POST").map((r) => r.body)).toEqual([{ again: true }]),
    );
  });

  it("offers the reading again when it could not be started", async () => {
    overview = { ...everything, read: 0, toRead: 2 };
    answers = {};
    await show(<Harness />);
    // It was started once when the page opened, and nothing came of it
    await eventually(() => expect(requests("/texts/read", "POST")).toHaveLength(1));
    await eventually(() =>
      expect(text()).toContain("2 stored texts are not read yet, so the search does not see them."),
    );
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith("/texts/read")
        ? Response.json({ error: "The python service does not answer." }, { status: 502 })
        : Response.json(String(url).endsWith("/texts") ? overview : { runs: [], stopped: [] }),
    );
    // Now the person starts it, and is told why it does not start
    await act(async () => button("Read them now")!.click());
    await eventually(() =>
      expect(page.querySelector("[role=alert]")?.textContent).toBe(
        "The python service does not answer.",
      ),
    );
    expect(text()).toContain("2 stored texts are not read yet, so the search does not see them.");
  });
});
