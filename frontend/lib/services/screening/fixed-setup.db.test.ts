// @vitest-environment node
/**
 * Fixing the set-up of a screening, on a real database: what is stored, what a run started
 * now would do otherwise, and how the runs of the study are marked. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ScreeningConfig } from "@/lib/app-version";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("the fixed set-up of a study", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let service: typeof import("./fixed-setup");
  let studyId: string;
  let otherStudy: string;
  const runs: Record<string, string> = {};

  const config = (openai = "gpt-6.1-terra", fingerprint = "d1e8fc5f1057") => ({
    mode: "per_criterion",
    voting: true,
    promptFingerprint: fingerprint,
    testMode: false,
    pricesAsOf: "2026-12-22",
    models: [
      { provider: "openai", model: openai, temperature: null, price: { input: 1, output: 5 } },
      { provider: "gemini", model: "gemini-3.8-flash", temperature: null, thinking_level: "low" },
    ],
  });
  /** The same as the python service reports it */
  const live = (openai = "gpt-6.1-terra"): ScreeningConfig => {
    const c = config(openai);
    return {
      version: { commit: "abc1234", committedAt: null, localChanges: false },
      mode: "per_criterion",
      voting: true,
      models: c.models,
      prompt_fingerprint: c.promptFingerprint,
      test_mode: false,
      prices_as_of: "2027-02-01",
    };
  };
  const criteria = {
    researchQuestions: ["How do agents plan long tasks?"],
    inclusionCriteria: ["I1: The paper plans over a long horizon."],
    exclusionCriteria: [],
  };
  const addRun = async (
    name: string,
    startedAt: string,
    more: Record<string, unknown> = {},
    study = studyId,
  ) => {
    const run = await prisma.screeningRun.create({
      data: {
        studyId: study,
        stage: "SCREENING",
        trigger: "import",
        status: "FINISHED",
        paperCount: 3,
        startedAt: new Date(startedAt),
        config: config(),
        criteria,
        usage: [
          {
            provider: "openai",
            model: "gpt-6.1-terra",
            calls: 3,
            served: ["gpt-6.1-terra-2026-11-20"],
          },
        ],
        ...more,
      },
    });
    runs[name] = run.id;
  };
  const route = () => import("@/app/api/studies/[id]/fixed-setup/route");
  const ask = (method: string, body?: unknown) =>
    new NextRequest("http://localhost/api/studies/x/fixed-setup", {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const params = () => ({ params: Promise.resolve({ id: studyId }) });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    service = await import("./fixed-setup");
    const study = await prisma.study.create({
      data: {
        title: "Fixed set-up",
        researchQuestions: { create: [{ question: criteria.researchQuestions[0], order: 0 }] },
        parameters: {
          create: {
            inclusionCriteria: { create: [{ criterion: criteria.inclusionCriteria[0], order: 0 }] },
          },
        },
      },
    });
    studyId = study.id;
    otherStudy = (await prisma.study.create({ data: { title: "Another study" } })).id;
    await addRun("pilot", "2027-01-04T09:00:00Z", {
      criteria: { ...criteria, inclusionCriteria: ["I1: The paper plans."] },
    });
    await addRun("main", "2027-01-05T10:00:00Z");
    await addRun("fullText", "2027-01-06T10:00:00Z", { stage: "FULL_TEXT", trigger: "full_text" });
    await addRun("unknown", "2027-01-06T11:00:00Z", { config: undefined });
    await addRun("elsewhere", "2027-01-06T11:00:00Z", {}, otherStudy);
    // The python service answers with the set-up of the calibration, unless a test says otherwise
    vi.stubGlobal("fetch", async () => Response.json(live()));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: { in: [studyId, otherStudy] } } });
    await prisma.$disconnect();
  });

  it("has nothing to compare with before a set-up is fixed", async () => {
    expect(await service.setupCheckNow(studyId, criteria, live())).toBeNull();
    const { GET } = await route();
    expect(await (await GET(ask("GET"), params())).json()).toMatchObject({
      fixed: null,
      earlier: [],
      now: null,
    });
  });

  it("fixes only the set-up of a title and abstract screening of the study that is on record", async () => {
    const { POST } = await route();
    const refused = async (body: unknown) => {
      const response = await POST(ask("POST", body), params());
      return [response.status, (await response.json()).error];
    };
    expect(await refused({})).toEqual([
      400,
      "runId names the run to fix, or fixId the set-up of another study to take over",
    ]);
    expect((await refused({ runId: runs.elsewhere }))[0]).toBe(404);
    expect(await refused({ runId: runs.fullText })).toEqual([
      409,
      "Only the set-up of a screening of titles and abstracts can be fixed.",
    ]);
    expect((await refused({ runId: runs.unknown }))[1]).toContain("is not on record");
    expect(await prisma.fixedSetup.count({ where: { studyId } })).toBe(0);
  });

  it("stores the set-up of the run as it was recorded, with the versions that answered", async () => {
    const { POST, GET } = await route();
    const response = await POST(
      ask("POST", { runId: runs.main, note: "  main run of the calibration " }),
      params(),
    );
    expect(response.status).toBe(201);
    const { fixed } = await response.json();
    expect(fixed).toMatchObject({
      runId: runs.main,
      runStartedAt: "2027-01-05T10:00:00.000Z",
      note: "main run of the calibration",
      liftedAt: null,
      criteria,
    });
    const stored = await prisma.fixedSetup.findUniqueOrThrow({ where: { id: fixed.id } });
    expect(stored.config).toEqual(config());
    expect(stored.served).toEqual({ "openai:gpt-6.1-terra": ["gpt-6.1-terra-2026-11-20"] });

    // A run started now, with the same models and criteria, would screen the same way
    const overview = await (await GET(ask("GET"), params())).json();
    expect(overview.fixed.id).toBe(fixed.id);
    expect(overview.now).toMatchObject({ fixId: fixed.id, differences: [] });
  });

  it("says what a run started now would do otherwise", async () => {
    const cheaper = await service.setupCheckNow(studyId, criteria, live("gpt-6-luna"));
    expect(cheaper?.differences).toEqual([
      { what: "Model of OpenAI", fixed: "gpt-6.1-terra", here: "gpt-6-luna" },
    ]);
    // The criteria of the study as they are saved now count, not those of some run
    await prisma.inclusionCriterion.updateMany({
      where: { parameters: { studyId } },
      data: { criterion: "I1: The paper plans over many steps." },
    });
    const { GET } = await route();
    const { now } = await (await GET(ask("GET"), params())).json();
    expect(now.differences).toEqual([
      {
        what: "Criterion I1",
        fixed: "\u201cI1: The paper plans over a long horizon.\u201d",
        here: "\u201cI1: The paper plans over many steps.\u201d",
      },
    ]);
    // Without the python service the set-up of a run is not known
    const silent = await service.setupCheckNow(studyId, criteria, null);
    expect(silent?.differences.map((d) => d.what)).toEqual(["Set-up"]);
    await prisma.inclusionCriterion.updateMany({
      where: { parameters: { studyId } },
      data: { criterion: criteria.inclusionCriteria[0] },
    });
  });

  it("marks every run of the study, also those from before", async () => {
    await addRun("update", "2027-02-01T09:00:00Z", {
      config: config("gpt-6-luna"),
      usage: [{ provider: "openai", model: "gpt-6-luna", calls: 9, served: ["gpt-6-luna-1"] }],
    });
    await addRun("moved", "2027-02-02T09:00:00Z", {
      usage: [
        {
          provider: "openai",
          model: "gpt-6.1-terra",
          calls: 9,
          served: ["gpt-6.1-terra-2027-02-01"],
        },
      ],
    });
    const { GET } = await import("@/app/api/studies/[id]/screening-runs/route");
    const response = await GET(new NextRequest("http://localhost/runs"), params());
    const body = await response.json();
    const state = (name: string) =>
      body.runs.find((r: { id: string }) => r.id === runs[name]).setup;

    expect(body.fixedSetup).toMatchObject({
      runId: runs.main,
      note: "main run of the calibration",
    });
    expect(state("main")).toMatchObject({ state: "fixed", differences: [] });
    expect(state("pilot")).toMatchObject({
      state: "differs",
      differences: [{ what: "Criterion I1" }],
    });
    expect(state("update")).toMatchObject({
      state: "differs",
      differences: [{ what: "Model of OpenAI", here: "gpt-6-luna" }],
    });
    expect(state("moved")).toMatchObject({
      state: "same",
      versions: [{ fixed: "gpt-6.1-terra-2026-11-20", here: "gpt-6.1-terra-2027-02-01" }],
    });
    expect(state("fullText")).toBeNull();
  });

  it("lets another study take the set-up over, and compares that study's own criteria with it", async () => {
    const { POST, GET } = await route();
    const other = { params: Promise.resolve({ id: otherStudy }) };
    // The study of the update has nothing fixed, and sees what the calibration fixed
    let overview = await (await GET(ask("GET"), other)).json();
    expect(overview.fixed).toBeNull();
    // (Other tests may have fixed a set-up in studies of their own in the same database)
    const offered = overview.elsewhere.find((e: { study: string }) => e.study === "Fixed set-up");
    expect(offered).toMatchObject({
      models: ["gpt-6.1-terra", "gemini-3.8-flash"],
      promptFingerprint: "d1e8fc5f1057",
    });
    const taken = await POST(ask("POST", { fixId: offered.fixId }), other);
    expect(taken.status).toBe(201);
    expect((await taken.json()).fixed).toMatchObject({
      runId: null,
      runStartedAt: null,
      takenFrom: "Fixed set-up",
      note: "main run of the calibration",
      criteria,
    });
    const stored = await prisma.fixedSetup.findFirstOrThrow({ where: { studyId: otherStudy } });
    expect(stored.served).toEqual({ "openai:gpt-6.1-terra": ["gpt-6.1-terra-2026-11-20"] });

    // That study has no criteria yet: a screening there would not be the same
    overview = await (await GET(ask("GET"), other)).json();
    expect(overview.elsewhere).toEqual([]);
    expect(overview.now.differences.map((d: { what: string }) => d.what)).toEqual([
      "Research questions",
      "Research question 1",
      "Inclusion criteria",
      "Criterion I1",
    ]);
    // With the criteria of the calibration typed in, word for word, it is
    await prisma.study.update({
      where: { id: otherStudy },
      data: {
        researchQuestions: { create: [{ question: criteria.researchQuestions[0], order: 0 }] },
        parameters: {
          create: {
            inclusionCriteria: { create: [{ criterion: criteria.inclusionCriteria[0], order: 0 }] },
          },
        },
      },
    });
    overview = await (await GET(ask("GET"), other)).json();
    expect(overview.now.differences).toEqual([]);
    // Its runs are compared with what was taken over; none of them is the fixed run itself
    const { GET: runsOf } = await import("@/app/api/studies/[id]/screening-runs/route");
    const body = await (await runsOf(new NextRequest("http://localhost/runs"), other)).json();
    expect(body.runs.map((r: { setup: { state: string } }) => r.setup.state)).toEqual(["same"]);

    // A third study is offered that set-up once, under the name of the study that fixed it
    const third = await prisma.study.create({ data: { title: "A third study" } });
    const seen = await service.fixedElsewhere(third.id);
    expect(seen.filter((e) => e.study === "Fixed set-up")).toHaveLength(1);
    expect(seen.find((e) => e.study === "Fixed set-up")?.fixId).toBe(offered.fixId);
    await prisma.study.delete({ where: { id: third.id } });

    // What is not fixed anywhere cannot be taken, nor a study's own fix
    const own = await POST(ask("POST", { fixId: stored.id }), other);
    expect(own.status).toBe(404);
    expect((await POST(ask("POST", { fixId: "nothing" }), other)).status).toBe(404);
    await prisma.fixedSetup.deleteMany({ where: { studyId: otherStudy } });
  });

  it("keeps an earlier fix on record when another run is fixed, or the fix is lifted", async () => {
    const { POST, DELETE, GET } = await route();
    const again = await POST(ask("POST", { runId: runs.update }), params());
    const second = (await again.json()).fixed;
    let overview = await (await GET(ask("GET"), params())).json();
    expect(overview.fixed.id).toBe(second.id);
    expect(overview.earlier).toHaveLength(1);
    expect(overview.earlier[0]).toMatchObject({ runId: runs.main });
    expect(overview.earlier[0].liftedAt).not.toBeNull();
    // With the cheaper model fixed, the model of the calibration is now what differs
    expect(overview.now.differences).toEqual([
      { what: "Model of OpenAI", fixed: "gpt-6-luna", here: "gpt-6.1-terra" },
    ]);

    expect((await DELETE(ask("DELETE"), params())).status).toBe(200);
    overview = await (await GET(ask("GET"), params())).json();
    expect(overview).toMatchObject({ fixed: null, now: null });
    expect(overview.earlier).toHaveLength(2);
    const nothing = await DELETE(ask("DELETE"), params());
    expect([nothing.status, (await nothing.json()).error]).toEqual([
      409,
      "No set-up is fixed for this study.",
    ]);
    expect(await service.setupCheckNow(studyId, criteria, live())).toBeNull();
  });
});
