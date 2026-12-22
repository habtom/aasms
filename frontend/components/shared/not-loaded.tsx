"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isMissing, saidBy } from "@/lib/client";

interface NotLoadedProps {
  /** What the page is about: "study", "paper" */
  what: string;
  error: unknown;
  onRetry: () => void;
  back?: { href: string; label: string };
}

/**
 * In place of a page whose data are not there: a wheel while they are on their way, or what
 * happened and what can be done. Its query needs `meta: { shown: true }`, or a notice says the
 * same a second time. Data that are there stay on the page, also when a newer copy fails.
 */
export function NotLoaded({
  what,
  error,
  onRetry,
  back = { href: "/studies", label: "All studies" },
}: NotLoadedProps) {
  if (!error) {
    return <Loader2 aria-label="Loading" className="h-5 w-5 animate-spin text-muted-foreground" />;
  }
  const missing = isMissing(error);
  return (
    <div role="alert" className="container mx-auto px-4 py-12 text-center">
      <h2 className="mb-2 text-2xl font-bold">
        {missing ? `This ${what} does not exist` : `The ${what} could not be loaded`}
      </h2>
      <p className="mx-auto mb-5 max-w-md text-sm text-muted-foreground">
        {missing ? "It may have been deleted, or the address is not right." : saidBy(error)}
      </p>
      <div className="flex justify-center gap-2">
        {!missing && <Button onClick={onRetry}>Try again</Button>}
        <Button asChild variant="outline">
          <Link href={back.href}>{back.label}</Link>
        </Button>
      </div>
    </div>
  );
}
