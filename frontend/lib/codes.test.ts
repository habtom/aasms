import { describe, it, expect } from "vitest";
import { codeKey, commonSpelling } from "./codes";

describe("codeKey", () => {
  it("takes spellings of the same words for one code", () => {
    expect(codeKey("Long-Horizon Planning")).toBe("long horizon planning");
    expect(codeKey(" long\u2011horizon   planning. ")).toBe("long horizon planning");
    expect(codeKey("Na\u00efve Bayes")).toBe("naive bayes");
    expect(codeKey("plan/act")).toBe(codeKey("Plan act"));
  });

  it("keeps what tells codes apart", () => {
    expect(codeKey("A*")).not.toBe(codeKey("B*"));
    expect(codeKey("C++")).not.toBe(codeKey("C"));
    expect(codeKey("PDDL 2.1")).toBe("pddl 2.1");
    expect(codeKey("LLM")).not.toBe(codeKey("LLMs"));
  });
});

describe("commonSpelling", () => {
  it("shows the spelling most papers use", () => {
    expect(commonSpelling(["llm", "LLM", "LLM"])).toBe("LLM");
    expect(commonSpelling(["behaviour tree", "Behaviour tree"])).toBe("behaviour tree");
  });
});
