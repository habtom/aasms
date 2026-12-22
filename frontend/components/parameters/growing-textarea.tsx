"use client";

import { useLayoutEffect, useRef } from "react";
import { Textarea } from "@/components/ui/textarea";

/** A text field as high as its text: a long criterion is read whole, also after a reload. */
export function GrowingTextarea(props: React.ComponentProps<typeof Textarea>) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = "auto";
    field.current.style.height = `${field.current.scrollHeight + 2}px`;
  }, [props.value]);
  return <Textarea ref={field} rows={2} className="min-h-[60px] flex-1 resize-none" {...props} />;
}
