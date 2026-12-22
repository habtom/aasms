import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { sendJson } from "@/lib/client";
import { methodKey } from "./keys";

/** Saves what a person says about one action or one kind of validity. */
export function useMethodNote(studyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { key: string; done?: boolean | null; note?: string }) =>
      sendJson("PUT", `/api/studies/${studyId}/method`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: methodKey(studyId) }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "The note was not saved"),
  });
}
