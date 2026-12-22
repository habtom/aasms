"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { Toaster } from "sonner";
import { useState } from "react";

import { ImportProvider } from "@/context/import-context";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Going to another page shows what is known at once and asks again behind it,
            // so a decision made a moment ago is counted everywhere
            staleTime: 2 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ImportProvider>
        {children}
        <ReactQueryDevtools initialIsOpen={false} />
        <Toaster />
      </ImportProvider>
    </QueryClientProvider>
  );
}
