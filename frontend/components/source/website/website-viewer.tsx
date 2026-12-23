"use client";

import { useState, useEffect } from "react";
import { Globe, ChevronDown, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SourceWebsiteViewerProps {
  contentUrl: string;
  originalUrl?: string | null;
}

const escaped = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const PAGE_STYLE = `
  body { font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1f2937;
         margin: 1.5rem; max-width: 72ch; overflow-wrap: anywhere; }
  h1, h2, h3, h4 { line-height: 1.3; margin: 1.2em 0 0.4em; }
  p, ul, ol, pre, table, blockquote { margin: 0.6em 0; }
  a { color: #1d4ed8; }
  pre { white-space: pre-wrap; }
  table { border-collapse: collapse; }
  td, th { border: 1px solid #d1d5db; padding: 0.25em 0.5em; text-align: left; }
  blockquote { border-left: 3px solid #d1d5db; padding-left: 1em; color: #4b5563; }
`;

/**
 * A stored page as a document for a frame in which nothing runs. A page comes from another
 * site, so it is never put into this app's own page, however clean it was when stored.
 */
export function framedPage(content: string, plainText: boolean): string {
  const body = plainText ? `<pre>${escaped(content)}</pre>` : content;
  return (
    `<!doctype html><html><head><meta charset="utf-8"><base target="_blank">` +
    `<style>${PAGE_STYLE}</style></head><body>${body}</body></html>`
  );
}

export function SourceWebsiteViewer({ contentUrl, originalUrl }: SourceWebsiteViewerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [htmlContent, setHtmlContent] = useState<string | null>(null);
  const [plainText, setPlainText] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasFetched, setHasFetched] = useState(false);

  useEffect(() => {
    if (isOpen && !hasFetched && contentUrl) {
      setLoading(true);
      fetch(contentUrl)
        .then((res) => {
          if (!res.ok) throw new Error("Failed to load content");
          setPlainText((res.headers.get("content-type") ?? "").includes("text/plain"));
          return res.text();
        })
        .then((text) => {
          setHtmlContent(text);
          setHasFetched(true);
        })
        .catch((err) => setError(err.message))
        .finally(() => setLoading(false));
    }
  }, [isOpen, hasFetched, contentUrl]);

  return (
    <Card className="overflow-hidden border shadow-sm">
      {/* Header / Trigger Area */}
      <div
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          "flex items-center justify-between px-4 py-3 cursor-pointer transition-colors hover:bg-muted/50",
          isOpen && "bg-muted/30 border-b",
        )}
      >
        <div className="flex items-center gap-2 text-sm font-medium">
          {isOpen ? (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          )}
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-primary/70" />
            <span>Archived Content</span>
          </div>
        </div>

        <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
          {originalUrl && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs gap-1.5 text-muted-foreground hover:text-foreground"
              asChild
            >
              <a href={originalUrl} target="_blank" rel="noopener noreferrer">
                View Original
                <ExternalLink className="h-3 w-3" />
              </a>
            </Button>
          )}
        </div>
      </div>

      {/* Content Area */}
      {isOpen && (
        <CardContent className="p-0 bg-card">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin mb-2" />
              <p className="text-sm">Loading content...</p>
            </div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-destructive">
              <p>Unable to load archived content.</p>
              <p className="text-xs opacity-70 mt-1">{error}</p>
            </div>
          ) : (
            // sandbox: no script of the page runs, and it has no access to this app. Its
            // links open in a new tab
            <iframe
              title="The page as it was stored"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={framedPage(htmlContent || "", plainText)}
              className="block h-[800px] w-full border-0 bg-white"
            />
          )}
        </CardContent>
      )}
    </Card>
  );
}
