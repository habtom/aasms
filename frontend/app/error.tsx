"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/** In place of a page that stopped on an error of its own. */
export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main role="alert" className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="mb-2 text-2xl font-bold">This page stopped on an error</h1>
      <p className="mb-5 text-sm text-muted-foreground">
        What was saved is not affected, and screenings go on in the server. If it happens again,
        report it with the text below.
      </p>
      <p className="mb-6 rounded-md border bg-muted/40 px-4 py-3 text-left font-mono text-xs break-words">
        {error.message || "No further details"}
      </p>
      <div className="flex justify-center gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button asChild variant="outline">
          <Link href="/studies">All studies</Link>
        </Button>
      </div>
    </main>
  );
}
