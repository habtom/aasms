// @vitest-environment node
import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { STUDY_TABLES, columns, dmmfModel, foreignKeys } from "./tables";

const order = STUDY_TABLES.map((t) => t.model as string);

describe("the tables of a study", () => {
  it("lists every model of the schema once, so an export leaves nothing out", () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name).sort();
    expect([...order].sort()).toEqual(models);
    expect(new Set(order).size).toBe(order.length);
  });

  it("puts every record after the records it points to", () => {
    for (const [i, model] of order.entries()) {
      for (const { column, target } of foreignKeys(model)) {
        expect(order.indexOf(target), `${model}.${column} -> ${target}`).toBeLessThan(i);
      }
    }
  });

  it("finds a study's rows through fields the schema has, down to the study", () => {
    const check = (model: string, where: Record<string, unknown>): void => {
      for (const [key, value] of Object.entries(where)) {
        const field = dmmfModel(model).fields.find((f) => f.name === key);
        expect(field, `${model}.${key}`).toBeDefined();
        if (value && typeof value === "object") {
          expect(field!.kind).toBe("object");
          check(field!.type, value as Record<string, unknown>);
        } else {
          expect(["id", "studyId"]).toContain(key);
          expect(columns(model).some((c) => c.name === key)).toBe(true);
        }
      }
    };
    for (const table of STUDY_TABLES) check(table.model, table.where("study-1"));
  });
});
