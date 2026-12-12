import { describe, it, expect } from "vitest";
import type { AssessmentSection } from "@logbook/shared";
import { computeModule, formatRequired, requiredMarkOn, type GradeAssessmentInput, type GradeModuleInput } from "../grades";

// Feature B — "what mark do I need on this one assessment?". The function
// solves the engine's own projection backwards, so every case here is also
// checked the other way round: plug the answer in and the engine must land on
// the target.

const blank = { markObtained: null, markMax: null, markPercent: null, missed: false };
const a = (
  name: string,
  weight: number,
  mark: Partial<GradeAssessmentInput> = {},
  section: AssessmentSection | null = null
): GradeAssessmentInput => ({ id: name, name, section, weight, ...blank, ...mark });
const done = (name: string, weight: number, value: number, section: AssessmentSection | null = null) =>
  a(name, weight, { markPercent: value }, section);
const todo = (name: string, weight: number, section: AssessmentSection | null = null) => a(name, weight, {}, section);

const semester = (...assessments: GradeAssessmentInput[]): GradeModuleInput => ({ type: "SEMESTER", semester1Weight: null, assessments });
const fullYear = (s1: number | null, ...assessments: GradeAssessmentInput[]): GradeModuleInput => ({
  type: "FULL_YEAR",
  semester1Weight: s1,
  assessments,
});

/** 45 points secured, the 40% exam to come (the My Grades worked example). */
const coms = () => semester(done("Midterm", 40, 62.5), done("Tut 1", 10, 100), done("Tut 2", 10, 100), todo("Exam", 40));

/** What the engine says the final mark is if `id` gets `mark` and the rest is as `others` says. */
const finalWith = (module: GradeModuleInput, id: string, mark: number, others = {}) =>
  computeModule(module, { hypothetical: { ...others, byId: { ...(others as { byId?: object }).byId, [id]: mark } } }).projection?.finalMark ?? null;

describe("requiredMarkOn: a single remaining assessment", () => {
  it("works out the exam mark needed from what's secured", () => {
    const r = requiredMarkOn(coms(), "Exam", 60);
    expect(r.status).toBe("ACHIEVABLE");
    expect(r.required).toBeCloseTo(37.5); // (60 - 45) / 40
    expect(r.effectiveWeight).toBeCloseTo(40);
    expect(r.baseline).toBeCloseTo(45);
    expect(r.best).toBeCloseTo(85);
  });

  it("agrees with the engine: that mark on the exam gives exactly the target", () => {
    const r = requiredMarkOn(coms(), "Exam", 60);
    expect(finalWith(coms(), "Exam", r.required!)).toBeCloseTo(60);
  });

  it("needs exactly 100% when the target is the best possible", () => {
    const r = requiredMarkOn(coms(), "Exam", 85);
    expect(r.status).toBe("ACHIEVABLE");
    expect(r.required).toBeCloseTo(100);
  });

  it("is not reachable when even full marks fall short", () => {
    const r = requiredMarkOn(coms(), "Exam", 86);
    expect(r.status).toBe("NOT_REACHABLE");
    expect(r.required).toBeNull();
    expect(r.best).toBeCloseTo(85);
  });

  it("is already secured when 0% on the exam still meets the target", () => {
    expect(requiredMarkOn(coms(), "Exam", 45).status).toBe("ALREADY_SECURED");
    expect(requiredMarkOn(coms(), "Exam", 30).status).toBe("ALREADY_SECURED");
    expect(requiredMarkOn(coms(), "Exam", 30).required).toBeNull(); // never a negative requirement
  });

  it("treats a target of 0 as secured and 100 as unreachable here", () => {
    expect(requiredMarkOn(coms(), "Exam", 0).status).toBe("ALREADY_SECURED");
    expect(requiredMarkOn(coms(), "Exam", 100).status).toBe("NOT_REACHABLE");
  });

  it("rounds up for display so following the advice never leaves the student short", () => {
    const r = requiredMarkOn(semester(done("A", 70, 50), todo("B", 30)), "B", 60);
    expect(r.required).toBeCloseTo(83.3333, 3); // (60 - 35) / 30
    expect(formatRequired(r.required!)).toBe("83.4%");
  });
});

describe("requiredMarkOn: the rest of the remaining work", () => {
  const two = () => semester(done("Test", 20, 80), todo("Project", 30), todo("Exam", 50));

  it("won't guess when other remaining work has no assumed mark", () => {
    const r = requiredMarkOn(two(), "Exam", 70);
    expect(r.status).toBe("OTHERS_UNSET");
    expect(r.required).toBeNull();
  });

  it("uses one assumed mark for everything else", () => {
    // secured 16; Project at 60 gives 18; Exam must supply 70 - 34 = 36 of 50 points.
    const r = requiredMarkOn(two(), "Exam", 70, { all: 60 });
    expect(r.status).toBe("ACHIEVABLE");
    expect(r.baseline).toBeCloseTo(34);
    expect(r.required).toBeCloseTo(72);
  });

  it("uses a mark for a particular assessment over the general assumption", () => {
    const r = requiredMarkOn(two(), "Exam", 70, { all: 10, byId: { Project: 100 } });
    expect(r.baseline).toBeCloseTo(46); // 16 + 30
    expect(r.required).toBeCloseTo(48);
  });

  it("ignores any assumption given for the assessment itself", () => {
    const r = requiredMarkOn(two(), "Exam", 70, { all: 60, byId: { Exam: 99 } });
    expect(r.required).toBeCloseTo(72);
  });

  it("gets harder as the assumption for the others gets worse", () => {
    const need = (all: number) => requiredMarkOn(two(), "Exam", 70, { all }).required!;
    expect(need(40)).toBeGreaterThan(need(60));
    expect(need(60)).toBeGreaterThan(need(80));
  });

  it("clamps an out-of-range assumption, like the engine does", () => {
    expect(requiredMarkOn(two(), "Exam", 70, { all: 500 }).baseline).toBeCloseTo(requiredMarkOn(two(), "Exam", 70, { all: 100 }).baseline!);
  });
});

describe("requiredMarkOn: full-year modules", () => {
  // Semester 1 counts 60%: its 70% is worth 42 points. Semester 2 counts 40%, split 50/50: each assessment is 20 points.
  const year = () => fullYear(60, done("S1 Test", 100, 70, 1), todo("S2 Test", 50, 2), todo("S2 Exam", 50, 2));

  it("respects the semester weighting, not the weight within the semester", () => {
    const r = requiredMarkOn(year(), "S2 Exam", 60, { all: 50 });
    expect(r.effectiveWeight).toBeCloseTo(20); // 50% of 40%, not 50
    expect(r.baseline).toBeCloseTo(52); // 42 + 10
    expect(r.required).toBeCloseTo(40); // (60 - 52) / 20
  });

  it("agrees with the engine on a full-year module", () => {
    const r = requiredMarkOn(year(), "S2 Exam", 66, { all: 50 });
    expect(finalWith(year(), "S2 Exam", r.required!, { all: 50 })).toBeCloseTo(66);
  });

  it("can solve for a Semester 1 assessment while Semester 2 is assumed", () => {
    const module = fullYear(60, todo("S1 Exam", 100, 1), todo("S2 Test", 100, 2));
    const r = requiredMarkOn(module, "S1 Exam", 60, { all: 60 });
    expect(r.effectiveWeight).toBeCloseTo(60);
    expect(r.baseline).toBeCloseTo(24); // S2 at 60% of 40
    expect(r.required).toBeCloseTo(60);
  });

  it("covers a semester with no assessments yet through the general assumption", () => {
    const module = fullYear(50, todo("S1 Exam", 100, 1));
    expect(requiredMarkOn(module, "S1 Exam", 60).status).toBe("OTHERS_UNSET");
    const r = requiredMarkOn(module, "S1 Exam", 60, { all: 70 });
    expect(r.baseline).toBeCloseTo(35); // empty Semester 2 at 70% of 50
    expect(r.required).toBeCloseTo(50);
  });
});

describe("requiredMarkOn: when there is nothing to solve", () => {
  it("is not applicable to an assessment that is already marked", () => {
    expect(requiredMarkOn(coms(), "Midterm", 60).status).toBe("NOT_APPLICABLE");
  });

  it("is not applicable to a missed assessment", () => {
    const module = semester(a("Quiz", 50, { missed: true }), todo("Exam", 50));
    expect(requiredMarkOn(module, "Quiz", 60).status).toBe("NOT_APPLICABLE");
  });

  it("is not applicable to an assessment that doesn't exist", () => {
    expect(requiredMarkOn(coms(), "Nope", 60).status).toBe("NOT_APPLICABLE");
  });

  it("is unavailable while the set-up is invalid, never calculating on wrong weights", () => {
    const r = requiredMarkOn(semester(done("A", 30, 50), todo("B", 30)), "B", 60, { all: 50 });
    expect(r.status).toBe("UNAVAILABLE");
    expect(r.required).toBeNull();
  });

  it("is unavailable for a full-year module with no Semester 1 weighting", () => {
    expect(requiredMarkOn(fullYear(null, todo("A", 100, 1)), "A", 60, { all: 50 }).status).toBe("UNAVAILABLE");
  });

  it("is unavailable for a target that isn't a percentage", () => {
    for (const target of [-1, 100.5, NaN, Infinity]) {
      expect(requiredMarkOn(coms(), "Exam", target).status).toBe("UNAVAILABLE");
    }
  });

  it("can't close a gap with an assessment worth nothing", () => {
    const module = semester(done("A", 100, 50), todo("Bonus", 0));
    expect(requiredMarkOn(module, "Bonus", 60).status).toBe("NOT_REACHABLE");
    expect(requiredMarkOn(module, "Bonus", 50).status).toBe("ALREADY_SECURED");
  });

  it("never changes the module it is given", () => {
    const module = coms();
    const snapshot = JSON.stringify(module);
    requiredMarkOn(module, "Exam", 70, { all: 50 });
    expect(JSON.stringify(module)).toBe(snapshot);
  });
});

// ── Property check ───────────────────────────────────────────────────────

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe("requiredMarkOn: random modules", () => {
  const next = random(20261213);

  function randomModule(): { module: GradeModuleInput; chosen: string } {
    const count = 2 + Math.floor(next() * 5);
    const cuts = Array.from({ length: count - 1 }, () => next()).sort();
    const weights = [...cuts, 1].map((cut, i) => (cut - (i === 0 ? 0 : cuts[i - 1])) * 100);
    const fy = next() < 0.4;
    const s1 = Math.round(10 + next() * 80);
    const items = weights.map((weight, i) => {
      const section = fy ? ((i % 2) + 1 as AssessmentSection) : null;
      return { name: `A${i}`, weight, section };
    });
    // Within a section the weights must total 100, so normalise per section.
    const totals = new Map<number | null, number>();
    for (const item of items) totals.set(item.section, (totals.get(item.section) ?? 0) + item.weight);
    const assessments = items.map((item) => {
      const weight = (item.weight / totals.get(item.section)!) * 100;
      const marked = next() < 0.5;
      return a(item.name, weight, marked ? { markPercent: Math.round(next() * 10000) / 100 } : {}, item.section);
    });
    // Make sure at least one assessment is left to solve for.
    const chosen = assessments.find((x) => x.markPercent === null) ?? assessments[0];
    chosen.markPercent = null;
    return { module: fy ? fullYear(s1, ...assessments) : semester(...assessments), chosen: chosen.id };
  }

  it("lands on the target when its answer is used, and on the right side of it otherwise", () => {
    let achievable = 0;
    for (let i = 0; i < 400; i++) {
      const { module, chosen } = randomModule();
      const target = Math.round(next() * 10000) / 100;
      const others = { all: Math.round(next() * 100) };
      const r = requiredMarkOn(module, chosen, target, others);
      if (r.status === "UNAVAILABLE" || r.status === "OTHERS_UNSET" || r.status === "NOT_APPLICABLE") continue;

      if (r.status === "ACHIEVABLE") {
        achievable++;
        expect(r.required!).toBeGreaterThanOrEqual(0);
        expect(r.required!).toBeLessThanOrEqual(100);
        expect(finalWith(module, chosen, r.required!, others)).toBeCloseTo(target, 6);
        // Rounded up to a tenth, as shown, the student is never left short.
        const shown = Math.min(100, Math.ceil(r.required! * 10 - 1e-6) / 10);
        expect(finalWith(module, chosen, shown, others)!).toBeGreaterThanOrEqual(target - 1e-6);
      } else if (r.status === "ALREADY_SECURED") {
        expect(finalWith(module, chosen, 0, others)!).toBeGreaterThanOrEqual(target - 0.005);
      } else {
        expect(r.status).toBe("NOT_REACHABLE");
        expect(finalWith(module, chosen, 100, others)!).toBeLessThan(target + 0.005);
      }
    }
    expect(achievable).toBeGreaterThan(50); // the property was exercised, not skipped
  });
});
