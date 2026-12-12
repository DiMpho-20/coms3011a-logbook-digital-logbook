import { describe, it, expect } from "vitest";
import type { AssessmentCategory, GradeAssessment, GradeModule } from "@logbook/shared";

import { computeModule } from "../grades";
import {
  NO_FILTER,
  TREND_THRESHOLD,
  analyse,
  averageOf,
  courseworkVersusExam,
  moduleHistories,
  moduleResult,
  movement,
  rankModules,
  termEntries,
  trendOf,
  type ModuleResult,
  type PeriodSummary,
} from "../gradeAnalytics";

// ── Builders ─────────────────────────────────────────────────────────────

let counter = 0;

/** weight is its share of its section; percent null means "not marked yet". */
function assess(
  name: string,
  weight: number,
  percent: number | null,
  over: Partial<GradeAssessment> = {}
): GradeAssessment {
  counter += 1;
  return {
    id: `a${counter}`,
    moduleId: "m",
    name,
    section: null,
    weight,
    markObtained: null,
    markMax: null,
    markPercent: percent,
    missed: false,
    date: null,
    dateKind: null,
    category: null,
    remind: true,
    position: 0,
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

function mod(code: string, year: number, semester: 1 | 2, assessments: GradeAssessment[], over: Partial<GradeModule> = {}): GradeModule {
  counter += 1;
  return {
    id: `m${counter}`,
    code,
    name: `${code} name`,
    academicYear: year,
    type: "SEMESTER",
    semester,
    semester1Weight: null,
    targetMark: null,
    createdAt: "",
    updatedAt: "",
    assessments,
    ...over,
  };
}

/** A finished semester module: two assessments, 50/50, both marked to give `mark`. */
const done = (code: string, year: number, semester: 1 | 2, mark: number) =>
  mod(code, year, semester, [assess("A", 50, mark), assess("B", 50, mark)]);

/** Half marked at `mark`, half still to come. */
const half = (code: string, year: number, semester: 1 | 2, mark: number) =>
  mod(code, year, semester, [assess("A", 50, mark), assess("B", 50, null)]);

const fullYear = (code: string, year: number, s1Weight: number, s1: (number | null)[], s2: (number | null)[]) =>
  mod(
    code,
    year,
    1,
    [
      ...s1.map((p, i) => assess(`S1-${i}`, 100 / s1.length, p, { section: 1 })),
      ...s2.map((p, i) => assess(`S2-${i}`, 100 / s2.length, p, { section: 2 })),
    ],
    { type: "FULL_YEAR", semester: null, semester1Weight: s1Weight }
  );

// ── moduleResult ─────────────────────────────────────────────────────────

describe("moduleResult", () => {
  it("is COMPLETE with a final mark once everything is marked", () => {
    const r = moduleResult(mod("A", 2026, 1, [assess("T", 40, 60), assess("E", 60, 80)]));
    expect(r.status).toBe("COMPLETE");
    expect(r.finalMark).toBeCloseTo(72); // 0.4*60 + 0.6*80
    expect(r.currentMark).toBeCloseTo(72);
  });

  it("is PROVISIONAL, with no final mark, while an assessment is unmarked", () => {
    const r = moduleResult(mod("A", 2026, 1, [assess("T", 40, 60), assess("E", 60, null)]));
    expect(r.status).toBe("PROVISIONAL");
    expect(r.finalMark).toBeNull();
    expect(r.currentMark).toBeCloseTo(60); // average on the marked 40%
    expect(r.markedWeight).toBeCloseTo(40);
  });

  it("does not treat an unmarked assessment as zero", () => {
    const withGap = moduleResult(mod("A", 2026, 1, [assess("T", 50, 80), assess("E", 50, null)]));
    // Treating the gap as 0 would give 40; the honest provisional figure is 80.
    expect(withGap.currentMark).toBeCloseTo(80);
  });

  it("counts a MISSED assessment as a real 0%", () => {
    const r = moduleResult(mod("A", 2026, 1, [assess("T", 50, 80), assess("E", 50, null, { missed: true })]));
    expect(r.status).toBe("COMPLETE");
    expect(r.finalMark).toBeCloseTo(40);
  });

  it("is NOT_STARTED when nothing is marked", () => {
    const r = moduleResult(mod("A", 2026, 1, [assess("T", 100, null)]));
    expect(r.status).toBe("NOT_STARTED");
    expect(r.finalMark).toBeNull();
    expect(r.currentMark).toBeNull();
  });

  it("is NOT_STARTED for a module with no assessments at all", () => {
    expect(moduleResult(mod("A", 2026, 1, [])).status).toBe("NOT_STARTED");
  });

  it("is SETUP_INVALID when the weights don't total 100, and gives no figure", () => {
    const r = moduleResult(mod("A", 2026, 1, [assess("T", 30, 90), assess("E", 30, 90)]));
    expect(r.status).toBe("SETUP_INVALID");
    expect(r.finalMark).toBeNull();
    expect(r.currentMark).toBeNull();
  });

  it("agrees with the grade engine", () => {
    const module = mod("A", 2026, 1, [assess("T", 25, 55), assess("Q", 25, 71.5), assess("E", 50, 64)]);
    expect(moduleResult(module).finalMark).toBe(computeModule(module).securedPoints);
  });
});

// ── termEntries ──────────────────────────────────────────────────────────

describe("termEntries", () => {
  it("gives a semester module a single entry in its own semester", () => {
    const entries = termEntries(moduleResult(done("A", 2026, 2, 70)));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ semester: 2, year: 2026, status: "COMPLETE", fromFullYear: false });
    expect(entries[0].finalMark).toBeCloseTo(70);
  });

  it("splits a full-year module into one entry per semester, each with its own mark", () => {
    const entries = termEntries(moduleResult(fullYear("F", 2026, 40, [60, 60], [80, 80])));
    expect(entries.map((e) => [e.semester, e.status, e.finalMark])).toEqual([
      [1, "COMPLETE", 60],
      [2, "COMPLETE", 80],
    ]);
    expect(entries.every((e) => e.fromFullYear)).toBe(true);
  });

  it("finishes Semester 1 of a full-year module while Semester 2 is still to come", () => {
    const entries = termEntries(moduleResult(fullYear("F", 2026, 40, [60, 60], [null, null])));
    expect(entries[0]).toMatchObject({ semester: 1, status: "COMPLETE", finalMark: 60 });
    expect(entries[1]).toMatchObject({ semester: 2, status: "NOT_STARTED", finalMark: null, currentMark: null });
  });

  it("marks a partly marked section PROVISIONAL", () => {
    const entries = termEntries(moduleResult(fullYear("F", 2026, 50, [60, 60], [90, null])));
    expect(entries[1]).toMatchObject({ semester: 2, status: "PROVISIONAL", finalMark: null });
    expect(entries[1].currentMark).toBeCloseTo(90);
  });

  it("leaves out a semester that counts for nothing and holds nothing", () => {
    const entries = termEntries(moduleResult(fullYear("F", 2026, 100, [60, 60], [])));
    expect(entries.map((e) => e.semester)).toEqual([1]);
  });

  it("reports an invalid full-year set-up on both semesters instead of guessing", () => {
    const module = fullYear("F", 2026, 40, [60], [60]);
    module.semester1Weight = null;
    const entries = termEntries(moduleResult(module));
    expect(entries.map((e) => e.status)).toEqual(["SETUP_INVALID", "SETUP_INVALID"]);
  });
});

// ── averageOf ────────────────────────────────────────────────────────────

describe("averageOf", () => {
  const r = (status: ModuleResult["status"], finalMark: number | null, currentMark: number | null) => ({ status, finalMark, currentMark });

  it("averages finished results alone, and again with provisional ones", () => {
    const avg = averageOf([r("COMPLETE", 80, 80), r("COMPLETE", 60, 60), r("PROVISIONAL", null, 40)]);
    expect(avg.completed).toBeCloseTo(70);
    expect(avg.includingProvisional).toBeCloseTo((80 + 60 + 40) / 3);
    expect(avg.counts).toEqual({ complete: 2, provisional: 1, notStarted: 0, invalid: 0 });
  });

  it("has no average — not 0 — when nothing is finished", () => {
    const avg = averageOf([r("PROVISIONAL", null, 55), r("NOT_STARTED", null, null)]);
    expect(avg.completed).toBeNull();
    expect(avg.includingProvisional).toBeCloseTo(55);
  });

  it("has no average at all for an empty list", () => {
    const avg = averageOf([]);
    expect(avg.completed).toBeNull();
    expect(avg.includingProvisional).toBeNull();
  });

  it("never lets unstarted or invalid modules drag an average down", () => {
    const avg = averageOf([r("COMPLETE", 90, 90), r("NOT_STARTED", null, null), r("SETUP_INVALID", null, null)]);
    expect(avg.completed).toBe(90);
    expect(avg.counts).toMatchObject({ notStarted: 1, invalid: 1 });
  });
});

// ── analyse: semesters and years ─────────────────────────────────────────

describe("analyse", () => {
  const modules = [
    done("A", 2025, 1, 60),
    done("B", 2025, 1, 80),
    done("C", 2025, 2, 70),
    done("D", 2026, 1, 75),
    half("E", 2026, 1, 50),
    mod("F", 2026, 2, [assess("T", 100, null)]),
  ];

  it("averages each semester from finished results and sorts them oldest first", () => {
    const { semesters } = analyse(modules);
    expect(semesters.map((s) => s.label)).toEqual(["2025 · Semester 1", "2025 · Semester 2", "2026 · Semester 1", "2026 · Semester 2"]);
    expect(semesters[0].completed).toBeCloseTo(70); // (60 + 80) / 2
    expect(semesters[1].completed).toBeCloseTo(70);
  });

  it("keeps a semester's final average apart from its provisional one", () => {
    const s = analyse(modules).semesters[2]; // 2026 S1: D complete 75, E provisional 50
    expect(s.completed).toBeCloseTo(75);
    expect(s.includingProvisional).toBeCloseTo(62.5);
    expect(s.final).toBe(false);
  });

  it("marks a semester final only when everything in it is finished", () => {
    const { semesters } = analyse(modules);
    expect(semesters[0].final).toBe(true);
    expect(semesters[2].final).toBe(false);
  });

  it("gives a semester with nothing marked no average", () => {
    const s = analyse(modules).semesters[3]; // 2026 S2: F not started
    expect(s.completed).toBeNull();
    expect(s.includingProvisional).toBeNull();
    expect(s.counts.notStarted).toBe(1);
  });

  it("averages academic years across all their modules", () => {
    const { years } = analyse(modules);
    expect(years.map((y) => y.label)).toEqual(["2025", "2026"]);
    expect(years[0].completed).toBeCloseTo((60 + 80 + 70) / 3);
    expect(years[1].completed).toBeCloseTo(75);
  });

  it("computes an overall average from every module", () => {
    expect(analyse(modules).overall.completed).toBeCloseTo((60 + 80 + 70 + 75) / 4);
  });

  it("uses a full-year module's overall mark in the year, and each semester's mark in the semesters", () => {
    const a = analyse([fullYear("F", 2026, 40, [60, 60], [80, 80])]);
    expect(a.years[0].completed).toBeCloseTo(72); // 0.4*60 + 0.6*80
    expect(a.semesters.map((s) => s.completed)).toEqual([60, 80]);
  });

  it("returns empty, honest results for no modules", () => {
    const a = analyse([]);
    expect(a.semesters).toEqual([]);
    expect(a.years).toEqual([]);
    expect(a.overall.completed).toBeNull();
    expect(a.trend).toEqual([]);
    expect(a.ranking).toBeNull();
    expect(a.courseworkExam).toBeNull();
    expect(a.notes).toEqual([]);
  });
});

// ── Filtering ────────────────────────────────────────────────────────────

describe("analyse filters", () => {
  const modules = [done("A", 2025, 1, 60), done("B", 2026, 1, 70), done("C", 2026, 2, 80), fullYear("F", 2026, 50, [50, 50], [90, 90])];

  it("filters by academic year", () => {
    const a = analyse(modules, { ...NO_FILTER, year: 2025 });
    expect(a.results.map((r) => r.module.code)).toEqual(["A"]);
  });

  it("filters by module code", () => {
    const a = analyse(modules, { ...NO_FILTER, moduleCode: "B" });
    expect(a.results.map((r) => r.module.code)).toEqual(["B"]);
  });

  it("filters by semester, keeping only that half of a full-year module", () => {
    const a = analyse(modules, { ...NO_FILTER, term: 2 });
    expect(a.results.map((r) => r.module.code).sort()).toEqual(["C", "F"]);
    expect(a.semesters).toHaveLength(1);
    // C finished at 80; F's Semester 2 half finished at 90.
    expect(a.semesters[0].completed).toBeCloseTo(85);
  });

  it("combines filters", () => {
    const a = analyse(modules, { year: 2026, term: 1, moduleCode: "ALL" });
    expect(a.results.map((r) => r.module.code).sort()).toEqual(["B", "F"]);
  });

  it("gives empty results when the filters match nothing", () => {
    const a = analyse(modules, { ...NO_FILTER, moduleCode: "NOPE" });
    expect(a.results).toEqual([]);
    expect(a.overall.completed).toBeNull();
  });
});

// ── Notes ────────────────────────────────────────────────────────────────

describe("analyse notes", () => {
  it("warns when semester and full-year modules are mixed", () => {
    const a = analyse([done("A", 2026, 1, 60), fullYear("F", 2026, 50, [60], [60])]);
    expect(a.notes.some((n) => n.includes("full-year"))).toBe(true);
  });

  it("does not warn when all modules are alike", () => {
    expect(analyse([done("A", 2026, 1, 60), done("B", 2026, 2, 70)]).notes).toEqual([]);
  });

  it("names repeated modules", () => {
    const a = analyse([done("A", 2025, 1, 40), done("A", 2026, 1, 65)]);
    expect(a.notes.join(" ")).toContain("A was taken more than once");
  });

  it("explains that a module with a set-up problem is left out", () => {
    const a = analyse([mod("A", 2026, 1, [assess("T", 30, 90), assess("E", 30, 90)]), done("B", 2026, 1, 70)]);
    expect(a.notes.join(" ")).toContain("set-up problem");
    expect(a.overall.completed).toBeCloseTo(70);
  });
});

// ── Trends ───────────────────────────────────────────────────────────────

describe("movement", () => {
  it("treats changes inside the threshold as steady", () => {
    expect(movement(TREND_THRESHOLD - 0.01)).toBe("STEADY");
    expect(movement(-(TREND_THRESHOLD - 0.01))).toBe("STEADY");
    expect(movement(0)).toBe("STEADY");
  });

  it("calls a change of exactly the threshold an improvement or a decline", () => {
    expect(movement(TREND_THRESHOLD)).toBe("IMPROVED");
    expect(movement(-TREND_THRESHOLD)).toBe("DECLINED");
  });
});

describe("trendOf", () => {
  const period = (label: string, completed: number | null): PeriodSummary => ({
    year: 2026,
    semester: 1,
    label,
    final: completed !== null,
    completed,
    includingProvisional: completed,
    counts: { complete: completed === null ? 0 : 1, provisional: 0, notStarted: 0, invalid: 0 },
  });

  it("compares each finished period with the one before", () => {
    const trend = trendOf([period("a", 60), period("b", 70), period("c", 69), period("d", 60)]);
    expect(trend.map((p) => p.movement)).toEqual([null, "IMPROVED", "STEADY", "DECLINED"]);
    expect(trend[1].change).toBeCloseTo(10);
    expect(trend[0].change).toBeNull();
  });

  it("skips unfinished periods instead of plotting them as zero", () => {
    const trend = trendOf([period("a", 60), period("b", null), period("c", 75)]);
    expect(trend.map((p) => p.label)).toEqual(["a", "c"]);
    expect(trend[1].change).toBeCloseTo(15); // compared with a, not with a phantom 0
  });

  it("is empty when nothing is finished", () => {
    expect(trendOf([period("a", null)])).toEqual([]);
    expect(trendOf([])).toEqual([]);
  });
});

// ── Module history ───────────────────────────────────────────────────────

describe("moduleHistories", () => {
  it("groups repeated attempts under one code and measures the change", () => {
    const h = moduleHistories([done("A", 2026, 1, 65), done("A", 2025, 1, 42), done("B", 2026, 1, 70)].map(moduleResult));
    expect(h.map((x) => x.code)).toEqual(["A", "B"]);
    const a = h[0];
    expect(a.repeated).toBe(true);
    expect(a.attempts.map((x) => x.year)).toEqual([2025, 2026]);
    expect(a.attempts[0].change).toBeNull();
    expect(a.attempts[1].change).toBeCloseTo(23);
    expect(a.attempts[1].movement).toBe("IMPROVED");
    expect(h[1].repeated).toBe(false);
  });

  it("does not compare an attempt with an unfinished one", () => {
    const h = moduleHistories([done("A", 2025, 1, 42), half("A", 2026, 1, 90)].map(moduleResult));
    expect(h[0].attempts[1].change).toBeNull();
    expect(h[0].attempts[1].mark).toBeCloseTo(90); // shown, but it's provisional
    expect(h[0].attempts[1].result.status).toBe("PROVISIONAL");
  });
});

// ── Strongest and weakest ────────────────────────────────────────────────

describe("rankModules", () => {
  const results = (marks: number[]) => marks.map((m, i) => moduleResult(done(`M${i}`, 2026, 1, m)));

  it("needs at least two modules", () => {
    expect(rankModules([])).toBeNull();
    expect(rankModules(results([70]))).toBeNull();
  });

  it("splits two modules into one strongest and one weakest", () => {
    const r = rankModules(results([50, 80]))!;
    expect(r.strongest.map((m) => m.code)).toEqual(["M1"]);
    expect(r.weakest.map((m) => m.code)).toEqual(["M0"]);
  });

  it("never lists a module as both strongest and weakest", () => {
    const r = rankModules(results([50, 60, 70]))!;
    const all = [...r.strongest, ...r.weakest].map((m) => m.code);
    expect(new Set(all).size).toBe(all.length);
  });

  it("lists at most three of each, best first and weakest first", () => {
    const r = rankModules(results([10, 20, 30, 40, 50, 60, 70, 80]))!;
    expect(r.strongest.map((m) => m.mark)).toEqual([80, 70, 60]);
    expect(r.weakest.map((m) => m.mark)).toEqual([10, 20, 30]);
    expect(r.basis).toBe("COMPLETE");
  });

  it("ranks only finished modules when there are enough of them", () => {
    const r = rankModules([...results([60, 70]), moduleResult(half("P", 2026, 1, 99))])!;
    expect(r.basis).toBe("COMPLETE");
    expect([...r.strongest, ...r.weakest].some((m) => m.code === "P")).toBe(false);
  });

  it("falls back to provisional figures, and says so, when fewer than two are finished", () => {
    const r = rankModules([moduleResult(done("A", 2026, 1, 60)), moduleResult(half("P", 2026, 1, 90))])!;
    expect(r.basis).toBe("INCLUDES_PROVISIONAL");
    expect(r.strongest[0]).toMatchObject({ code: "P", status: "PROVISIONAL" });
  });

  it("breaks ties by module code so the order is stable", () => {
    const r = rankModules(results([70, 70, 70, 70]))!;
    expect(r.strongest.map((m) => m.code)).toEqual(["M0", "M1"]);
  });
});

// ── Coursework versus exam ───────────────────────────────────────────────

describe("courseworkVersusExam", () => {
  const cat = (category: AssessmentCategory | null) => ({ category });

  it("compares a module's coursework average with its exam, weighted by each assessment's weight", () => {
    const module = mod("A", 2026, 1, [
      assess("Quiz", 10, 100, cat("COURSEWORK")),
      assess("Project", 30, 60, cat("COURSEWORK")),
      assess("Exam", 60, 50, cat("EXAM")),
    ]);
    const c = courseworkVersusExam([moduleResult(module)])!;
    expect(c.rows[0].coursework).toBeCloseTo((10 * 100 + 30 * 60) / 40); // 70
    expect(c.rows[0].exam).toBeCloseTo(50);
    expect(c.rows[0].gap).toBeCloseTo(-20);
  });

  it("returns null when no module has both kinds marked", () => {
    expect(courseworkVersusExam([])).toBeNull();
    const onlyCoursework = mod("A", 2026, 1, [assess("P", 100, 70, cat("COURSEWORK"))]);
    expect(courseworkVersusExam([moduleResult(onlyCoursework)])).toBeNull();
  });

  it("ignores assessments with no category, rather than guessing", () => {
    const module = mod("A", 2026, 1, [
      assess("Mystery", 50, 0),
      assess("Project", 25, 80, cat("COURSEWORK")),
      assess("Exam", 25, 60, cat("EXAM")),
    ]);
    const row = courseworkVersusExam([moduleResult(module)])!.rows[0];
    expect(row.coursework).toBeCloseTo(80);
    expect(row.exam).toBeCloseTo(60);
  });

  it("needs the exam to be marked, not just categorised", () => {
    const module = mod("A", 2026, 1, [assess("Project", 40, 80, cat("COURSEWORK")), assess("Exam", 60, null, cat("EXAM"))]);
    expect(courseworkVersusExam([moduleResult(module)])).toBeNull();
  });

  it("counts a missed exam as 0%", () => {
    const module = mod("A", 2026, 1, [assess("Project", 40, 80, cat("COURSEWORK")), assess("Exam", 60, null, { category: "EXAM", missed: true })]);
    expect(courseworkVersusExam([moduleResult(module)])!.rows[0].exam).toBe(0);
  });

  it("averages across the modules that qualify and skips the rest", () => {
    const a = mod("A", 2026, 1, [assess("P", 50, 80, cat("COURSEWORK")), assess("E", 50, 60, cat("EXAM"))]);
    const b = mod("B", 2026, 1, [assess("P", 50, 60, cat("COURSEWORK")), assess("E", 50, 40, cat("EXAM"))]);
    const c = mod("C", 2026, 1, [assess("P", 100, 99, cat("COURSEWORK"))]);
    const comparison = courseworkVersusExam([a, b, c].map(moduleResult))!;
    expect(comparison.rows.map((r) => r.code)).toEqual(["A", "B"]);
    expect(comparison.meanCoursework).toBeCloseTo(70);
    expect(comparison.meanExam).toBeCloseTo(50);
    expect(comparison.meanGap).toBeCloseTo(-20);
  });

  it("skips a module whose set-up is invalid", () => {
    const bad = mod("A", 2026, 1, [assess("P", 10, 80, cat("COURSEWORK")), assess("E", 10, 60, cat("EXAM"))]);
    expect(courseworkVersusExam([moduleResult(bad)])).toBeNull();
  });

  it("weights a full-year module's assessments by their effective weights", () => {
    const module = fullYear("F", 2026, 50, [80], [40]);
    module.assessments[0].category = "COURSEWORK";
    module.assessments[1].category = "EXAM";
    const row = courseworkVersusExam([moduleResult(module)])!.rows[0];
    expect(row.coursework).toBeCloseTo(80);
    expect(row.exam).toBeCloseTo(40);
  });
});
