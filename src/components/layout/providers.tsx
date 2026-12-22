"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { useState } from "react";
import { DemoModeProvider } from "@/components/layout/demo-mode";

/**
 * Client-side providers: TanStack Query (interactive fetches such as global
 * search, discovery status polling), tooltips and toasts.
 * Server components read the database directly — they do not go through
 * React Query.
 */
export function Providers({
  children,
  demo = false,
}: {
  children: React.ReactNode;
  demo?: boolean;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={client}>
      <DemoModeProvider value={demo}>
        <TooltipProvider delay={200}>{children}</TooltipProvider>
      </DemoModeProvider>
      <Toaster position="top-right" richColors closeButton />
    </QueryClientProvider>
  );
}
