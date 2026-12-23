import { describe, it, expect } from "vitest";
import {
  differenceInWords,
  fixFor,
  fixInForce,
  runSetup,
  servedVersions,
  setupDifferences,
  versionDifferences,
  type Setup,
  type SetupFix,
} from "./fixed-setup";

const calibrated = (): Setup => ({
  config: {
    mode: "per_criterion",
    voting: true,
    promptFingerprint: "d1e8fc5f1057",
    testMode: false,
    models: [
      { provider: "openai", model: "gpt-6.1-terra", temperature: null },
      { provider: "claude", model: "claude-haiku-5-5", temperature: null },
      { provider: "gemini", model: "gemini-3.8-flash", temperature: null, thinking_level: "low" },
    ],
  },
  criteria: {
    researchQuestions: ["How do agents plan long tasks?"],
    inclusionCriteria: ["I1: The paper plans over a long horizon.", "I2: It has a symbolic part."],
    exclusionCriteria: ["E1: The paper is a secondary study."],
  },
});
const changed = (change: (setup: Required<Setup>) => void): Setup => {
  const setup = JSON.parse(JSON.stringify(calibrated())) as Required<Setup>;
  change(setup);
  return setup;
};
const words = (here: Setup) => setupDifferences(calibrated(), here).map(differenceInWords);

describe("what a run does otherwise than the fixed set-up", () => {
  it("is nothing when it screens the same way, whatever the prices or the order of the models", () => {
    expect(setupDifferences(calibrated(), calibrated())).toEqual([]);
    const reordered = changed((s) => {
      s.config!.models!.reverse();
      (s.config as Record<string, unknown>).pricesAsOf = "2027-02-01";
      (s.config!.models![0] as unknown as Record<string, unknown>).price = { input: 9, output: 9 };
    });
    expect(setupDifferences(calibrated(), reordered)).toEqual([]);
  });

  it("names a cheaper model that a line in .env brought in", () => {
    expect(words(changed((s) => (s.config!.models![0].model = "gpt-6-luna")))).toEqual([
      "Model of OpenAI: gpt-6-luna (fixed: gpt-6.1-terra)",
    ]);
  });

  it("names a setting of a model that was changed", () => {
    expect(
      words(
        changed((s) => {
          s.config!.models![0].reasoning_effort = "low";
          s.config!.models![2].thinking_level = "medium";
        }),
      ),
    ).toEqual([
      "Reasoning effort of gpt-6.1-terra: low (fixed: the model's default)",
      "Thinking level of gemini-3.8-flash: medium (fixed: low)",
    ]);
  });

  it("names a provider that is missing or new, and one model deciding alone", () => {
    expect(
      words(
        changed((s) => {
          s.config!.models = s.config!.models!.slice(0, 1);
          s.config!.voting = false;
        }),
      ),
    ).toEqual([
      "Model of Anthropic: none: it does not answer (fixed: claude-haiku-5-5)",
      "Model of Google: none: it does not answer (fixed: gemini-3.8-flash (thinking level low))",
      "Decision: one model alone (fixed: the majority of the models)",
    ]);
  });

  it("names all criteria in one call, and prompts with another wording", () => {
    expect(
      words(
        changed((s) => {
          s.config!.mode = "all_criteria";
          s.config!.promptFingerprint = "aaaaaaaaaaaa";
        }),
      ),
    ).toEqual([
      "Calls: all criteria in one call (fixed: one call per criterion)",
      "Prompts of the tool: wording aaaaaaaaaaaa (fixed: wording d1e8fc5f1057)",
    ]);
  });

  it("names made-up models", () => {
    expect(
      words(
        changed((s) => {
          s.config!.testMode = true;
          s.config!.models = [{ provider: "fake", model: "fake", temperature: null }];
        }),
      ),
    ).toEqual([
      "Models: made up (test mode) (fixed: real)",
      "Model of OpenAI: none: it does not answer (fixed: gpt-6.1-terra)",
      "Model of Anthropic: none: it does not answer (fixed: claude-haiku-5-5)",
      "Model of Google: none: it does not answer (fixed: gemini-3.8-flash (thinking level low))",
      "Model of the made-up provider: fake (fixed: none: it does not answer)",
    ]);
  });

  it("names a criterion with another wording, by the name the results use", () => {
    expect(
      words(changed((s) => (s.criteria!.inclusionCriteria![1] = "I2: It has a symbolic planner."))),
    ).toEqual([
      "Criterion I2: \u201cI2: It has a symbolic planner.\u201d (fixed: \u201cI2: It has a symbolic part.\u201d)",
    ]);
    // A blank more is another text for the models
    expect(words(changed((s) => (s.criteria!.exclusionCriteria![0] += " ")))).toHaveLength(1);
  });

  it("names a criterion or a research question more or less", () => {
    expect(
      words(
        changed((s) => {
          s.criteria!.exclusionCriteria!.push("The paper is an editorial.");
          s.criteria!.researchQuestions = [];
        }),
      ),
    ).toEqual([
      "Research questions: 0 (fixed: 1)",
      "Research question 1: not there (fixed: \u201cHow do agents plan long tasks?\u201d)",
      "Exclusion criteria: 2 (fixed: 1)",
      "Criterion E2: \u201cThe paper is an editorial.\u201d (fixed: not there)",
    ]);
  });

  it("says so when the set-up of a run is not known", () => {
    expect(words({ config: null, criteria: calibrated().criteria })).toEqual([
      "Set-up: not known: the python service did not answer (fixed: on record)",
    ]);
  });

  it("cuts a long wording short", () => {
    const long = "A".repeat(400);
    const [difference] = setupDifferences(
      calibrated(),
      changed((s) => (s.criteria!.inclusionCriteria![0] = long)),
    );
    expect(difference.here).toHaveLength(202);
    expect(difference.here.endsWith("…\u201d")).toBe(true);
  });
});

describe("the model versions that answered", () => {
  const usage = (served: Record<string, string[]>) =>
    Object.entries(served).map(([key, versions]) => ({
      provider: key.split(":")[0],
      model: key.split(":")[1],
      calls: 3,
      served: versions,
    }));
  const fixed = servedVersions(
    usage({
      "openai:gpt-6.1-terra": ["gpt-6.1-terra-2026-11-20"],
      "gemini:gemini-3.8-flash": ["gemini-3.8-flash-001", "gemini-3.8-flash-002"],
      "claude:claude-haiku-5-5": [],
    }),
  );

  it("are read from a run's usage, by provider and model", () => {
    expect(fixed).toEqual({
      "openai:gpt-6.1-terra": ["gpt-6.1-terra-2026-11-20"],
      "gemini:gemini-3.8-flash": ["gemini-3.8-flash-001", "gemini-3.8-flash-002"],
    });
    expect(servedVersions(null)).toEqual({});
    expect(servedVersions([{ provider: "openai" }, "odd", null])).toEqual({});
  });

  it("differ when a provider answered with a version the fixed run never had", () => {
    const later = servedVersions(
      usage({
        "openai:gpt-6.1-terra": ["gpt-6.1-terra-2027-02-01"],
        // One of the two the fixed run had: nothing new
        "gemini:gemini-3.8-flash": ["gemini-3.8-flash-002"],
        // The fixed run does not know which version answered for this one
        "claude:claude-haiku-5-5": ["claude-haiku-5-5-20261001"],
      }),
    );
    expect(versionDifferences(fixed, later).map(differenceInWords)).toEqual([
      "Version of gpt-6.1-terra that answered: gpt-6.1-terra-2027-02-01 (fixed: gpt-6.1-terra-2026-11-20)",
    ]);
    expect(versionDifferences(fixed, fixed)).toEqual([]);
    expect(versionDifferences(null, later)).toEqual([]);
  });
});

describe("the fix a run is compared with", () => {
  const fix = (id: string, at: string, more: Partial<SetupFix> = {}): SetupFix => ({
    id,
    runId: null,
    ...calibrated(),
    served: null,
    createdAt: new Date(at),
    liftedAt: null,
    ...more,
  });
  const run = (id: string, at: string, setup: Setup = calibrated(), usage: unknown = null) => ({
    id,
    startedAt: new Date(at),
    ...setup,
    usage,
  });

  it("is the one in force when it started", () => {
    const fixes = [
      fix("first", "2027-01-05T10:00:00Z", { liftedAt: new Date("2027-02-01T10:00:00Z") }),
      fix("second", "2027-02-01T10:00:00Z"),
    ];
    expect(fixFor(fixes, run("r", "2027-01-20T09:00:00Z"))?.id).toBe("first");
    expect(fixFor(fixes, run("r", "2027-02-10T09:00:00Z"))?.id).toBe("second");
    expect(fixInForce(fixes)?.id).toBe("second");
  });

  it("is the next one for a run from before, which led up to it", () => {
    const fixes = [fix("first", "2027-01-05T10:00:00Z"), fix("second", "2027-02-01T10:00:00Z")];
    expect(fixFor(fixes, run("pilot", "2027-01-04T09:00:00Z"))?.id).toBe("first");
  });

  it("is none where nothing was fixed, or the fix was lifted and none followed", () => {
    expect(fixFor([], run("r", "2027-01-20T09:00:00Z"))).toBeNull();
    const lifted = [
      fix("first", "2027-01-05T10:00:00Z", { liftedAt: new Date("2027-01-06T10:00:00Z") }),
    ];
    expect(fixFor(lifted, run("r", "2027-01-20T09:00:00Z"))).toBeNull();
    expect(fixInForce(lifted)).toBeNull();
  });

  it("marks the run whose set-up was fixed, and the others as the same or as different", () => {
    const fixes = [
      fix("f", "2027-01-05T12:00:00Z", {
        runId: "main",
        served: { "openai:gpt-6.1-terra": ["gpt-6.1-terra-2026-11-20"] },
      }),
    ];
    expect(runSetup(fixes, run("main", "2027-01-05T10:00:00Z"))).toMatchObject({
      fixId: "f",
      fixedAt: "2027-01-05T12:00:00.000Z",
      state: "fixed",
      differences: [],
    });
    expect(runSetup(fixes, run("stability", "2027-01-05T13:00:00Z"))?.state).toBe("same");
    const cheaper = changed((s) => (s.config!.models![0].model = "gpt-6-luna"));
    expect(runSetup(fixes, run("update", "2027-02-01T09:00:00Z", cheaper))).toMatchObject({
      state: "differs",
      differences: [{ what: "Model of OpenAI", fixed: "gpt-6.1-terra", here: "gpt-6-luna" }],
    });
    // The same set-up, but the provider answered with a newer version of the model
    const moved = [
      { provider: "openai", model: "gpt-6.1-terra", served: ["gpt-6.1-terra-2027-02-01"] },
    ];
    expect(
      runSetup(fixes, run("update", "2027-02-01T09:00:00Z", calibrated(), moved)),
    ).toMatchObject({
      state: "same",
      versions: [{ fixed: "gpt-6.1-terra-2026-11-20", here: "gpt-6.1-terra-2027-02-01" }],
    });
    expect(runSetup([], run("r", "2027-01-05T10:00:00Z"))).toBeNull();
  });
});
