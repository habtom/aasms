// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Readable } from "stream";
import JSZip from "jszip";
import { Prisma } from "@prisma/client";
import { columns } from "./tables";

const db = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>[]>(),
  created: [] as { model: string; data: Record<string, unknown>[] }[],
  migrations: ["20261221000000_init", "20261221020000_run_usage_and_estimate"],
  existingStudy: null as null | { title: string },
  createError: null as Error | null,
}));

vi.mock("@/lib/db", () => {
  const tx = new Proxy(
    {},
    {
      get: (_target, name: string) => ({
        findMany: async () => db.rows.get(name.charAt(0).toUpperCase() + name.slice(1)) ?? [],
        createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
          if (db.createError) throw db.createError;
          db.created.push({ model: name.charAt(0).toUpperCase() + name.slice(1), data });
          return { count: data.length };
        },
      }),
    },
  );
  return {
    prisma: {
      $transaction: async (fn: (tx: unknown) => unknown) => fn(tx),
      $queryRaw: async () => db.migrations.map((migration_name) => ({ migration_name })),
      study: { findUnique: async () => db.existingStudy },
    },
  };
});

const files = vi.hoisted(() => ({
  stored: new Map<string, Buffer>(),
  uploaded: [] as { path: string; body: string; meta: Record<string, string> }[],
}));
vi.mock("@/lib/file-store", () => ({
  listFiles: async (prefix: string) => [...files.stored.keys()].filter((p) => p.startsWith(prefix)),
  getFileMetadata: async () => ({
    size: 1,
    lastModified: new Date(),
    metaData: { "content-type": "application/pdf" },
  }),
  openFileStream: async (path: string) => Readable.from([files.stored.get(path)!]),
  uploadFile: async (path: string, body: Buffer, meta: Record<string, string>) => {
    files.uploaded.push({ path, body: body.toString(), meta });
  },
}));
vi.mock("@/lib/app-version", () => ({
  frontendVersion: () => ({ commit: "abc1234", committedAt: null, localChanges: false }),
}));
vi.mock("@/lib/screening-runs", () => ({ liveScreeningRuns: () => [] }));

import {
  EXPORT_FORMAT,
  TransferError,
  createInput,
  exportStudy,
  fileSlug,
  importStudy,
  remapIds,
} from "./transfer";

/** A row with every required value of its model filled in, then the given ones. */
function row(model: string, values: Record<string, unknown>) {
  const filled: Record<string, unknown> = {};
  for (const field of columns(model)) {
    if (!field.isRequired || field.hasDefaultValue || field.isList) continue;
    if (field.kind === "enum") {
      const e = Prisma.dmmf.datamodel.enums.find((x) => x.name === field.type)!;
      filled[field.name] = e.values[0].name;
    } else {
      filled[field.name] = {
        String: "x",
        Int: 1,
        Float: 0.5,
        Boolean: false,
        DateTime: "2026-12-21T00:00:00.000Z",
        Json: {},
      }[field.type];
    }
  }
  return { ...filled, ...values };
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const S = id(1);
const RQ = id(2);
const P = id(3);
const IC = id(4);
const F = id(5);
const FC = id(6);
const B = id(7);
const R = id(8);
const SRC = id(9);
const A = id(10);
const V = id(11);
const C = id(12);
const AC = id(13);
const FIX = id(14);
const PDF = `studies/${S}/sources/${SRC}.pdf`;

function fixture() {
  db.rows = new Map(
    Object.entries({
      Study: [row("Study", { id: S, title: "Planning study", importStatistics: null })],
      ResearchQuestion: [row("ResearchQuestion", { id: RQ, studyId: S, question: "RQ1" })],
      StudyParameters: [row("StudyParameters", { id: P, studyId: S })],
      InclusionCriterion: [row("InclusionCriterion", { id: IC, parametersId: P })],
      Facet: [row("Facet", { id: F, studyId: S })],
      FacetCategory: [row("FacetCategory", { id: FC, facetId: F })],
      ImportBatch: [row("ImportBatch", { id: B, studyId: S })],
      ScreeningRun: [
        row("ScreeningRun", {
          id: R,
          studyId: S,
          importBatchId: B,
          usage: [{ model: "m", calls: 3 }],
          estimate: null,
        }),
      ],
      FixedSetup: [
        row("FixedSetup", {
          id: FIX,
          studyId: S,
          runId: R,
          config: { promptFingerprint: "d1e8fc5f1057", models: [{ provider: "x", model: "m" }] },
          criteria: { inclusionCriteria: ["It plans"] },
          served: { "x:m": ["m-2026-11-20"] },
          liftedAt: null,
        }),
      ],
      AnalysisConfiguration: [
        row("AnalysisConfiguration", { id: AC, studyId: S, artifacts: [{ facetId: F }] }),
      ],
      Source: [
        row("Source", {
          id: SRC,
          studyId: S,
          importBatchId: B,
          storagePath: PDF,
          authors: ["A. Author"],
        }),
      ],
      SourceAnalysis: [row("SourceAnalysis", { id: A, sourceId: SRC })],
      AnalysisVote: [row("AnalysisVote", { id: V, analysisId: A, runId: R })],
      Classification: [row("Classification", { id: C, analysisId: A, facetId: F, categoryId: FC })],
    }),
  );
  files.stored = new Map([[PDF, Buffer.from("%PDF-1.7 the paper")]]);
}

async function exportedZip(includeFiles = true): Promise<Buffer> {
  const result = await exportStudy(S, { includeFiles });
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    result!.stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    result!.stream.on("end", () => resolve());
    result!.stream.on("error", reject);
  });
  return Buffer.concat(chunks);
}

const createdRows = (model: string) =>
  db.created.filter((c) => c.model === model).flatMap((c) => c.data);

describe("study export", () => {
  beforeEach(() => {
    fixture();
    db.created = [];
    files.uploaded = [];
    db.existingStudy = null;
    db.createError = null;
  });

  it("writes a manifest, every table and the study's files", async () => {
    const zip = await JSZip.loadAsync(await exportedZip());

    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    expect(manifest).toMatchObject({
      format: EXPORT_FORMAT,
      formatVersion: 1,
      migration: "20261221020000_run_usage_and_estimate",
      appCommit: "abc1234",
      study: { id: S, title: "Planning study" },
      includesFiles: true,
      files: 1,
    });
    expect(manifest.tables).toMatchObject({ Study: 1, Source: 1, AnalysisVote: 1, PersonDecision: 0 });

    const sources = (await zip.file("data/Source.jsonl")!.async("string")).trim().split("\n");
    expect(JSON.parse(sources[0])).toMatchObject({ id: SRC, storagePath: PDF });
    expect(await zip.file("data/PersonDecision.jsonl")!.async("string")).toBe("");
    expect(await zip.file(`files/${PDF}`)!.async("string")).toBe("%PDF-1.7 the paper");
    expect(JSON.parse(await zip.file("files.json")!.async("string"))).toEqual([
      { path: PDF, metaData: { "content-type": "application/pdf" } },
    ]);
  });

  it("leaves the files out when asked", async () => {
    const zip = await JSZip.loadAsync(await exportedZip(false));
    expect(zip.file(`files/${PDF}`)).toBeNull();
    expect(JSON.parse(await zip.file("files.json")!.async("string"))).toEqual([]);
  });

  it("names the file after the study and the day", async () => {
    expect((await exportStudy(S, { includeFiles: false }))!.filename).toMatch(
      /^aasms-study-planning-study-\d{4}-\d{2}-\d{2}\.zip$/,
    );
    expect(fileSlug("Ünïcode: Long-Horizon / Planning!")).toBe("unicode-long-horizon-planning");
    expect(fileSlug("???")).toBe("study");
  });

  it("finds no study when there is none", async () => {
    db.rows.set("Study", []);
    expect(await exportStudy(S, { includeFiles: true })).toBeNull();
  });
});

describe("study import", () => {
  let zip: Buffer;

  beforeEach(async () => {
    fixture();
    zip = await exportedZip();
    db.created = [];
    files.uploaded = [];
    db.existingStudy = null;
    db.createError = null;
  });

  it("writes every record with its id, in order, then the files", async () => {
    const result = await importStudy(zip, { asCopy: false });

    expect(result).toMatchObject({ studyId: S, title: "Planning study", files: 1, warnings: [] });
    expect(result.tables).toMatchObject({ Source: 1, AnalysisVote: 1 });
    // Records before the records that point to them
    const order = db.created.map((c) => c.model);
    expect(order.indexOf("ScreeningRun")).toBeLessThan(order.indexOf("AnalysisVote"));
    expect(order.indexOf("Source")).toBeLessThan(order.indexOf("SourceAnalysis"));
    // The same rows, with JSON nulls left out
    const source = db.rows.get("Source")![0];
    expect(createdRows("Source")).toEqual([createInput("Source", source)]);
    expect(createdRows("ScreeningRun")[0]).not.toHaveProperty("estimate");
    expect(createdRows("ScreeningRun")[0].usage).toEqual([{ model: "m", calls: 3 }]);
    // The set-up the study fixed comes along, with the run it was taken from
    expect(order.indexOf("ScreeningRun")).toBeLessThan(order.indexOf("FixedSetup"));
    expect(createdRows("FixedSetup")).toMatchObject([
      {
        id: FIX,
        runId: R,
        config: { promptFingerprint: "d1e8fc5f1057", models: [{ provider: "x", model: "m" }] },
        criteria: { inclusionCriteria: ["It plans"] },
        served: { "x:m": ["m-2026-11-20"] },
      },
    ]);
    expect(files.uploaded).toEqual([
      { path: PDF, body: "%PDF-1.7 the paper", meta: { "content-type": "application/pdf" } },
    ]);
  });

  it("gives every record a new id as a copy, and keeps the references whole", async () => {
    const result = await importStudy(zip, { asCopy: true });

    const study = createdRows("Study")[0];
    expect(study.id).not.toBe(S);
    expect(study.title).toBe("Planning study (copy)");
    expect(result.studyId).toBe(study.id);

    const [source] = createdRows("Source");
    const [run] = createdRows("ScreeningRun");
    const [vote] = createdRows("AnalysisVote");
    const [category] = createdRows("FacetCategory");
    const [classification] = createdRows("Classification");
    const [facet] = createdRows("Facet");
    const [config] = createdRows("AnalysisConfiguration");
    expect(source.id).not.toBe(SRC);
    expect(source.studyId).toBe(study.id);
    expect(vote.runId).toBe(run.id);
    expect(createdRows("FixedSetup")[0]).toMatchObject({ studyId: study.id, runId: run.id });
    expect(classification.categoryId).toBe(category.id);
    // Ids inside text and JSON change with them
    expect(source.storagePath).toBe(`studies/${study.id}/sources/${source.id}.pdf`);
    expect(config.artifacts).toEqual([{ facetId: facet.id }]);
    expect(files.uploaded[0].path).toBe(source.storagePath);
  });

  it("refuses a study that is here already, unless it comes as a copy", async () => {
    db.existingStudy = { title: "Planning study" };
    await expect(importStudy(zip, { asCopy: false })).rejects.toMatchObject({ status: 409 });
    expect(db.created).toEqual([]);
    await expect(importStudy(zip, { asCopy: true })).resolves.toBeDefined();
  });

  it("gives the classification of an older export its results, which it did not have", async () => {
    const zip = await JSZip.loadAsync(await exportedZip());
    zip.remove("data/FacetResult.jsonl");
    const both = { analysisId: A, facetId: F, createdAt: "2026-12-21T00:00:00.000Z" };
    const open = { analysisId: A, facetId: id(20) };
    const rows = [
      { id: C, ...both, categoryId: FC, value: null, confidence: 0.6, reasoning: "why" },
      { id: id(21), ...both, categoryId: FC, value: null, confidence: 1, isManualOverride: true },
      { id: id(22), ...open, categoryId: null, value: null, confidence: 0.5 },
    ];
    zip.file("data/Classification.jsonl", rows.map((r) => JSON.stringify(r)).join("\n"));
    const facets = [row("Facet", { id: F, studyId: S }), row("Facet", { id: id(20), studyId: S })];
    zip.file("data/Facet.jsonl", facets.map((f) => JSON.stringify(f)).join("\n"));

    await importStudy(await zip.generateAsync({ type: "nodebuffer" }), { asCopy: false });
    expect(createdRows("FacetResult")).toMatchObject([
      {
        analysisId: A,
        facetId: F,
        outcome: "ASSIGNED",
        confidence: 0.8,
        reasoning: "why",
        isManual: true,
        checkedAt: both.createdAt,
      },
      { facetId: id(20), outcome: "UNCLEAR", confidence: 0.5, isManual: false, checkedAt: null },
    ]);

    // An export of now brings its own, also when there are none
    db.created = [];
    await importStudy(await exportedZip(), { asCopy: true });
    expect(createdRows("FacetResult")).toEqual([]);
  });

  it("refuses an export of a newer schema", async () => {
    db.migrations = ["20261221000000_init"];
    await expect(importStudy(zip, { asCopy: false })).rejects.toThrow(/newer version of AASMS/);
    db.migrations = ["20261221000000_init", "20261221020000_run_usage_and_estimate"];
  });

  it("refuses files that are not an export, or not a whole one", async () => {
    await expect(importStudy(Buffer.from("hello"), { asCopy: false })).rejects.toThrow(
      /not a ZIP file/,
    );

    const other = new JSZip();
    other.file("manifest.json", JSON.stringify({ format: "something-else" }));
    await expect(
      importStudy(await other.generateAsync({ type: "nodebuffer" }), { asCopy: false }),
    ).rejects.toThrow(/another format/);

    const newer = await JSZip.loadAsync(zip);
    const manifest = JSON.parse(await newer.file("manifest.json")!.async("string"));
    newer.file("manifest.json", JSON.stringify({ ...manifest, formatVersion: 2 }));
    await expect(
      importStudy(await newer.generateAsync({ type: "nodebuffer" }), { asCopy: false }),
    ).rejects.toMatchObject({ status: 409 });

    // Without its runs: named by the first record that points to a run the file lacks
    const broken = await JSZip.loadAsync(zip);
    broken.file("data/ScreeningRun.jsonl", "");
    await expect(
      importStudy(await broken.generateAsync({ type: "nodebuffer" }), { asCopy: false }),
    ).rejects.toThrow(/FixedSetup\.runId points to a ScreeningRun it does not hold/);
  });

  it("reports records that exist here already", async () => {
    db.createError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "6",
    });
    const error = await importStudy(zip, { asCopy: false }).catch((e) => e);
    expect(error).toBeInstanceOf(TransferError);
    expect(error.status).toBe(409);
  });
});

describe("ids in text and JSON", () => {
  it("replaces known ids wherever they are, and leaves other text alone", () => {
    const map = new Map([[S, "11111111-1111-4111-8111-111111111111"]]);
    expect(
      remapIds({ [S]: [`studies/${S}/x`, "thread_abc", 3, null], other: id(99) }, map),
    ).toEqual({
      "11111111-1111-4111-8111-111111111111": [
        "studies/11111111-1111-4111-8111-111111111111/x",
        "thread_abc",
        3,
        null,
      ],
      other: id(99),
    });
  });
});
