"use client";

import { useState, useCallback, useRef } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BulkUploadForm } from "./bulk-upload-form";
import { SourceTypeSelector } from "./source-type-selector";
import { PdfUploadForm } from "./pdf-upload-form";
import { UrlSourceForm } from "./url-source-form";
import { SourceMetadataFields } from "./shared/source-metadata-fields";
import { saidBy, sendForm, sendJson } from "@/lib/client";
import type { PageForForm } from "@/lib/services/pages/read";

const addSourceSchema = z.object({
  sourceType: z.enum(["pdf", "url", "bulk"]),
  url: z.union([z.literal(""), z.string().url()]).optional(),
  title: z.string().min(1, "Title is required"),
  authors: z.array(z.string()).optional(),
  publicationDate: z.string().optional(),
  venue: z.string().optional(),
  venueType: z
    .enum([
      "JOURNAL",
      "CONFERENCE",
      "WORKSHOP",
      "SYMPOSIUM",
      "BOOK_CHAPTER",
      "PREPRINT_SERVER",
      "TECHNICAL_REPORT",
      "BLOG",
      "OTHER",
    ])
    .optional()
    .nullable(),
  doi: z.string().optional(),
  abstract: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  sourceCategory: z.enum(["FORMAL", "GREY"]),
  greyLiteratureTier: z.enum(["TIER_1", "TIER_2", "TIER_3"]).optional().nullable(),
});

type AddSourceInput = z.infer<typeof addSourceSchema>;

const nameOf = (file: File) => file.name.replace(/\.pdf$/i, "");

/** What the python service reads from a PDF or a web page; any of it can be missing */
interface ParsedPdf {
  title?: string;
  abstract?: string;
  venue?: string;
  doi?: string;
  publicationDate?: string;
  authors?: string[];
  keywords?: string[];
}

/** What adding a source answers */
interface Added {
  message?: string;
  /** For an address: whether the text of its page was stored */
  page?: { status: "page" | "pdf" | "none"; notes: string[] };
}
const FILLED = ["title", "abstract", "venue", "doi", "publicationDate"] as const;

interface AddSourceFormProps {
  studyId: string;
  onSuccess?: () => void;
}

export function AddSourceForm({ studyId, onSuccess }: AddSourceFormProps) {
  const [sourceType, setSourceType] = useState<"pdf" | "url" | "bulk">("pdf");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [authors, setAuthors] = useState<string[]>([""]);
  const [autoFillLoading, setAutoFillLoading] = useState(false);
  const [autoFillError, setAutoFillError] = useState<string | null>(null);
  const [page, setPage] = useState<PageForForm | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [storeText, setStoreText] = useState(true);
  // Added, but without the text of its page: said before the form is left
  const [addedWithout, setAddedWithout] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const form = useForm<AddSourceInput>({
    resolver: zodResolver(addSourceSchema),
    defaultValues: {
      sourceType: "pdf",
      url: "",
      title: "",
      authors: [],
      venue: "",
      venueType: null,
      doi: "",
      abstract: "",
      keywords: [],
      sourceCategory: "FORMAL",
      greyLiteratureTier: null,
      publicationDate: "",
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async (data: {
      file?: File;
      formData: AddSourceInput & { readPage?: boolean };
    }) => {
      const formData = new FormData();

      if (data.file) {
        formData.append("file", data.file);
      }

      formData.append("metadata", JSON.stringify(data.formData));

      return sendForm<Added>(`/api/studies/${studyId}/sources/add`, formData);
    },
    meta: { shown: true },
    onSuccess: (added) => {
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      if (added?.page?.status === "none") setAddedWithout(added.message ?? "Source added");
      else onSuccess?.();
    },
  });

  // What the last PDF or page gave: reading one replaces only that, never what a person typed
  const filled = useRef<ParsedPdf>({});
  const fill = useCallback(
    (parsed: ParsedPdf, ownTitle = "") => {
      const before = filled.current;
      filled.current = { ...parsed, title: parsed.title || ownTitle };
      for (const field of FILLED) {
        const now = form.getValues(field) ?? "";
        if (now === "" || now === before[field] || (ownTitle !== "" && now === ownTitle)) {
          form.setValue(field, filled.current[field] ?? "");
        }
      }
      setAuthors((now) => {
        const typed = now.filter((a) => a.trim());
        const untouched = typed.length === 0 || typed.join() === before.authors?.join();
        return untouched && parsed.authors?.length ? parsed.authors : now;
      });
      setKeywords((now) => {
        const untouched = now.length === 0 || now.join() === before.keywords?.join();
        return untouched && parsed.keywords?.length ? parsed.keywords : now;
      });
    },
    [form],
  );
  const autofillFromPdf = useCallback(
    async (file: File) => {
      setAutoFillLoading(true);
      setAutoFillError(null);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const payload = await sendForm<{ data?: ParsedPdf }>("/api/parse-pdf", fd);
        fill(payload.data ?? {}, nameOf(file));
      } catch (e) {
        setAutoFillError(saidBy(e));
      } finally {
        setAutoFillLoading(false);
      }
    },
    [fill],
  );

  /** Reads the page at the address and fills in what it says of itself. */
  const fetchPage = useCallback(async () => {
    const url = (form.getValues("url") ?? "").trim();
    if (!url) {
      form.setError("url", { message: "URL is required" });
      return;
    }
    setPageLoading(true);
    setPageError(null);
    try {
      const { data } = await sendJson<{ data: PageForForm }>(
        "POST",
        `/api/studies/${studyId}/sources/read-page`,
        { url },
      );
      setPage(data);
      if (data.read) fill(data);
    } catch (e) {
      setPage(null);
      setPageError(saidBy(e));
    } finally {
      setPageLoading(false);
    }
  }, [form, fill, studyId]);

  const handleFileSelect = (file: File | null) => {
    setSelectedFile(file);
    if (file) {
      if (!form.getValues("title")) form.setValue("title", nameOf(file));
      autofillFromPdf(file);
    }
  };

  const onSubmit = async (data: AddSourceInput) => {
    if (sourceType === "pdf" && !selectedFile) {
      return;
    }

    if (sourceType === "url" && !data.url) {
      form.setError("url", { message: "URL is required" });
      return;
    }

    const authorsData = authors.filter((a) => a.trim() !== "");

    try {
      await uploadMutation.mutateAsync({
        file: sourceType === "pdf" ? selectedFile! : undefined,
        formData: {
          ...data,
          sourceType,
          authors: authorsData.length > 0 ? authorsData : undefined,
          keywords: keywords.length > 0 ? keywords : undefined,
          url: data.url === "" ? undefined : data.url,
          publicationDate: data.publicationDate === "" ? undefined : data.publicationDate,
          ...(sourceType === "url" ? { readPage: storeText } : {}),
        },
      });
    } catch (error) {
      // Error is handled by mutation state
      console.error("Failed to upload source", error);
    }
  };

  // If bulk upload is selected, render only the bulk upload form
  if (sourceType === "bulk") {
    return (
      <div className="space-y-4">
        <SourceTypeSelector form={form} value={sourceType} onValueChange={setSourceType} />
        <BulkUploadForm studyId={studyId} onSuccess={onSuccess} />
      </div>
    );
  }

  if (addedWithout) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            The source is added, without the text of its page
          </CardTitle>
          <CardDescription>{addedWithout}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" onClick={() => onSuccess?.()}>
            Go on
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <SourceTypeSelector form={form} value={sourceType} onValueChange={setSourceType} />

        {/* PDF Upload Section */}
        {sourceType === "pdf" && (
          <PdfUploadForm selectedFile={selectedFile} onFileSelect={handleFileSelect} />
        )}

        {/* URL Input Section */}
        {sourceType === "url" && (
          <UrlSourceForm
            form={form}
            onFetch={fetchPage}
            fetching={pageLoading}
            page={page}
            error={pageError}
            storeText={storeText}
            onStoreText={setStoreText}
          />
        )}

        {/* Metadata Section */}
        <SourceMetadataFields
          form={form}
          sourceType={sourceType}
          authors={authors}
          setAuthors={setAuthors}
          keywords={keywords}
          setKeywords={setKeywords}
          autoFillLoading={autoFillLoading}
          autoFillError={autoFillError}
        />

        <div className="flex gap-4">
          <Button
            type="submit"
            disabled={(sourceType === "pdf" && !selectedFile) || uploadMutation.isPending}
          >
            {uploadMutation.isPending
              ? "Saving..."
              : sourceType === "pdf"
                ? "Upload & Save"
                : "Add Source"}
          </Button>
          <Button type="button" variant="outline" onClick={() => window.history.back()}>
            Cancel
          </Button>
        </div>

        {uploadMutation.error && (
          <p className="text-sm text-destructive">
            {uploadMutation.error.message || "Failed to add source. Please try again."}
          </p>
        )}
      </form>
    </Form>
  );
}
