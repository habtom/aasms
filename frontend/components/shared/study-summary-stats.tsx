"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { FileText, CheckCircle, XCircle, Clock, Calendar, Building } from "lucide-react";

interface SourceStats {
  total: number;
  included: number;
  excluded: number;
  pending: number;
  yearRange?: { min: number | null; max: number | null };
  uniqueVenues?: number;
}

interface StudySummaryStatsProps {
  stats: SourceStats | undefined;
  isLoading?: boolean;
  /** Whether to show year range and venues (full mode) or just counts (compact mode) */
  variant?: "full" | "compact";
}

export function StudySummaryStats({ stats, isLoading, variant = "full" }: StudySummaryStatsProps) {
  // Written out in full: Tailwind only finds whole class names
  const gridCols =
    variant === "full" ? "grid-cols-2 md:grid-cols-3 xl:grid-cols-6" : "grid-cols-2 md:grid-cols-4";
  if (isLoading) {
    return (
      <div className={`grid ${gridCols} gap-4`}>
        {Array.from({ length: variant === "full" ? 6 : 4 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <Skeleton className="h-4 w-20" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-12" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (!stats) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          No data available
        </CardContent>
      </Card>
    );
  }

  const statItems: Array<{
    label: string;
    value: number | string;
    icon: typeof FileText;
    color: string;
    bgColor: string;
  }> = [
    {
      label: "Total Sources",
      value: stats.total,
      icon: FileText,
      color: "text-slate-600",
      bgColor: "bg-slate-50",
    },
    {
      label: "Included",
      value: stats.included,
      icon: CheckCircle,
      color: "text-green-600",
      bgColor: "bg-green-50",
    },
    {
      label: "Excluded",
      value: stats.excluded,
      icon: XCircle,
      color: "text-red-600",
      bgColor: "bg-red-50",
    },
    {
      label: "Pending",
      value: stats.pending,
      icon: Clock,
      color: "text-amber-600",
      bgColor: "bg-amber-50",
    },
  ];

  // Add year range and venues for full variant
  if (variant === "full") {
    const yearRangeValue =
      stats.yearRange?.min && stats.yearRange?.max
        ? stats.yearRange.min === stats.yearRange.max
          ? String(stats.yearRange.min)
          : `${stats.yearRange.min} to ${stats.yearRange.max}`
        : "none";

    statItems.push(
      {
        label: "Year Range",
        value: yearRangeValue,
        icon: Calendar,
        color: "text-blue-600",
        bgColor: "bg-blue-50",
      },
      {
        label: "Unique Venues",
        value: stats.uniqueVenues ?? 0,
        icon: Building,
        color: "text-purple-600",
        bgColor: "bg-purple-50",
      },
    );
  }

  return (
    <div className={`grid ${gridCols} gap-4`}>
      {statItems.map((item) => {
        const Icon = item.icon;
        return (
          <Card key={item.label} className={`${item.bgColor} border-0`}>
            <CardHeader className="px-4 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                {item.label}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4">
              <div className="flex items-center gap-2">
                <Icon className={`h-5 w-5 shrink-0 ${item.color}`} />
                <p
                  className={`whitespace-nowrap font-bold ${item.color} ${
                    typeof item.value === "string" ? "text-lg" : "text-2xl"
                  }`}
                >
                  {typeof item.value === "number" ? item.value.toLocaleString("en-US") : item.value}
                </p>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
