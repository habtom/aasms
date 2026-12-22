"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { sendJson } from "@/lib/client";

interface IndexTest {
  id: string;
  name: string;
  key: boolean;
  ok: boolean;
  error: string | null;
  references: number | null;
  citations: number | null;
  seconds: number;
}

/** On the setup check: whether OpenAlex and Semantic Scholar answer from here. */
export function IndexTestCard() {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ test_mode: boolean; indexes: IndexTest[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const test = async () => {
    setTesting(true);
    setError(null);
    try {
      setResult(await sendJson("POST", "/api/setup-check/citations"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The test failed");
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Test the citation indexes</CardTitle>
        <CardDescription>
          Looks up one well-known paper in OpenAlex and Semantic Scholar, as the snowballing does.
          Free of charge.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button onClick={test} disabled={testing}>
          {testing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Test the citation indexes
        </Button>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {result?.test_mode && (
          <p className="text-sm text-muted-foreground">
            Test mode: references and citations are made up, neither index is asked.
          </p>
        )}
        {result?.indexes.map((index) => (
          <div key={index.id} className="flex gap-3 text-sm">
            {index.ok ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
            ) : (
              <XCircle className="h-5 w-5 shrink-0 text-red-600" />
            )}
            <div>
              <p className="font-medium">
                {index.name}
                <span className="font-normal text-muted-foreground">
                  {index.key ? ", with your key" : ", without a key"}
                </span>
              </p>
              {index.ok ? (
                <p className="text-muted-foreground">
                  Answered in {index.seconds} s: the paper has {index.references ?? "?"} references
                  and is cited {index.citations?.toLocaleString("en-US") ?? "?"} times.
                </p>
              ) : (
                <p className="text-red-700">{index.error}</p>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
