"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import type { CodeVersion } from "@/lib/app-version";

interface VersionInfo {
  frontend: CodeVersion;
  service: CodeVersion | null;
  warnings: string[];
  user: { id: string; name: string } | null;
}

/** The code version at the foot of the sidebar, with a warning when it is not exact. */
export function AppVersion() {
  const { data } = useQuery<VersionInfo>({
    queryKey: ["version"],
    queryFn: async () => {
      const res = await fetch("/api/version");
      if (!res.ok) throw new Error("Failed to load the version");
      return res.json();
    },
    staleTime: 60_000,
  });

  if (!data) return null;
  const { frontend, warnings, user } = data;
  const date = frontend.committedAt
    ? new Date(frontend.committedAt).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  return (
    <div className="mt-auto border-t px-4 py-3 text-xs text-muted-foreground space-y-1">
      {user && (
        <p title={`ORCID iD ${user.id}`}>
          Signed in as {user.name} · {/* The sign-in gate's own address: it ends the session */}
          <a href="/oauth2/sign_out" className="underline">
            Sign out
          </a>
        </p>
      )}
      <p title="The code commit this installation runs. It is stored with every screening run.">
        Version {frontend.commit ?? "unknown"}
        {date && ` (${date})`} ·{" "}
        <a href="/setup" className="underline">
          Setup check
        </a>
      </p>
      {warnings.map((warning) => (
        <p key={warning} className="flex gap-1 text-amber-700 dark:text-amber-400">
          <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
          {warning}
        </p>
      ))}
    </div>
  );
}
