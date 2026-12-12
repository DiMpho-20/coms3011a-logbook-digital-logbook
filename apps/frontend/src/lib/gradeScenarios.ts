import type { GradeModule, GradeScenario } from "@logbook/shared";
import { computeModule, requiredMarkOn, type GradeOptions, type ModuleSummary, type RequiredMarkResult } from "./grades";

/**
 * Advanced Grade Simulator (My Grades 2.0, Feature B).
 *
 * A scenario is a saved "what if": a mark for everything left (allMark) and
 * optionally a mark for particular assessments (marks). This file only turns a
 * scenario into the engine's own `hypothetical` option and reads back what
 * computeModule says; it never calculates a mark itself, so a scenario can't
 * disagree with the module page. Scenarios are never applied to the recorded
 * marks: computeModule only lets a hypothetical mark fill a gap.
 *
 * Pure: no React, no network, no dates.
 */

/** The working state of the simulator, saved or not. */
export interface ScenarioDraft {
  /** The mark for everything left that isn't set individually; null leaves it unset. */
  allMark: number | null;
  /** Marks for particular assessments, by assessment id. */
  marks: Record<string, number>;
}

export type TargetOutcome =
  /** The projected final mark reaches the target. */
  | "MEETS"
  /** It falls short. */
  | "BELOW"
  /** There is no target, or no projection to compare. */
  | "UNKNOWN";

export interface ScenarioOutcome {
  /** The projected final mark; null while some remaining work has no what-if mark. */
  finalMark: number | null;
  /** Share of the final mark still without a what-if mark. */
  unfilledWeight: number;
  outcome: TargetOutcome;
  /** Projected final mark minus target, in points; null without both. */
  margin: number | null;
  /** Marks in the scenario that no longer apply, because that assessment has since been marked. */
  ignoredMarks: number;
}

/** What the panel is showing: a mark for everything left, or a mark per assessment. */
export interface WhatIfState {
  all: number;
  mode: "all" | "each";
  each: Record<string, number>;
}

/** Where the slider starts: the student's average so far, else 50. */
export const startingMark = (summary: ModuleSummary) => Math.round(summary.averageSoFar ?? 50);

export const initialWhatIf = (summary: ModuleSummary): WhatIfState => ({ all: startingMark(summary), mode: "all", each: {} });

/** The state as a scenario draft: in "each" mode the individual marks count, otherwise only the general one. */
export const draftOf = (state: WhatIfState): ScenarioDraft => ({
  allMark: state.all,
  marks: state.mode === "each" ? state.each : {},
});

/** How a draft is handed to the engine. */
export function hypotheticalOf(draft: ScenarioDraft): NonNullable<GradeOptions["hypothetical"]> {
  return { all: draft.allMark, byId: draft.marks };
}

/** Slack matching the engine's, so float noise never flips MEETS to BELOW. */
const EPSILON = 0.005;

export function evaluateScenario(module: GradeModule, draft: ScenarioDraft, target: number | null): ScenarioOutcome {
  const summary = computeModule(module, { hypothetical: hypotheticalOf(draft) });
  const finalMark = summary.projection?.finalMark ?? null;
  const pending = new Set(summary.rows.filter((row) => row.source === "pending" || row.source === "hypothetical").map((row) => row.id));
  const margin = finalMark !== null && target !== null ? finalMark - target : null;
  return {
    finalMark,
    unfilledWeight: summary.projection?.unfilledWeight ?? summary.remainingWeight,
    outcome: margin === null ? "UNKNOWN" : margin >= -EPSILON ? "MEETS" : "BELOW",
    margin,
    ignoredMarks: Object.keys(draft.marks).filter((id) => !pending.has(id)).length,
  };
}

export interface ScenarioComparisonRow {
  scenario: GradeScenario;
  result: ScenarioOutcome;
}

/** Every saved scenario against the same target, in the order given. */
export function compareScenarios(module: GradeModule, scenarios: GradeScenario[], target: number | null): ScenarioComparisonRow[] {
  return scenarios.map((scenario) => ({
    scenario,
    result: evaluateScenario(module, { allMark: scenario.allMark, marks: scenario.marks }, target),
  }));
}

/** The best and worst projected final marks across scenarios that have one; null when none do. */
export function spread(rows: ScenarioComparisonRow[]): { best: number; worst: number } | null {
  const marks = rows.map((r) => r.result.finalMark).filter((m): m is number => m !== null);
  return marks.length === 0 ? null : { best: Math.max(...marks), worst: Math.min(...marks) };
}

export interface RequiredAtTarget {
  target: number;
  result: RequiredMarkResult;
}

/** The mark needed on one assessment for each of several targets, with the rest of the work held as `draft` says. */
export function requiredAcrossTargets(
  module: GradeModule,
  assessmentId: string,
  targets: number[],
  draft: ScenarioDraft
): RequiredAtTarget[] {
  const unique = [...new Set(targets)].sort((a, b) => a - b);
  return unique.map((target) => ({ target, result: requiredMarkOn(module, assessmentId, target, hypotheticalOf(draft)) }));
}

/**
 * The assessment most likely to be "the final exam": the first remaining
 * assessment typed as an exam, else the remaining one worth the most. Null
 * when nothing is left.
 */
export function defaultExamId(module: GradeModule): string | null {
  const summary = computeModule(module);
  if (!summary.setup.valid) return null;
  const pending = summary.rows.filter((row) => row.source === "pending");
  if (pending.length === 0) return null;
  const categories = new Map(module.assessments.map((a) => [a.id, a.category]));
  const exam = pending.find((row) => categories.get(row.id) === "EXAM");
  if (exam) return exam.id;
  return [...pending].sort((a, b) => b.effectiveWeight - a.effectiveWeight)[0].id;
}

/** Whether two drafts are the same scenario, so the UI can tell what has unsaved changes. */
export function sameDraft(a: ScenarioDraft, b: ScenarioDraft): boolean {
  if (a.allMark !== b.allMark) return false;
  const aKeys = Object.keys(a.marks);
  const bKeys = Object.keys(b.marks);
  return aKeys.length === bKeys.length && aKeys.every((key) => a.marks[key] === b.marks[key]);
}
