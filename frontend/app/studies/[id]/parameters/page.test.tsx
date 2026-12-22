import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/query-client";
import ParametersPage from "./page";

const { push, elsewhere } = vi.hoisted(() => ({
  push: vi.fn(),
  elsewhere: "/studies/study-1/sources",
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "study-1" }),
  useSearchParams: () => new URLSearchParams("tab=criteria"),
  useRouter: () => ({ push }),
}));
vi.mock("@/components/layout/study-layout", () => ({
  StudyLayout: ({ children }: { children: React.ReactNode }) => (
    <main>
      <a href={elsewhere}>Sources</a>
      {children}
    </main>
  ),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the server answers, by path; a promise is an answer still on its way */
type Answer = { status?: number; body: unknown };
let server: Record<string, Answer | Promise<Answer>>;
const criteria = (...texts: string[]) =>
  texts.map((criterion, order) => ({ id: `c${order}`, criterion, order }));
const later = () => {
  let send!: (answer: Answer) => void;
  const promise = new Promise<Answer>((resolve) => (send = resolve));
  return { promise, send };
};

let root: Root;
let page: HTMLElement;
let client: QueryClient;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const fields = () =>
  [...page.querySelectorAll<HTMLTextAreaElement>("textarea")]
    .filter((f) => /clusion criterion/.test(f.placeholder))
    .map((f) => f.value);
const button = (name: string | RegExp) =>
  [...document.querySelectorAll("button")].find((b) =>
    typeof name === "string" ? b.textContent === name : name.test(b.textContent ?? ""),
  )!;
const click = (element: HTMLElement) => act(async () => element.click());
const type = (placeholder: string, text: string) =>
  act(async () => {
    const field = page.querySelector<HTMLTextAreaElement>(`[placeholder="${placeholder}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("ParametersPage", () => {
  const api = "/api/studies/study-1";

  beforeEach(() => {
    vi.clearAllMocks();
    server = {
      [api]: { body: { data: { title: "Agents", status: "ACTIVE", researchQuestions: [] } } },
      [`${api}/parameters`]: {
        body: { data: { inclusionCriteria: criteria("It plans"), exclusionCriteria: [] } },
      },
      [`${api}/screening-runs`]: { body: { criteriaChanged: false } },
      [`${api}/search-protocol`]: { body: { data: [] } },
      [`${api}/parameters/search-strategy`]: { body: { data: { formalSources: [] } } },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const { status = 200, body } = await server[init ? `${init.method} ${url}` : url];
        return Response.json(body, { status });
      }),
    );
    page = document.body.appendChild(document.createElement("div"));
    root = createRoot(page);
    client = createQueryClient();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  });
  const open = async () => {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ParametersPage />
        </QueryClientProvider>,
      ),
    );
    await settle();
  };

  it("takes no input before everything stored is there", async () => {
    // From an earlier visit: the criteria as they were then
    const updatedAt = Date.now() - 60_000;
    client.setQueryData(["parameters", "study-1"], { inclusionCriteria: [] }, { updatedAt });
    const criteriaNow = later();
    server[`${api}/parameters`] = criteriaNow.promise;
    await open();
    expect(button(/Add Inclusion Criterion/)).toBeUndefined();

    criteriaNow.send({
      body: { data: { inclusionCriteria: criteria("It plans"), exclusionCriteria: [] } },
    });
    await settle();
    expect(fields()).toEqual(["It plans"]);
    expect(page.textContent).toContain("I1");
  });

  it("opens no empty form over criteria that could not be loaded", async () => {
    server[`${api}/parameters`] = { status: 404, body: { error: "No such study" } };
    await open();
    expect(page.textContent).toContain("This study does not exist");
    expect(button(/Save Selection Criteria/)).toBeUndefined();
  });

  it("keeps what is typed when the data arrive again", async () => {
    await open();
    await click(button(/Add Exclusion Criterion/));
    await type("Enter exclusion criterion 1", "An editorial");
    await act(() => client.invalidateQueries());
    await settle();
    expect(fields()).toEqual(["It plans", "An editorial"]);

    // And asks before the page is left without saving it
    await click(page.querySelector("a")!);
    expect(document.body.textContent).toContain("You have unsaved changes");
    await click(button("Leave without saving"));
    expect(push).toHaveBeenCalledWith(elsewhere);
  });

  it("does not call saved what was typed during the save", async () => {
    await open();
    const answer = later();
    server[`POST ${api}/parameters`] = answer.promise;
    await type("Enter inclusion criterion 1", "It plans ahead");
    await click(button(/Save Selection Criteria/));
    await type("Enter inclusion criterion 1", "It plans far ahead");
    answer.send({
      body: { data: { inclusionCriteria: criteria("It plans ahead"), exclusionCriteria: [] } },
    });
    await settle();
    expect(fields()).toEqual(["It plans far ahead"]);
    expect(button(/Save Selection Criteria/).disabled).toBe(false);
  });

  it("warns of two criteria with the same name", async () => {
    await open();
    await click(button(/Add Exclusion Criterion/));
    await type("Enter exclusion criterion 1", "I1: An editorial");
    expect(page.textContent).toContain("Two criteria are called I1.");
    await type("Enter exclusion criterion 1", "An editorial");
    expect(page.textContent).not.toContain("Two criteria are called");
  });

  it("drops empty lines when saving, and says why a save failed", async () => {
    await open();
    await click(button(/Add Inclusion Criterion/));
    await click(button(/Add Inclusion Criterion/));
    await type("Enter inclusion criterion 3", "It is evaluated");
    server[`POST ${api}/parameters`] = { status: 500, body: { error: "The database is full" } };
    await click(button(/Save Selection Criteria/));
    await settle();
    expect(page.textContent).toContain("Not saved. The database is full");

    server[`POST ${api}/parameters`] = {
      body: {
        data: { inclusionCriteria: criteria("It plans", "It is evaluated"), exclusionCriteria: [] },
      },
    };
    await click(button(/Save Selection Criteria/));
    await settle();
    const sent = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
    expect(JSON.parse(sent.at(-1)![1]!.body as string).inclusionCriteria).toEqual([
      { criterion: "It plans", order: 0 },
      { criterion: "It is evaluated", order: 1 },
    ]);
    expect(fields()).toEqual(["It plans", "It is evaluated"]);
    expect(button(/Save Selection Criteria/).disabled).toBe(true);
  });
});
