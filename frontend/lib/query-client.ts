import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequestError, saidBy } from "@/lib/client";

declare module "@tanstack/react-query" {
  interface Register {
    /** `shown`: the page says itself that this could not be loaded */
    queryMeta: { shown?: boolean };
    /** `shown`: the page says itself that this failed */
    mutationMeta: { shown?: boolean };
  }
}

const NOT_LOADED = "not-loaded";

/**
 * What the pages load and change. Nothing fails in silence: what could not be loaded is said in
 * one notice that stays until it is there, and so is every action whose page does not show
 * itself that it failed. An empty list then means that there is nothing, not that asking failed.
 */
export function createQueryClient(): QueryClient {
  let noticed = false;
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        const hasOlder = query.state.data !== undefined;
        if (query.meta?.shown && !hasOlder) return;
        noticed = true;
        toast.error(
          hasOlder ? "This page may be out of date" : "Something on this page could not be loaded",
          {
            id: NOT_LOADED,
            description: saidBy(error),
            duration: Infinity,
            closeButton: true,
            action: {
              label: "Try again",
              onClick: () =>
                void client.refetchQueries({
                  type: "active",
                  predicate: (q) => q.state.status === "error",
                }),
            },
          },
        );
      },
      onSuccess: () => {
        if (!noticed) return;
        const failing = client
          .getQueryCache()
          .findAll({ type: "active", predicate: (q) => q.state.status === "error" });
        if (failing.length > 0) return;
        noticed = false;
        toast.dismiss(NOT_LOADED);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.options.onError || mutation.meta?.shown) return;
        toast.error(saidBy(error));
      },
    }),
    defaultOptions: {
      queries: {
        // Going to another page shows what is known at once and asks again behind it,
        // so a decision made a moment ago is counted everywhere
        staleTime: 2 * 1000,
        refetchOnWindowFocus: false,
        // The app usually runs on the same computer: it answers without the internet too
        networkMode: "always",
        // Asking again helps when the server was busy, not when it refused
        retry: (failures, error) =>
          failures < 2 &&
          !(error instanceof RequestError && error.status >= 400 && error.status < 500),
      },
      mutations: { networkMode: "always" },
    },
  });
  return client;
}
