import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { matrixCsv, matrixLatex, studyMatrix } from "@/lib/services/snowballing/matrix";

const FILES = {
  csv: { name: "citation-matrix.csv", type: "text/csv; charset=utf-8", write: matrixCsv },
  tex: { name: "citation-matrix.tex", type: "application/x-tex", write: matrixLatex },
};

/** Which included paper cites which, as JSON or as a file (?format=csv or tex). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const matrix = await studyMatrix(studyId);
    const file = FILES[request.nextUrl.searchParams.get("format") as keyof typeof FILES];
    if (!file) return NextResponse.json(matrix);
    return new NextResponse(file.write(matrix), {
      headers: {
        "Content-Type": file.type,
        "Content-Disposition": `attachment; filename="${file.name}"`,
      },
    });
  } catch (error) {
    return failure(error, "The citation matrix could not be made");
  }
}
