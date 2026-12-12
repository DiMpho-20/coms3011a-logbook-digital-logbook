import { describe, it, expect } from "vitest";
import type { GradeAssessment, GradeModule, GradeScenario } from "@logbook/shared";
import {
  compareScenarios,
  defaultExamId,
  evaluateScenario,
  hypotheticalOf,
  requiredAcrossTargets,
  sameDraft,
  spread,
} from "../gradeScenarios";

// ── Builders ─────────────────────────────────────────────────────────────

const assessment = (id: string, weight: number, over: Partial<GradeAssessment> = {}): GradeAssessment => ({
  id,
  moduleId: "m",
  name: id,
  section: null,
  weight,
  markObtained: null,
  markMax: null,
  markPercent: null,
  missed: false,
  date: null,
  dateKind: null,
  category: null,
  remind: true,
  position: 0,
  createdAt: "",
  updatedAt: "",
  ...over,
});

const module = (assessments: GradeAssessment[], over: Partial<GradeModule> = {}): GradeModule => ({
  id: "m",
  code: "COMS3011A",
  name: "Software Design",
  academicYear: 2026,
  type: "SEMESTER",
  semester: 1,
  semester1Weight: null,
  targetMark: null,
  createdAt: "",
  updatedAt: "",
  assessments,
  ...over,
});

/** 20 points secured (a test at 100% worth 20), a 30% project and a 50% exam to come. */
const sample = () =>
  module([
    assessment("Test", 20, { markPercent: 100 }),
    assessment("Project", 30),
    assessment("Exam", 50, { category: "EXAM" }),
  ]);

const scenario = (id: string, allMark: number | null, marks: Record<string, number> = {}): GradeScenario => ({
  id,
  moduleId: "m",
  name: id,
  allMark,
  marks,
  createdAt: "",
  updatedAt: "",
});

// ── evaluateScenario ─────────────────────────────────────────────────────

describe("evaluateScenario", () => {
  it("projects the final mark from one mark for everything left", () => {
    const r = evaluateScenario(sample(), { allMark: 60, marks: {} }, null);
    expect(r.finalMark).toBeCloseTo(68); // 20 + 0.8 * 60
    expect(r.unfilledWeight).toBe(0);
  });

  it("lets a mark for a particular assessment override the general one", () => {
    const r = evaluateScenario(sample(), { allMark: 60, marks: { Exam: 90 } }, null);
    expect(r.finalMark).toBeCloseTo(20 + 18 + 45); // test + project at 60 + exam at 90
  });

  it("has no final mark while something remaining has no mark", () => {
    const r = evaluateScenario(sample(), { allMark: null, marks: { Exam: 90 } }, null);
    expect(r.finalMark).toBeNull();
    expect(r.unfilledWeight).toBeCloseTo(30); // the project
  });

  it("is UNKNOWN without a target, MEETS at or above it, BELOW under it", () => {
    expect(evaluateScenario(sample(), { allMark: 60, marks: {} }, null).outcome).toBe("UNKNOWN");
    expect(evaluateScenario(sample(), { allMark: 60, marks: {} }, 68).outcome).toBe("MEETS"); // exactly on it
    expect(evaluateScenario(sample(), { allMark: 60, marks: {} }, 60).outcome).toBe("MEETS");
    expect(evaluateScenario(sample(), { allMark: 60, marks: {} }, 70).outcome).toBe("BELOW");
  });

  it("reports the margin against the target", () => {
    expect(evaluateScenario(sample(), { allMark: 60, marks: {} }, 60).margin).toBeCloseTo(8);
    expect(evaluateScenario(sample(), { allMark: 60, marks: {} }, 75).margin).toBeCloseTo(-7);
  });

  it("is UNKNOWN when there is no projection to compare", () => {
    const r = evaluateScenario(sample(), { allMark: null, marks: {} }, 60);
    expect(r.outcome).toBe("UNKNOWN");
    expect(r.margin).toBeNull();
  });

  it("never lets a scenario override a recorded mark", () => {
    const r = evaluateScenario(sample(), { allMark: 0, marks: { Test: 0 } }, null);
    expect(r.finalMark).toBeCloseTo(20); // the real 100% on the Test stands
  });

  it("counts marks that no longer apply because the assessment has been marked since", () => {
    const r = evaluateScenario(sample(), { allMark: 50, marks: { Test: 10, Exam: 80 } }, null);
    expect(r.ignoredMarks).toBe(1);
  });

  it("counts marks for assessments that have since been deleted", () => {
    expect(evaluateScenario(sample(), { allMark: 50, marks: { Gone: 10 } }, null).ignoredMarks).toBe(1);
  });

  it("projects nothing while the module's set-up is invalid", () => {
    const bad = module([assessment("A", 30, { markPercent: 50 }), assessment("B", 30)]);
    const r = evaluateScenario(bad, { allMark: 60, marks: {} }, 50);
    expect(r.finalMark).toBeNull();
    expect(r.outcome).toBe("UNKNOWN");
  });

  it("uses the semester weighting for a full-year module", () => {
    const year = module(
      [
        assessment("S1", 100, { section: 1, markPercent: 70 }),
        assessment("S2", 100, { section: 2 }),
      ],
      { type: "FULL_YEAR", semester: null, semester1Weight: 60 }
    );
    expect(evaluateScenario(year, { allMark: 50, marks: {} }, null).finalMark).toBeCloseTo(42 + 20);
  });
});

// ── compareScenarios ─────────────────────────────────────────────────────

describe("compareScenarios", () => {
  const set = [scenario("Cautious", 50), scenario("Strong", 80), scenario("Partial", null, { Exam: 70 })];

  it("evaluates every scenario against the same target, in the order given", () => {
    const rows = compareScenarios(sample(), set, 65);
    expect(rows.map((r) => r.scenario.id)).toEqual(["Cautious", "Strong", "Partial"]);
    expect(rows[0].result.finalMark).toBeCloseTo(60);
    expect(rows[0].result.outcome).toBe("BELOW");
    expect(rows[1].result.finalMark).toBeCloseTo(84);
    expect(rows[1].result.outcome).toBe("MEETS");
  });

  it("marks an incomplete scenario as having no final mark rather than a low one", () => {
    const partial = compareScenarios(sample(), set, 65)[2].result;
    expect(partial.finalMark).toBeNull();
    expect(partial.outcome).toBe("UNKNOWN");
  });

  it("returns nothing for no scenarios", () => {
    expect(compareScenarios(sample(), [], 65)).toEqual([]);
  });

  it("doesn't change the module or the scenarios", () => {
    const m = sample();
    const before = JSON.stringify([m, set]);
    compareScenarios(m, set, 65);
    expect(JSON.stringify([m, set])).toBe(before);
  });
});

describe("spread", () => {
  it("gives the best and worst projected marks among scenarios that have one", () => {
    const rows = compareScenarios(sample(), [scenario("a", 50), scenario("b", 80), scenario("c", null)], null);
    const s = spread(rows)!;
    expect(s.best).toBeCloseTo(84);
    expect(s.worst).toBeCloseTo(60);
  });

  it("is null when no scenario has a projection", () => {
    expect(spread([])).toBeNull();
    expect(spread(compareScenarios(sample(), [scenario("c", null)], null))).toBeNull();
  });
});

// ── requiredAcrossTargets ────────────────────────────────────────────────

describe("requiredAcrossTargets", () => {
  it("compares the mark needed on the exam across several targets, lowest target first", () => {
    const rows = requiredAcrossTargets(sample(), "Exam", [70, 50, 60, 50], { allMark: 60, marks: {} });
    expect(rows.map((r) => r.target)).toEqual([50, 60, 70]); // sorted, duplicates dropped
    // secured 20 + project at 60 = 38; the exam is worth 50.
    expect(rows[0].result.required).toBeCloseTo(24);
    expect(rows[1].result.required).toBeCloseTo(44);
    expect(rows[2].result.required).toBeCloseTo(64);
  });

  it("asks for more on the exam the higher the target", () => {
    const rows = requiredAcrossTargets(sample(), "Exam", [50, 60, 70, 75], { allMark: 60, marks: {} });
    const required = rows.map((r) => r.result.required!);
    expect([...required].sort((x, y) => x - y)).toEqual(required);
  });

  it("flags targets that are out of reach or already met", () => {
    const rows = requiredAcrossTargets(sample(), "Exam", [30, 95], { allMark: 60, marks: {} });
    expect(rows[0].result.status).toBe("ALREADY_SECURED");
    expect(rows[1].result.status).toBe("NOT_REACHABLE");
  });

  it("takes the other remaining work from the draft", () => {
    const high = requiredAcrossTargets(sample(), "Exam", [70], { allMark: 100, marks: {} })[0].result.required!;
    const low = requiredAcrossTargets(sample(), "Exam", [70], { allMark: 0, marks: {} })[0].result.required!;
    expect(low).toBeGreaterThan(high);
  });

  it("says the others are unset rather than guessing", () => {
    const rows = requiredAcrossTargets(sample(), "Exam", [60], { allMark: null, marks: {} });
    expect(rows[0].result.status).toBe("OTHERS_UNSET");
  });
});

// ── defaultExamId ────────────────────────────────────────────────────────

describe("defaultExamId", () => {
  it("prefers a remaining assessment typed as an exam", () => {
    const m = module([assessment("Big project", 60), assessment("Final", 40, { category: "EXAM" })]);
    expect(defaultExamId(m)).toBe("Final");
  });

  it("otherwise takes the remaining assessment worth the most", () => {
    const m = module([assessment("Quiz", 20), assessment("Project", 50), assessment("Test", 30)]);
    expect(defaultExamId(m)).toBe("Project");
  });

  it("skips assessments that are already marked", () => {
    const m = module([assessment("Exam", 60, { category: "EXAM", markPercent: 50 }), assessment("Quiz", 40)]);
    expect(defaultExamId(m)).toBe("Quiz");
  });

  it("is null when everything is marked, or the set-up is invalid", () => {
    expect(defaultExamId(module([assessment("A", 100, { markPercent: 50 })]))).toBeNull();
    expect(defaultExamId(module([assessment("A", 40)]))).toBeNull();
    expect(defaultExamId(module([]))).toBeNull();
  });
});

// ── helpers ──────────────────────────────────────────────────────────────

describe("sameDraft and hypotheticalOf", () => {
  it("compares drafts by value, whatever the order of the marks", () => {
    expect(sameDraft({ allMark: 50, marks: { a: 1, b: 2 } }, { allMark: 50, marks: { b: 2, a: 1 } })).toBe(true);
    expect(sameDraft({ allMark: 50, marks: {} }, { allMark: 60, marks: {} })).toBe(false);
    expect(sameDraft({ allMark: null, marks: {} }, { allMark: 0, marks: {} })).toBe(false);
    expect(sameDraft({ allMark: 50, marks: { a: 1 } }, { allMark: 50, marks: { a: 2 } })).toBe(false);
    expect(sameDraft({ allMark: 50, marks: { a: 1 } }, { allMark: 50, marks: {} })).toBe(false);
  });

  it("hands a draft to the engine in its own shape", () => {
    expect(hypotheticalOf({ allMark: 55, marks: { a: 70 } })).toEqual({ all: 55, byId: { a: 70 } });
  });
});
