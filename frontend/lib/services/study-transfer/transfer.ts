import { randomUUID } from "crypto";
import { Readable } from "stream";
import JSZip from "jszip";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { frontendVersion } from "@/lib/app-version";
import { appliedMigrations } from "@/lib/db-migrations";
import {
  getFileMetadata,
  listFiles,
  openFileStream,
  uploadFile,
} from "@/lib/file-store";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { STUDY_TABLES, columns, delegateName, foreignKeys } from "./tables";

/**
 * A whole study as one ZIP file, and back: to move a study to another installation
 * (from a laptop to the team server, say), to archive it, or to copy it.
 *
 *   manifest.json        what the file holds: format, schema version, code version, counts
 *   data/<Model>.jsonl   every row of the study in each table, one JSON object per line
 *   files.json           the study's stored files (PDFs, pages, text) and their content types
 *   files/<path>         the files themselves
 *
 * An import keeps every id, so the study, its papers, votes and runs keep the ids
 * they had (and exported CSV files still match them). "As a copy" gives every record
 * a new id instead, so a study can exist twice in one installation.
 */

export const EXPORT_FORMAT = "aasms-study-export";
export const EXPORT_FORMAT_VERSION = 1;

export interface ExportManifest {
  format: string;
  formatVersion: number;
  exportedAt: string;
  /** The last database migration of the exporting installation */
  migration: string | null;
  appCommit: string | null;
  localChanges: boolean | null;
  study: { id: string; title: string };
  tables: Record<string, number>;
  includesFiles: boolean;
  files: number;
  /** Screenings that were running when the export was made; they end incomplete */
  runningScreenings: number;
}

export interface FileEntry {
  path: string;
  metaData: Record<string, string>;
}

type Row = Record<string, unknown>;

export class TransferError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const PAGE = 5000;
const INSERT_CHUNK = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Delegate = any;
const delegate = (client: unknown, model: string): Delegate =>
  (client as Record<string, Delegate>)[delegateName(model)];

export { appliedMigrations };

/** Every row of a study in every table, read as one consistent snapshot. */
export async function readStudyRows(studyId: string): Promise<Map<string, Row[]>> {
  return prisma.$transaction(
    async (tx) => {
      const rows = new Map<string, Row[]>();
      for (const table of STUDY_TABLES) {
        const all: Row[] = [];
        let cursor: string | undefined;
        for (;;) {
          const page: Row[] = await delegate(tx, table.model).findMany({
            where: table.where(studyId),
            orderBy: { id: "asc" },
            take: PAGE,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          });
          all.push(...page);
          if (page.length < PAGE) break;
          cursor = String(page[page.length - 1].id);
        }
        rows.set(table.model, all);
      }
      return rows;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: 10 * 60_000,
      maxWait: 30_000,
    },
  );
}

/** A stream that opens the file only when the ZIP writer reaches it. */
function lazyFile(path: string): Readable {
  return Readable.from(
    (async function* () {
      for await (const chunk of await openFileStream(path)) yield chunk;
    })(),
  );
}

/** "Long-horizon task planning: a mapping study" -> "long-horizon-task-planning-a-mapping-study" */
export function fileSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    // Accents come apart from their letters; drop them
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "study";
}

/**
 * The export of a study: a ZIP written as it is read, with its manifest. Null when
 * the study does not exist.
 */
export async function exportStudy(
  studyId: string,
  options: { includeFiles: boolean },
): Promise<{ stream: NodeJS.ReadableStream; filename: string; manifest: ExportManifest } | null> {
  const rows = await readStudyRows(studyId);
  const study = rows.get("Study")?.[0];
  if (!study) return null;

  const [migrations, paths] = await Promise.all([
    appliedMigrations(),
    options.includeFiles ? listFiles(`studies/${studyId}/`) : Promise.resolve([]),
  ]);
  const version = frontendVersion();
  const manifest: ExportManifest = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    migration: migrations?.at(-1) ?? null,
    appCommit: version.commit,
    localChanges: version.localChanges,
    study: { id: studyId, title: String(study.title) },
    tables: Object.fromEntries(STUDY_TABLES.map((t) => [t.model, rows.get(t.model)!.length])),
    includesFiles: options.includeFiles,
    files: paths.length,
    runningScreenings: liveScreeningRuns(studyId).length,
  };

  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  for (const table of STUDY_TABLES) {
    const lines = rows.get(table.model)!.map((row) => JSON.stringify(row));
    zip.file(`data/${table.model}.jsonl`, lines.length ? lines.join("\n") + "\n" : "");
  }
  const files: FileEntry[] = [];
  for (const path of paths) {
    const info = await getFileMetadata(path).catch(() => null);
    files.push({ path, metaData: info?.metaData ?? {} });
    // PDFs are compressed already
    zip.file(`files/${path}`, lazyFile(path), { binary: true, compression: "STORE" });
  }
  zip.file("files.json", JSON.stringify(files, null, 2));

  const date = new Date().toISOString().slice(0, 10);
  return {
    stream: zip.generateNodeStream({
      type: "nodebuffer",
      streamFiles: true,
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    }),
    filename: `aasms-study-${fileSlug(manifest.study.title)}-${date}.zip`,
    manifest,
  };
}

export interface ParsedExport {
  zip: JSZip;
  manifest: ExportManifest;
  rows: Map<string, Row[]>;
  files: FileEntry[];
}

/**
 * The results of a classification that was exported before the app kept them: one per paper
 * and facet, from the rows that hold its categories. The database migration that brought
 * the results does the same for the studies that are here.
 */
function resultsBefore(classifications: Row[]): Row[] {
  const groups = new Map<string, Row[]>();
  for (const row of classifications) {
    const key = `${row.analysisId} ${row.facetId}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((group) => {
    const manual = group.filter((row) => row.isManualOverride);
    return {
      id: randomUUID(),
      analysisId: group[0].analysisId,
      facetId: group[0].facetId,
      outcome: group.some((row) => row.categoryId || row.value) ? "ASSIGNED" : "UNCLEAR",
      reasoning: group.find((row) => row.reasoning)?.reasoning ?? null,
      confidence: group.reduce((sum, row) => sum + Number(row.confidence), 0) / group.length,
      isManual: manual.length > 0,
      checkedAt: manual[0]?.createdAt ?? null,
    };
  });
}

/** Opens an export and reads its manifest, rows and list of files. */
export async function readExport(buffer: Buffer | Uint8Array): Promise<ParsedExport> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new TransferError("This is not a study export of AASMS: it is not a ZIP file.");
  }
  const manifestText = await zip.file("manifest.json")?.async("string");
  if (!manifestText) {
    throw new TransferError("This is not a study export of AASMS: it has no manifest.json.");
  }
  let manifest: ExportManifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    throw new TransferError("The manifest.json of this export is not readable.");
  }
  if (manifest?.format !== EXPORT_FORMAT) {
    throw new TransferError("This is not a study export of AASMS: its manifest names another format.");
  }
  if (!(manifest.formatVersion <= EXPORT_FORMAT_VERSION)) {
    throw new TransferError(
      "A newer version of AASMS made this export. Update this installation, then import it.",
      409,
    );
  }

  const rows = new Map<string, Row[]>();
  for (const table of STUDY_TABLES) {
    // A table the exporting version did not have yet is empty
    const text = (await zip.file(`data/${table.model}.jsonl`)?.async("string")) ?? "";
    const parsed: Row[] = [];
    for (const [i, line] of text.split("\n").entries()) {
      if (!line.trim()) continue;
      try {
        parsed.push(JSON.parse(line));
      } catch {
        throw new TransferError(`Line ${i + 1} of data/${table.model}.jsonl is not readable.`);
      }
    }
    rows.set(table.model, parsed);
  }
  if (!zip.file("data/FacetResult.jsonl")) {
    rows.set("FacetResult", resultsBefore(rows.get("Classification")!));
  }

  const filesText = await zip.file("files.json")?.async("string");
  let files: FileEntry[] = [];
  if (filesText) {
    try {
      files = JSON.parse(filesText);
    } catch {
      throw new TransferError("The files.json of this export is not readable.");
    }
  }
  return { zip, manifest, rows, files: Array.isArray(files) ? files : [] };
}

/**
 * Checks that the rows make one whole study: one study, ids on every row, every
 * reference to a record that is in the export, and every required value present.
 */
export function checkRows(rows: Map<string, Row[]>): string {
  const studies = rows.get("Study") ?? [];
  if (studies.length !== 1) {
    throw new TransferError(`The export must hold exactly one study; it holds ${studies.length}.`);
  }

  const ids = new Map<string, Set<string>>();
  for (const table of STUDY_TABLES) {
    const set = new Set<string>();
    for (const row of rows.get(table.model) ?? []) {
      if (typeof row.id !== "string" || !row.id) {
        throw new TransferError(`A row of ${table.model} has no id.`);
      }
      set.add(row.id);
    }
    ids.set(table.model, set);
  }

  for (const table of STUDY_TABLES) {
    const keys = foreignKeys(table.model);
    const required = columns(table.model).filter(
      (f) => f.isRequired && !f.hasDefaultValue && !f.isUpdatedAt && !f.isList,
    );
    for (const row of rows.get(table.model) ?? []) {
      for (const field of required) {
        if (row[field.name] === undefined || row[field.name] === null) {
          throw new TransferError(`The export lacks ${table.model}.${field.name}.`);
        }
      }
      for (const { column, target } of keys) {
        const value = row[column];
        if (value === null || value === undefined) continue;
        if (!ids.get(target)?.has(String(value))) {
          throw new TransferError(
            `The export is incomplete: ${table.model}.${column} points to a ${target} it does not hold.`,
          );
        }
      }
    }
  }
  return String(studies[0].id);
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** The value with every id of the map replaced, in strings, lists and JSON alike. */
export function remapIds(value: unknown, map: Map<string, string>): unknown {
  if (typeof value === "string") {
    return value.replace(UUID, (match) => map.get(match.toLowerCase()) ?? match);
  }
  if (Array.isArray(value)) return value.map((v) => remapIds(v, map));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [remapIds(k, map) as string, remapIds(v, map)]),
    );
  }
  return value;
}

/** A row as Prisma creates it: the model's columns only, and no JSON nulls. */
export function createInput(model: string, row: Row): Row {
  const data: Row = {};
  for (const field of columns(model)) {
    if (!(field.name in row)) continue;
    const value = row[field.name];
    // A JSON column left out stays NULL; Prisma refuses a plain null for it
    if (field.type === "Json" && value === null) continue;
    data[field.name] = value;
  }
  return data;
}

export interface PreparedImport {
  studyId: string;
  title: string;
  rows: Map<string, Row[]>;
  /** Each file: where it is in the export, and where it goes */
  files: { from: string; to: string; metaData: Record<string, string> }[];
}

/** The rows and files to write, with new ids if the study is imported as a copy. */
export function prepareImport(parsed: ParsedExport, options: { asCopy: boolean }): PreparedImport {
  const oldStudyId = checkRows(parsed.rows);
  const map = new Map<string, string>();
  if (options.asCopy) {
    for (const table of STUDY_TABLES) {
      for (const row of parsed.rows.get(table.model) ?? []) {
        map.set(String(row.id).toLowerCase(), randomUUID());
      }
    }
  }
  const remap = (value: unknown) => (options.asCopy ? remapIds(value, map) : value);

  const rows = new Map<string, Row[]>();
  for (const table of STUDY_TABLES) {
    rows.set(
      table.model,
      (parsed.rows.get(table.model) ?? []).map((row) =>
        createInput(table.model, remap(row) as Row),
      ),
    );
  }
  const study = rows.get("Study")![0];
  if (options.asCopy) study.title = `${study.title} (copy)`;
  const studyId = String(study.id);

  const files = parsed.files.map((file) => {
    if (typeof file?.path !== "string" || !file.path.startsWith(`studies/${oldStudyId}/`)) {
      throw new TransferError("files.json lists a file outside the study's folder.");
    }
    return {
      from: file.path,
      to: remap(file.path) as string,
      metaData: file.metaData && typeof file.metaData === "object" ? file.metaData : {},
    };
  });
  return { studyId, title: String(study.title), rows, files };
}

export interface ImportResult {
  studyId: string;
  title: string;
  tables: Record<string, number>;
  files: number;
  warnings: string[];
}

/**
 * Imports an export into this installation, all its records in one transaction,
 * then its files. Refuses an export of a newer schema, and a study that is here
 * already unless it comes as a copy.
 */
export async function importStudy(
  buffer: Buffer | Uint8Array,
  options: { asCopy: boolean },
): Promise<ImportResult> {
  const parsed = await readExport(buffer);
  const migrations = await appliedMigrations();
  const exported = parsed.manifest.migration;
  if (migrations && exported && !migrations.includes(exported)) {
    throw new TransferError(
      `A newer version of AASMS made this export (database migration ${exported}). ` +
        "Update this installation, then import it.",
      409,
    );
  }

  const prepared = prepareImport(parsed, options);
  if (!options.asCopy) {
    const existing = await prisma.study.findUnique({
      where: { id: prepared.studyId },
      select: { title: true },
    });
    if (existing) {
      throw new TransferError(
        `This installation has this study already ("${existing.title}"). ` +
          "Import it as a copy to keep both.",
        409,
      );
    }
  }

  try {
    await prisma.$transaction(
      async (tx) => {
        for (const table of STUDY_TABLES) {
          const data = prepared.rows.get(table.model)!;
          for (let i = 0; i < data.length; i += INSERT_CHUNK) {
            await delegate(tx, table.model).createMany({ data: data.slice(i, i + INSERT_CHUNK) });
          }
        }
      },
      { timeout: 30 * 60_000, maxWait: 30_000 },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new TransferError(
        "Some of the study's records exist here already. Import it as a copy instead.",
        409,
      );
    }
    throw error;
  }

  // The records are in; a file that cannot be written is reported, not fatal
  const warnings: string[] = [];
  let written = 0;
  for (const file of prepared.files) {
    const entry = parsed.zip.file(`files/${file.from}`);
    if (!entry) {
      warnings.push(`The export lacks the file ${file.from}.`);
      continue;
    }
    try {
      await uploadFile(file.to, await entry.async("nodebuffer"), file.metaData);
      written++;
    } catch (error) {
      warnings.push(
        `Could not store ${file.to}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (parsed.manifest.runningScreenings > 0) {
    warnings.push(
      "A screening was running when the study was exported; its run is incomplete here.",
    );
  }

  return {
    studyId: prepared.studyId,
    title: prepared.title,
    tables: Object.fromEntries(
      STUDY_TABLES.map((t) => [t.model, prepared.rows.get(t.model)!.length]),
    ),
    files: written,
    warnings,
  };
}
