"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { AppVersion } from "@/components/layout/app-version";
import {
  BookOpenCheck,
  ClipboardCheck,
  FileText,
  Home,
  ListChecks,
  Network,
  PieChart,
  Settings,
  Tags,
} from "lucide-react";

interface SidebarProps {
  studyId?: string;
}

export function Sidebar({ studyId }: SidebarProps) {
  const pathname = usePathname();

  if (!studyId) return null;

  const navigation = [
    {
      name: "Overview",
      href: `/studies/${studyId}`,
      icon: Home,
      current: pathname === `/studies/${studyId}`,
    },
    {
      name: "Parameters",
      href: `/studies/${studyId}/parameters`,
      icon: Settings,
      current: pathname === `/studies/${studyId}/parameters`,
    },
    {
      name: "Sources",
      href: `/studies/${studyId}/sources`,
      icon: FileText,
      current: pathname.startsWith(`/studies/${studyId}/sources`),
    },
    {
      name: "Read papers",
      href: `/studies/${studyId}/read`,
      icon: BookOpenCheck,
      current: pathname.startsWith(`/studies/${studyId}/read`),
    },
    {
      name: "Screening",
      href: `/studies/${studyId}/screening`,
      icon: ListChecks,
      current: pathname === `/studies/${studyId}/screening`,
    },
    {
      name: "Snowballing",
      href: `/studies/${studyId}/snowballing`,
      icon: Network,
      current: pathname === `/studies/${studyId}/snowballing`,
    },
    {
      name: "Classification",
      href: `/studies/${studyId}/classification`,
      icon: Tags,
      current: pathname.startsWith(`/studies/${studyId}/classification`),
    },
    {
      name: "Analysis",
      href: `/studies/${studyId}/analysis`,
      icon: PieChart,
      current: pathname === `/studies/${studyId}/analysis`,
    },
    {
      name: "Method checklist",
      href: `/studies/${studyId}/method`,
      icon: ClipboardCheck,
      current: pathname === `/studies/${studyId}/method`,
    },
  ];

  return (
    <aside className="w-64 border-r bg-background flex flex-col overflow-y-auto">
      <nav className="flex flex-col gap-1 p-4">
        {navigation.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.name}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                item.current ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              <Icon className="h-4 w-4" />
              {item.name}
            </Link>
          );
        })}
      </nav>
      <AppVersion />
    </aside>
  );
}
