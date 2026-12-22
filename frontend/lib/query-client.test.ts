import { beforeEach, describe, expect, it, vi } from "vitest";
import { MutationObserver, QueryObserver } from "@tanstack/react-query";
import { RequestError, getJson, isMissing, saidBy } from "@/lib/client";
import { createQueryClient } from "./query-client";

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

const refused = new RequestError("No such study", 404, {});

describe("createQueryClient", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says what could not be loaded until it is there", async () => {
    const client = createQueryClient();
    const queryFn = vi.fn().mockRejectedValueOnce(refused).mockResolvedValue(["a paper"]);
    const observer = new QueryObserver(client, { queryKey: ["papers"], queryFn });
    const stop = observer.subscribe(() => {});
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    // A refusal is not asked a second time
    expect(queryFn).toHaveBeenCalledTimes(1);
    const [title, notice] = toast.error.mock.calls[0];
    expect(title).toBe("Something on this page could not be loaded");
    expect(notice).toMatchObject({ description: "No such study", duration: Infinity });

    notice.action.onClick();
    await vi.waitFor(() => expect(toast.dismiss).toHaveBeenCalledWith("not-loaded"));
    expect(observer.getCurrentResult().data).toEqual(["a paper"]);
    stop();
  });

  it("calls a page out of date when only the newer data are missing", async () => {
    const client = createQueryClient();
    client.setQueryData(["papers"], ["an older paper"]);
    await client
      .fetchQuery({ queryKey: ["papers"], queryFn: () => Promise.reject(refused), staleTime: 0 })
      .catch(() => {});
    expect(toast.error).toHaveBeenCalledWith("This page may be out of date", expect.anything());
  });

  it("leaves it to a page that says so itself", async () => {
    const client = createQueryClient();
    const meta = { shown: true };
    const options = { queryKey: ["study"], queryFn: () => Promise.reject(refused), meta };
    await client.fetchQuery(options).catch(() => {});
    const quiet = new MutationObserver(client, { mutationFn: () => Promise.reject(refused), meta });
    await quiet.mutate().catch(() => {});
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says when an action failed", async () => {
    const client = createQueryClient();
    const remove = new MutationObserver(client, { mutationFn: () => Promise.reject(refused) });
    await remove.mutate().catch(() => {});
    expect(toast.error).toHaveBeenCalledWith("No such study");
  });
});

describe("requests", () => {
  it("tell a missing answer from a refusal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const silence = await getJson("/api/studies").catch((e) => e);
    expect(saidBy(silence)).toMatch(/^The app does not answer/);
    expect(isMissing(silence)).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "No such study" }, { status: 404 })),
    );
    const missing = await getJson("/api/studies/x").catch((e) => e);
    expect(saidBy(missing)).toBe("No such study");
    expect(isMissing(missing)).toBe(true);
    vi.unstubAllGlobals();
  });
});
