import { readFileSync } from "fs";
import path from "path";
import { describe, it, expect } from "vitest";
import { CONDITIONS, researchType, RULES, type Conditions } from "./research-type";

const answers = (...yes: string[]): Conditions =>
  Object.fromEntries(CONDITIONS.map((c) => [c.key, yes.includes(c.key)]));

describe("researchType", () => {
  it("follows the decision table", () => {
    expect(researchType(answers("practice", "empirical")).type).toBe("evaluation");
    expect(researchType(answers("novel", "empirical")).type).toBe("validation");
    expect(researchType(answers("novel")).type).toBe("solution");
    expect(researchType(answers("practice", "experience")).type).toBe("experience");
    expect(researchType(answers("framework")).type).toBe("philosophical");
    expect(researchType(answers("opinion")).type).toBe("opinion");
    expect(researchType(answers("opinion", "empirical"))).toEqual({ type: null, possible: [] });
  });

  it("names the types that open conditions decide between", () => {
    expect(researchType({ ...answers("empirical"), practice: null })).toEqual({
      type: null,
      possible: ["evaluation", "validation"],
    });
    expect(researchType({}).possible).toHaveLength(6);
  });

  it("has the same rules as the python service", () => {
    const python = readFileSync(
      path.join(process.cwd(), "../python-service/src/services/research_type.py"),
      "utf8",
    );
    const table = python.slice(python.indexOf("RULES: "), python.indexOf("def research_type"));
    for (const [name, rule] of Object.entries(RULES)) {
      const block = table.slice(table.indexOf(`"${name}": {`)).split("}", 1)[0];
      const values = [...block.matchAll(/"(\w+)": (True|False)/g)].map(([, key, value]) => [
        key,
        value === "True",
      ]);
      expect(Object.fromEntries(values), name).toEqual(rule);
    }
  });
});
