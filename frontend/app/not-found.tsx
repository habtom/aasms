import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="mb-2 text-2xl font-bold">There is no page at this address</h1>
      <p className="mb-5 text-sm text-muted-foreground">
        It may have moved, or the address is not right.
      </p>
      <Button asChild>
        <Link href="/studies">All studies</Link>
      </Button>
    </main>
  );
}
