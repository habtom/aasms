"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import { Header } from "@/components/layout/header";
import { IndexTestCard } from "@/components/snowballing/index-test";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getJson, saidBy, sendJson } from "@/lib/client";
import type { Check, CheckStatus } from "@/lib/setup-check";

interface SetupResponse {
  checks: Check[];
}

interface ModelTest {
  provider: string;
  model: string;
  ok: boolean;
  error: string | null;
  /** The answer was usable, but not what a careful reader gives */
  note?: string | null;
  answer?: string | null;
  quote?: string | null;
  seconds: number;
  served: string[];
  input_tokens: number;
  output_tokens: number;
}

const ICON: Record<CheckStatus, React.ReactNode> = {
  ok: <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />,
  note: <Info className="h-5 w-5 text-muted-foreground shrink-0" />,
  warn: <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />,
  error: <XCircle className="h-5 w-5 text-red-600 shrink-0" />,
};

/** Every part of the installation, checked, with what to do where something is off. */
export default function SetupPage() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["setup-check"],
    queryFn: () => getJson<SetupResponse>("/api/setup-check"),
    meta: { shown: true },
  });

  const [testing, setTesting] = useState(false);
  const [tests, setTests] = useState<ModelTest[] | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const testModels = async () => {
    setTesting(true);
    setTestError(null);
    try {
      const { models } = await sendJson<{ models: ModelTest[] }>("POST", "/api/setup-check/models");
      setTests(models);
      // A test call can report the account's rate limits, which changes the pacing
      await queryClient.invalidateQueries({ queryKey: ["setup-check"] });
    } catch (e) {
      setTestError(saidBy(e));
    } finally {
      setTesting(false);
    }
  };

  const problems =
    data?.checks.filter((c) => c.status === "warn" || c.status === "error").length ?? 0;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-8 max-w-4xl space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Setup check</h1>
          <p className="text-muted-foreground mt-1">
            Whether every part of this installation works and is set up as a study needs it. Run it
            before a calibration or a large screening, and after changing the python service&apos;s
            settings.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {isLoading
                ? "Checking..."
                : error
                  ? "The check itself failed"
                  : problems === 0
                    ? "Everything is in order"
                    : `${problems} ${problems === 1 ? "thing needs" : "things need"} a look`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
            {data?.checks.map((check) => (
              <div key={check.id} className="flex gap-3">
                {ICON[check.status]}
                <div className="text-sm">
                  <p className="font-medium">{check.title}</p>
                  <p className="text-muted-foreground">{check.detail}</p>
                  {check.fix && (
                    <p
                      className={
                        check.status === "note"
                          ? "text-muted-foreground"
                          : "text-amber-800 dark:text-amber-300"
                      }
                    >
                      {check.fix}
                    </p>
                  )}
                </div>
              </div>
            ))}
            {data?.checks.some((check) => check.fix?.includes("python-service/.env")) && (
              <p className="border-t pt-4 text-sm text-muted-foreground">
                <code>python-service/.env</code> is a text file in the folder of the tool, on the
                computer that runs it. Create it if it is not there. Each setting is a line of its
                own, such as <code>OA_CONTACT_EMAIL=&quot;you@example.org&quot;</code>. After a
                change, run <code>./scripts/up.sh</code>, or restart the python service.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Test the models</CardTitle>
            <CardDescription>
              One screening question about a made-up paper to each model, exactly as the screening
              asks it: does the model answer in the right form, with a quote from the paper, how
              fast, and which model version answered. OpenAI and Anthropic also report your
              account&apos;s rate limits with the answer, which the screening then keeps to. Costs a
              fraction of a cent.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button onClick={testModels} disabled={testing}>
              {testing && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Test the models
            </Button>
            {testError && <p className="text-sm text-red-700">{testError}</p>}
            {tests?.map((t) => {
              const rerouted = t.served.filter((s) => !s.startsWith(t.model));
              return (
                <div key={`${t.provider}-${t.model}`} className="flex gap-3 text-sm">
                  {ICON[t.ok ? (rerouted.length || t.note ? "warn" : "ok") : "error"]}
                  <div>
                    <p className="font-medium font-mono">{t.model}</p>
                    {t.ok ? (
                      <p className="text-muted-foreground">
                        Answered in {t.seconds} s ({t.input_tokens} tokens in, {t.output_tokens}{" "}
                        out)
                        {t.served.length > 0 && `, as ${t.served.join(", ")}`}.
                      </p>
                    ) : (
                      <p className="text-red-700">{t.error}</p>
                    )}
                    {t.ok && t.answer && (
                      <p className="text-muted-foreground">
                        &quot;{t.answer}&quot;
                        {t.quote && <>, because of the words &quot;{t.quote}&quot;</>}
                      </p>
                    )}
                    {t.note && <p className="text-amber-800 dark:text-amber-300">{t.note}</p>}
                    {rerouted.length > 0 && (
                      <p className="text-amber-800 dark:text-amber-300">
                        Another model answered than the one asked for: the provider routes this id
                        elsewhere. Set the model that answered, so that every run uses the same one.
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <IndexTestCard />
      </main>
    </div>
  );
}
