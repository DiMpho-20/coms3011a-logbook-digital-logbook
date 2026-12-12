import type { GradeModule } from "@logbook/shared";
import { computeModule, type ModuleSummary } from "./grades";
import { moduleInTerm, moduleInYear, type TermFilter, type YearFilter } from "./gradeDisplay";

/**
 * Academic Performance Analytics (My Grades 2.0, Feature A).
 *
 * This file never works out a module's mark. Every figure starts from
 * computeModule (lib/grades.ts), the one grade engine, and only *summarises*
 * what it returns: grouping modules into semesters and years, averaging
 * finished results, and comparing them. If the engine changes, the analytics
 * change with it, and the two can't disagree.
 *
 * Three rules shape everything here:
 *
 *   1. A missing mark is never zero. An unmarked assessment is "not yet", so a
 *      module with marks missing is PROVISIONAL, and provisional figures are
 *      kept apart from COMPLETE ones. (A *missed* assessment is different: the
 *      engine counts it as a real 0%, and so do we.)
 *   2. Averages are plain (unweighted) means of results. Credits don't exist
 *      yet; when they do, a credit-weighted average will sit beside these.
 *   3. Things that aren't alike aren't compared. Trends use finished results
 *      only, and notes say when a comparison mixes semester and full-year
 *      modules.
 *
 * Pure: no React, no network, no dates. Figures are full precision; rounding
 * happens only where they're displayed.
 */

/** Slack for "is anything still unmarked", matching the engine's own. */
const EPSILON = 0.005;

/** A move smaller than this many percentage points is "steady", not an improvement or a decline. */
export const TREND_THRESHOLD = 2;

export type ResultStatus = "COMPLETE" | "PROVISIONAL" | "NOT_STARTED" | "SETUP_INVALID";

/** One module's standing, taken straight from the engine. */
export interface ModuleResult {
  module: GradeModule;
  summary: ModuleSummary;
  status: ResultStatus;
  /** The final mark: only when COMPLETE. */
  finalMark: number | null;
  /** Average on the work marked so far: COMPLETE and PROVISIONAL. */
  currentMark: number | null;
  /** Share of the module marked so far, 0–100. */
  markedWeight: number;
}

export function moduleResult(module: GradeModule): ModuleResult {
  const summary = computeModule(module, { target: module.targetMark });
  let status: ResultStatus;
  if (!summary.setup.valid) status = "SETUP_INVALID";
  else if (summary.complete) status = "COMPLETE";
  else if (summary.averageSoFar !== null) status = "PROVISIONAL";
  else status = "NOT_STARTED";

  return {
    module,
    summary,
    status,
    finalMark: status === "COMPLETE" ? summary.securedPoints : null,
    currentMark: status === "COMPLETE" || status === "PROVISIONAL" ? summary.averageSoFar ?? summary.securedPoints : null,
    markedWeight: summary.markedWeight,
  };
}

// ─── Semester entries ────────────────────────────────────────────────────

/**
 * What one module contributed to one semester. A semester module contributes
 * itself; a full-year module contributes each of its two sections separately,
 * because Semester 1's marks are Semester 1's performance.
 */
export interface TermEntry {
  moduleId: string;
  code: string;
  name: string;
  year: number;
  semester: 1 | 2;
  /** True for one half of a full-year module. */
  fromFullYear: boolean;
  status: ResultStatus;
  /** The semester's mark when COMPLETE; null otherwise. */
  finalMark: number | null;
  /** Average on what's marked so far; COMPLETE and PROVISIONAL. */
  currentMark: number | null;
}

export function termEntries(result: ModuleResult): TermEntry[] {
  const { module, summary } = result;
  const base = { moduleId: module.id, code: module.code, name: module.name, year: module.academicYear };

  if (module.type === "SEMESTER") {
    return [
      {
        ...base,
        semester: module.semester as 1 | 2,
        fromFullYear: false,
        status: result.status,
        finalMark: result.finalMark,
        currentMark: result.currentMark,
      },
    ];
  }

  // A section worth nothing and holding nothing (Semester 1 set to 100%) isn't a semester the student sat.
  const sat = summary.sections.filter((section) => section.assessmentCount > 0 || section.moduleWeight > EPSILON);
  return sat.map((section): TermEntry => {
    let status: ResultStatus;
    if (!summary.setup.valid) status = "SETUP_INVALID";
    else if (section.assessmentCount > 0 && section.remainingWeight <= EPSILON) status = "COMPLETE";
    else if (section.sectionMark !== null) status = "PROVISIONAL";
    else status = "NOT_STARTED";

    const hasMark = status === "COMPLETE" || status === "PROVISIONAL";
    return {
      ...base,
      semester: section.section as 1 | 2,
      fromFullYear: true,
      status,
      finalMark: status === "COMPLETE" ? section.sectionMark : null,
      currentMark: hasMark ? section.sectionMark : null,
    };
  });
}

// ─── Averages ────────────────────────────────────────────────────────────

export interface AverageFigure {
  /** Mean of the finished results; null when none is finished. */
  completed: number | null;
  /** Mean of finished results plus the current average on provisional ones; null when there are none. */
  includingProvisional: number | null;
  counts: { complete: number; provisional: number; notStarted: number; invalid: number };
}

const mean = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

/** The shared averaging rule: finished results alone, and finished plus provisional. Missing marks are skipped, never zero. */
export function averageOf(items: { status: ResultStatus; finalMark: number | null; currentMark: number | null }[]): AverageFigure {
  const completeMarks = items.filter((i) => i.status === "COMPLETE" && i.finalMark !== null).map((i) => i.finalMark!);
  const currentMarks = items.filter((i) => i.currentMark !== null).map((i) => i.currentMark!);
  return {
    completed: mean(completeMarks),
    includingProvisional: mean(currentMarks),
    counts: {
      complete: items.filter((i) => i.status === "COMPLETE").length,
      provisional: items.filter((i) => i.status === "PROVISIONAL").length,
      notStarted: items.filter((i) => i.status === "NOT_STARTED").length,
      invalid: items.filter((i) => i.status === "SETUP_INVALID").length,
    },
  };
}

export interface PeriodSummary extends AverageFigure {
  year: number;
  /** Null for a whole academic year. */
  semester: 1 | 2 | null;
  label: string;
  /** Everything in it is finished, so the average is final. */
  final: boolean;
}

const periodFinal = (average: AverageFigure) =>
  average.counts.complete > 0 &&
  average.counts.provisional === 0 &&
  average.counts.notStarted === 0 &&
  average.counts.invalid === 0;

function semesterSummaries(entries: TermEntry[]): PeriodSummary[] {
  const keys = new Map<string, TermEntry[]>();
  for (const entry of entries) {
    const key = `${entry.year}-${entry.semester}`;
    keys.set(key, [...(keys.get(key) ?? []), entry]);
  }
  return [...keys.values()]
    .map((group): PeriodSummary => {
      const average = averageOf(group);
      const { year, semester } = group[0];
      return { ...average, year, semester, label: `${year} · Semester ${semester}`, final: periodFinal(average) };
    })
    .sort((a, b) => a.year - b.year || a.semester! - b.semester!);
}

function yearSummaries(results: ModuleResult[]): PeriodSummary[] {
  const years = [...new Set(results.map((r) => r.module.academicYear))].sort((a, b) => a - b);
  return years.map((year): PeriodSummary => {
    const average = averageOf(results.filter((r) => r.module.academicYear === year));
    return { ...average, year, semester: null, label: String(year), final: periodFinal(average) };
  });
}

// ─── Trends ──────────────────────────────────────────────────────────────

export type Movement = "IMPROVED" | "DECLINED" | "STEADY";

export interface TrendPoint {
  label: string;
  /** Average of the period's finished results. */
  value: number;
  /** Change from the previous finished period; null for the first. */
  change: number | null;
  movement: Movement | null;
}

export function movement(change: number): Movement {
  if (change >= TREND_THRESHOLD) return "IMPROVED";
  if (change <= -TREND_THRESHOLD) return "DECLINED";
  return "STEADY";
}

/**
 * Finished periods in order, each compared with the one before it. A period
 * with no finished result is left out rather than plotted as 0 or guessed, so
 * a gap in the chart is a gap in the evidence.
 */
export function trendOf(periods: PeriodSummary[]): TrendPoint[] {
  const points: TrendPoint[] = [];
  for (const period of periods) {
    if (period.completed === null) continue;
    const previous = points[points.length - 1];
    const change = previous ? period.completed - previous.value : null;
    points.push({ label: period.label, value: period.completed, change, movement: change === null ? null : movement(change) });
  }
  return points;
}

// ─── Module history ──────────────────────────────────────────────────────

export interface ModuleAttempt {
  year: number;
  result: ModuleResult;
  /** The mark to show: final when COMPLETE, else the provisional average, else null. */
  mark: number | null;
  /** Change from this code's previous attempt, when both have a mark and are finished. */
  change: number | null;
  movement: Movement | null;
}

export interface ModuleHistory {
  code: string;
  name: string;
  attempts: ModuleAttempt[];
  /** More than one attempt: a repeated module. */
  repeated: boolean;
}

/** Each module code with every year it was taken, oldest first. A repeat is a second attempt, not a second module. */
export function moduleHistories(results: ModuleResult[]): ModuleHistory[] {
  const byCode = new Map<string, ModuleResult[]>();
  for (const result of results) {
    byCode.set(result.module.code, [...(byCode.get(result.module.code) ?? []), result]);
  }
  return [...byCode.entries()]
    .map(([code, group]): ModuleHistory => {
      const sorted = [...group].sort((a, b) => a.module.academicYear - b.module.academicYear);
      const attempts = sorted.map((result, i): ModuleAttempt => {
        const previous = i > 0 ? sorted[i - 1] : null;
        const change =
          previous && previous.finalMark !== null && result.finalMark !== null ? result.finalMark - previous.finalMark : null;
        return {
          year: result.module.academicYear,
          result,
          mark: result.finalMark ?? result.currentMark,
          change,
          movement: change === null ? null : movement(change),
        };
      });
      return { code, name: sorted[sorted.length - 1].module.name, attempts, repeated: attempts.length > 1 };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
}

// ─── Strongest and weakest ───────────────────────────────────────────────

export interface RankedModule {
  code: string;
  name: string;
  year: number;
  mark: number;
  status: ResultStatus;
}

export interface Ranking {
  /** What the ranking rests on: finished results only, or including provisional ones. */
  basis: "COMPLETE" | "INCLUDES_PROVISIONAL";
  strongest: RankedModule[];
  weakest: RankedModule[];
}

/**
 * Needs at least two modules to be meaningful. Finished results are preferred;
 * provisional ones are used only when there aren't two finished, and the basis
 * says so. The two lists never overlap.
 */
export function rankModules(results: ModuleResult[]): Ranking | null {
  const toRanked = (r: ModuleResult, mark: number): RankedModule => ({
    code: r.module.code,
    name: r.module.name,
    year: r.module.academicYear,
    mark,
    status: r.status,
  });
  const finished = results.filter((r) => r.finalMark !== null).map((r) => toRanked(r, r.finalMark!));
  const withFigure = results.filter((r) => r.currentMark !== null).map((r) => toRanked(r, r.currentMark!));

  const basis = finished.length >= 2 ? "COMPLETE" : withFigure.length >= 2 ? "INCLUDES_PROVISIONAL" : null;
  if (basis === null) return null;

  const pool = basis === "COMPLETE" ? finished : withFigure;
  const sorted = [...pool].sort((a, b) => b.mark - a.mark || a.code.localeCompare(b.code) || a.year - b.year);
  const size = Math.min(3, Math.floor(sorted.length / 2));
  return { basis, strongest: sorted.slice(0, size), weakest: sorted.slice(-size).reverse() };
}

// ─── Coursework and examination ──────────────────────────────────────────

export interface CourseworkExamRow {
  code: string;
  name: string;
  year: number;
  coursework: number;
  exam: number;
  /** Exam minus coursework, in percentage points. */
  gap: number;
}

export interface CourseworkExamComparison {
  rows: CourseworkExamRow[];
  /** Mean coursework and exam across the modules that have both. */
  meanCoursework: number;
  meanExam: number;
  meanGap: number;
}

/**
 * Only modules with a marked coursework assessment *and* a marked exam
 * assessment can be compared. Assessments with no category are left out of
 * both sides, never guessed. Each side is the engine's rows weighted by their
 * own effective weights, so a 40% exam counts for more than a 5% quiz.
 */
export function courseworkVersusExam(results: ModuleResult[]): CourseworkExamComparison | null {
  const rows: CourseworkExamRow[] = [];
  for (const { module, summary } of results) {
    if (!summary.setup.valid) continue;
    const categories = new Map(module.assessments.map((a) => [a.id, a.category]));
    const side = (category: "COURSEWORK" | "EXAM") => {
      const marked = summary.rows.filter(
        (row) => categories.get(row.id) === category && row.percent !== null && (row.source === "actual" || row.source === "missed")
      );
      const weight = marked.reduce((sum, row) => sum + row.effectiveWeight, 0);
      return weight > EPSILON ? marked.reduce((sum, row) => sum + row.percent! * row.effectiveWeight, 0) / weight : null;
    };
    const coursework = side("COURSEWORK");
    const exam = side("EXAM");
    if (coursework === null || exam === null) continue;
    rows.push({ code: module.code, name: module.name, year: module.academicYear, coursework, exam, gap: exam - coursework });
  }
  if (rows.length === 0) return null;
  const meanCoursework = mean(rows.map((r) => r.coursework))!;
  const meanExam = mean(rows.map((r) => r.exam))!;
  return { rows, meanCoursework, meanExam, meanGap: meanExam - meanCoursework };
}

// ─── Putting it together ─────────────────────────────────────────────────

export interface AnalyticsFilter {
  year: YearFilter;
  term: TermFilter;
  /** A module code, or "ALL". */
  moduleCode: string | "ALL";
}

export const NO_FILTER: AnalyticsFilter = { year: "ALL", term: "ALL", moduleCode: "ALL" };

export interface Analytics {
  results: ModuleResult[];
  semesters: PeriodSummary[];
  years: PeriodSummary[];
  overall: AverageFigure;
  trend: TrendPoint[];
  histories: ModuleHistory[];
  ranking: Ranking | null;
  courseworkExam: CourseworkExamComparison | null;
  /** Things the student should know before comparing these figures. */
  notes: string[];
}

export function filterModules(modules: GradeModule[], filter: AnalyticsFilter): GradeModule[] {
  return modules.filter(
    (m) => moduleInYear(m, filter.year) && moduleInTerm(m, filter.term) && (filter.moduleCode === "ALL" || m.code === filter.moduleCode)
  );
}

export function analyse(modules: GradeModule[], filter: AnalyticsFilter = NO_FILTER): Analytics {
  const results = filterModules(modules, filter).map(moduleResult);
  // A semester filter narrows the semester entries; a full-year module keeps only the chosen half.
  const entries = results.flatMap(termEntries).filter((e) => filter.term === "ALL" || e.semester === filter.term);

  const semesters = semesterSummaries(entries);
  const years = yearSummaries(results);
  const overall = averageOf(results);

  const notes: string[] = [];
  const types = new Set(results.map((r) => r.module.type));
  if (types.size > 1) {
    notes.push(
      "These figures mix semester and full-year modules. A full-year mark combines two semesters, so it isn't a like-for-like comparison with a one-semester module."
    );
  }
  const repeated = moduleHistories(results).filter((h) => h.repeated).map((h) => h.code);
  if (repeated.length > 0) {
    notes.push(`${repeated.join(", ")} ${repeated.length === 1 ? "was" : "were"} taken more than once. Every attempt counts in the averages.`);
  }
  if (overall.counts.invalid > 0) {
    notes.push(
      `${overall.counts.invalid} ${overall.counts.invalid === 1 ? "module has" : "modules have"} a set-up problem (such as weights that don't total 100) and ${overall.counts.invalid === 1 ? "is" : "are"} left out of every figure until fixed.`
    );
  }

  return {
    results,
    semesters,
    years,
    overall,
    trend: trendOf(semesters),
    histories: moduleHistories(results),
    ranking: rankModules(results),
    courseworkExam: courseworkVersusExam(results),
    notes,
  };
}

/** The wording shown under "How are these averages calculated?". */
export const AVERAGE_EXPLANATION: readonly string[] = [
  "Each module's mark comes from the same calculation as the module page: every marked assessment counts for its weight, and a missed assessment counts as 0%.",
  "A module is complete when every assessment is marked. Until then its figure is provisional: the average on the work marked so far.",
  "An unmarked assessment is never treated as 0. It is simply not yet known, so it is left out.",
  "A semester average is the plain mean of that semester's module marks. A full-year module contributes each semester's own mark to that semester.",
  "A year average and the overall average are plain means of module marks. Credits aren't used, so a small module counts as much as a large one.",
  "Trends compare finished results only, so an unfinished semester never makes a result look like a fall.",
];
