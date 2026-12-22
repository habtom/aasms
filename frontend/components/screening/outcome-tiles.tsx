import { cn } from "@/lib/utils";

interface OutcomeTilesProps {
  kept: number;
  toReview: number;
  excluded: number;
  /** Papers still to screen; left out once the screening is done */
  remaining?: number;
  size?: "sm" | "lg";
}

/** What a title and abstract screening has decided so far, in the same words everywhere. */
export function OutcomeTiles({
  kept,
  toReview,
  excluded,
  remaining,
  size = "lg",
}: OutcomeTilesProps) {
  const tiles = [
    { label: "Kept", value: kept, color: "text-green-600" },
    {
      label: "To review",
      value: toReview,
      color: "text-amber-600",
      title: "At least one criterion stayed open: these papers are left to you",
    },
    { label: "Excluded", value: excluded, color: "text-muted-foreground" },
    ...(remaining === undefined
      ? []
      : [{ label: "Remaining", value: remaining, color: "text-blue-500" }]),
  ];
  return (
    <div className={cn("grid gap-2 w-full", tiles.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
      {tiles.map((tile) => (
        <div
          key={tile.label}
          title={tile.title}
          data-testid={`outcome-${tile.label.toLowerCase().replace(" ", "-")}`}
          className={cn(
            "flex flex-col items-center rounded-md bg-muted/60",
            size === "lg" ? "p-3" : "p-2",
          )}
        >
          <span
            className={cn(
              "font-bold tabular-nums",
              size === "lg" ? "text-2xl" : "text-base",
              tile.color,
            )}
          >
            {tile.value}
          </span>
          <span className="text-xs text-muted-foreground whitespace-nowrap">{tile.label}</span>
        </div>
      ))}
    </div>
  );
}
