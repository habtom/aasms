"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Asks before a page with unsaved input is left: by closing it or by a link of the app.
 * The page shows its question while `asking`, and calls `leave` or `stay` with the answer.
 */
export function useLeaveGuard(unsaved: boolean) {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!unsaved) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest("a");
      if (!link?.href || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const to = new URL(link.href);
      const here = window.location;
      if (to.origin !== here.origin || to.pathname === here.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(to.pathname + to.search + to.hash);
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [unsaved]);

  return {
    asking: target !== null,
    stay: () => setTarget(null),
    leave: () => {
      if (target) router.push(target);
      setTarget(null);
    },
  };
}
