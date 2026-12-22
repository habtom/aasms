import { nNote } from "@/lib/services/paper/analysis-tables";
import { cn } from "@/lib/utils";

/** The n behind a figure or table, and the included papers it leaves out. */
export function Counted({
  total,
  without,
  value,
  several = false,
  className,
}: {
  total: number;
  without: number;
  value?: string;
  /** A paper can count in more than one category */
  several?: boolean;
  className?: string;
}) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      {nNote(total, without, value)}
      {several && " A paper can count in more than one category, so the numbers add up to more."}
    </p>
  );
}

/** What stands in a card until there is something to count. */
export const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>
);
