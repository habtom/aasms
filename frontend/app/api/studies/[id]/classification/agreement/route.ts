import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { classificationAgreement } from "@/lib/services/classification/reference";

/** How far two classifications agree, facet by facet (?first=&second=). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const query = request.nextUrl.searchParams;
    const [first, second] = [query.get("first"), query.get("second")];
    if (!first || !second || first === second) {
      return NextResponse.json({ error: "Name two different classifications" }, { status: 400 });
    }
    return NextResponse.json({
      facets: await classificationAgreement((await params).id, first, second),
    });
  } catch (error) {
    return failure(error, "The agreement could not be worked out");
  }
}
