import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import {
  facetInputSchema,
  listFacets,
  orderFacets,
  saveFacet,
} from "@/lib/services/classification/facet-editing";

type Params = { params: Promise<{ id: string }> };

/** The study's facets with their categories, in their order. */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    return NextResponse.json({ data: await listFacets((await params).id) });
  } catch (error) {
    return failure(error, "The facets could not be loaded");
  }
}

/** Adds a facet at the end of the scheme. */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const parsed = facetInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    const id = await saveFacet((await params).id, null, parsed.data, {
      by: currentUser(request.headers)?.id ?? null,
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return failure(error, "The facet was not saved");
  }
}

/** Puts the facets into another order: { ids: [...] }. */
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const parsed = z
      .object({ ids: z.array(z.string()) })
      .safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid order" }, { status: 400 });
    const { id: studyId } = await params;
    await orderFacets(studyId, parsed.data.ids);
    return NextResponse.json({ data: await listFacets(studyId) });
  } catch (error) {
    return failure(error, "The order was not saved");
  }
}
