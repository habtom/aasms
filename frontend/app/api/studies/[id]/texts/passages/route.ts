import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure } from "@/lib/api-utils/failure";
import { PAPERS_AT_A_TIME } from "@/lib/services/texts/found";
import { MAX_QUERY_CHARS, parseQuery } from "@/lib/services/texts/query";
import { askQuery, passagesOf } from "@/lib/services/texts/search";

const schema = z.object({
  q: z.string().max(MAX_QUERY_CHARS),
  ids: z.array(z.string()).max(PAPERS_AT_A_TIME),
});

/** Where the words of `q` stand in these papers: pieces of their pages, the words marked. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    const { any } = await askQuery(parseQuery(parsed.data.q));
    const passages = any ? await passagesOf(studyId, parsed.data.ids, any) : {};
    return NextResponse.json({ passages });
  } catch (error) {
    return failure(error, "The passages could not be loaded");
  }
}
