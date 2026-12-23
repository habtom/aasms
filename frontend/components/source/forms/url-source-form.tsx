"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import type { PageForForm } from "@/lib/services/pages/read";
import { Download, Loader2 } from "lucide-react";
import { UseFormReturn } from "react-hook-form";

interface UrlSourceFormProps {
  form: UseFormReturn<any>;
  /** Reads the page at the address and fills in what it says of itself */
  onFetch: () => void;
  fetching: boolean;
  /** What the page gave, once it was read */
  page: PageForForm | null;
  error: string | null;
  /** Whether the text of the page is stored when the source is added */
  storeText: boolean;
  onStoreText: (store: boolean) => void;
}

const FACTS: [string, string][] = [
  ["title", "its title"],
  ["authors", "its authors"],
  ["published", "its date"],
  ["site", "the site"],
  ["description", "a description"],
  ["doi", "its DOI"],
  ["keywords", "keywords"],
];

/** "its title, its authors and its date" */
function inWords(parts: string[]): string {
  if (parts.length < 2) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** What reading the page gave, in a few lines. */
export function PageRead({ page }: { page: PageForForm }) {
  if (!page.read) {
    return (
      <div
        role="status"
        data-testid="page-read"
        className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
      >
        <p className="font-medium">The page was not read.</p>
        <p>{page.reason}</p>
        <p className="mt-1 text-xs">
          You can still add the source with what you type below, without the text of its page.
        </p>
      </div>
    );
  }
  const facts = FACTS.filter(([key]) => page.found[key]).map(([, words]) => words);
  const places = [...new Set(Object.values(page.found))];
  const words = page.words.toLocaleString("en-US");
  return (
    <div
      role="status"
      data-testid="page-read"
      className="rounded-md border bg-muted/40 px-3 py-2 text-sm space-y-1"
    >
      {facts.length > 0 && (
        <p>
          Read from the page: {inWords(facts)}.{" "}
          <span className="text-muted-foreground">They stand in {inWords(places)}.</span> Check them
          below.
        </p>
      )}
      {page.kind === "pdf" && page.pdf ? (
        <p>
          The address gives a PDF of {page.pdf.pages} {page.pdf.pages === 1 ? "page" : "pages"} (
          <span className="break-all">{page.pdf.address}</span>). It is stored as the PDF of the
          source when you add it.
        </p>
      ) : page.recordOnly ? (
        <p>The text of the page is not stored: the page describes a paper and is not the paper.</p>
      ) : page.thin ? (
        <p>The text of the page is not stored: there is too little of it ({words} words).</p>
      ) : (
        <p>
          The text of the page has {words} words
          {page.wholePage ? ", which is all the page shows: no main part could be told apart" : ""}.
          It is stored when you add the source.
        </p>
      )}
      {page.notes.map((note) => (
        <p key={note} className="text-amber-800">
          {note}
        </p>
      ))}
    </div>
  );
}

export function UrlSourceForm({
  form,
  onFetch,
  fetching,
  page,
  error,
  storeText,
  onStoreText,
}: UrlSourceFormProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Source URL</CardTitle>
        <CardDescription className="text-sm">
          The address of a web page, a blog post, a report or a PDF. The tool reads this one page
          and follows no link in it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <FormField
          control={form.control}
          name="url"
          render={({ field }) => (
            <FormItem>
              <FormLabel>URL *</FormLabel>
              <FormControl>
                <Input placeholder="https://example.com/article" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={onFetch}
          disabled={fetching}
        >
          {fetching ? (
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
          ) : (
            <Download className="h-4 w-4 mr-2" />
          )}
          {fetching ? "Reading the page…" : "Fetch Metadata"}
        </Button>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {page && !fetching && <PageRead page={page} />}

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={storeText}
            onChange={(event) => onStoreText(event.target.checked)}
          />
          <span>
            Store the text of the page with the source
            <span className="block text-xs text-muted-foreground">
              The full-text screening and the classification read it. A page that asks for a
              sign-in, or that its site closes to programs, is added with the Chrome extension
              instead.
            </span>
          </span>
        </label>
      </CardContent>
    </Card>
  );
}
