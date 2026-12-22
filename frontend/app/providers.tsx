"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { Toaster } from "sonner";
import { useState } from "react";

import { ImportProvider } from "@/context/import-context";
import { createQueryClient } from "@/lib/query-client";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <ImportProvider>
        {children}
        <ReactQueryDevtools initialIsOpen={false} />
        {/* Away from the corner in which an import shows its progress and asks its question */}
        <Toaster position="top-center" />
      </ImportProvider>
    </QueryClientProvider>
  );
}
