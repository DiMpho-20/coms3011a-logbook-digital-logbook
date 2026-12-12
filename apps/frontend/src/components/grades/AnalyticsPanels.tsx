import { Link } from "react-router-dom";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info } from "lucide-react";
import Card from "../Card";
import Stat from "../Stat";
import TrendChart from "../TrendChart";
import BarChart from "../BarChart";
import { TONE_STYLES } from "../../lib/ui";
import { formatPercent } from "../../lib/grades";
import {
  AVERAGE_EXPLANATION,
  TREND_THRESHOLD,
  type Analytics,
  type AverageFigure,
  type Movement,
  type PeriodSummary,
  type ResultStatus,
} from "../../lib/gradeAnalytics";

/**
 * The panels of the Analytics page. They only present what lib/gradeAnalytics
 * worked out; nothing here calculates a mark, and rounding happens only in
 * formatPercent. Wording stays calm and states what the figure rests on, so a
 * provisional number is never mistaken for a final one.
 */

const none = <span className="text-slate-400">—</span>;
const pct = (value: number | null) => (value === null ? none : <span className="tabular-nums">{formatPercent(value)}</span>);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const STATUS_LABEL: Record<ResultStatus, string> = {
  COMPLETE: "Final",
  PROVISIONAL: "In progress",
  NOT_STARTED: "Not started",
  SETUP_INVALID: "Needs set-up",
};

const STATUS_TONE: Record<ResultStatus, keyof typeof TONE_STYLES> = {
  COMPLETE: "success",
  PROVISIONAL: "info",
  NOT_STARTED: "neutral",
  SETUP_INVALID: "caution",
};

export function StatusTag({ status }: { status: ResultStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_STYLES[STATUS_TONE[status]]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const MOVEMENT: Record<Movement, { label: string; icon: typeof ArrowUpRight; className: string }> = {
  IMPROVED: { label: "Improved", icon: ArrowUpRight, className: "text-emerald-700" },
  DECLINED: { label: "Dipped", icon: ArrowDownRight, className: "text-amber-700" },
  STEADY: { label: "Steady", icon: ArrowRight, className: "text-slate-500" },
};

function MovementTag({ movement, change }: { movement: Movement; change: number }) {
  const { label, icon: Icon, className } = MOVEMENT[movement];
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${className}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label} <span className="tabular-nums">{sign}{Math.abs(Math.round(change * 10) / 10).toFixed(1)}</span>
    </span>
  );
}

// ─── Overall ─────────────────────────────────────────────────────────────

function countsLine(counts: AverageFigure["counts"]): string {
  const parts = [`${plural(counts.complete, "finished module")}`];
  if (counts.provisional > 0) parts.push(`${counts.provisional} in progress`);
  if (counts.notStarted > 0) parts.push(`${counts.notStarted} not started`);
  return parts.join(" · ");
}

export function OverallPanel({ overall }: { overall: AverageFigure }) {
  const hasProvisional = overall.counts.provisional > 0;
  return (
    <Card title="Overall" description="Plain average of your module marks. Missing marks are never counted as 0.">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Stat
          size="lg"
          label="Finished modules"
          value={pct(overall.completed)}
          hint={overall.completed === null ? "No module is fully marked yet" : countsLine(overall.counts)}
        />
        <Stat
          size="lg"
          label="Including work in progress"
          value={hasProvisional ? pct(overall.includingProvisional) : none}
          hint={hasProvisional ? "Provisional: the average on work marked so far" : "Nothing in progress"}
        />
        <Stat
          label="Modules"
          value={overall.counts.complete + overall.counts.provisional + overall.counts.notStarted + overall.counts.invalid}
          hint={countsLine(overall.counts)}
        />
      </div>
    </Card>
  );
}

// ─── Periods ─────────────────────────────────────────────────────────────

function PeriodRows({ periods }: { periods: PeriodSummary[] }) {
  return (
    <>
      {periods.map((p) => (
        <tr key={p.label} className="border-t border-slate-100">
          <th scope="row" className="py-2 pr-3 text-left font-medium text-slate-800">{p.label}</th>
          <td className="py-2 pr-3 text-right">{pct(p.completed)}</td>
          <td className="py-2 pr-3 text-right">{p.counts.provisional > 0 ? pct(p.includingProvisional) : none}</td>
          <td className="py-2 text-right text-xs text-slate-500">
            {p.final ? "Final" : p.completed === null && p.includingProvisional === null ? "No marks yet" : "In progress"}
            <span className="block">{countsLine(p.counts)}</span>
          </td>
        </tr>
      ))}
    </>
  );
}

export function PeriodsPanel({ analytics }: { analytics: Analytics }) {
  const { semesters, years } = analytics;
  if (semesters.length === 0 && years.length === 0) return null;
  const head = (
    <thead>
      <tr className="text-xs text-slate-500">
        <th scope="col" className="pb-2 pr-3 text-left font-medium">Period</th>
        <th scope="col" className="pb-2 pr-3 text-right font-medium">Finished</th>
        <th scope="col" className="pb-2 pr-3 text-right font-medium">With in-progress</th>
        <th scope="col" className="pb-2 text-right font-medium">Status</th>
      </tr>
    </thead>
  );
  return (
    <Card title="Semester and year averages" description="“Finished” counts only fully marked modules; the next column adds the current average on unfinished ones.">
      <div className="space-y-6 overflow-x-auto">
        {semesters.length > 0 && (
          <table className="w-full text-sm">
            <caption className="mb-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">By semester</caption>
            {head}
            <tbody><PeriodRows periods={semesters} /></tbody>
          </table>
        )}
        {years.length > 0 && (
          <table className="w-full text-sm">
            <caption className="mb-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">By academic year</caption>
            {head}
            <tbody><PeriodRows periods={years} /></tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

// ─── Trend ───────────────────────────────────────────────────────────────

export function TrendPanel({ analytics }: { analytics: Analytics }) {
  const { trend } = analytics;
  return (
    <Card
      title="Trend across semesters"
      description={`Finished semesters only. A move of ${TREND_THRESHOLD} points or more counts as a change.`}
    >
      {trend.length === 0 ? (
        <p className="text-sm text-slate-500">
          No semester is fully marked yet, so there is no trend to show. An unfinished semester isn't plotted, because a part-marked average could look like a fall that hasn't happened.
        </p>
      ) : (
        <div className="space-y-4">
          {trend.length > 1 ? (
            <TrendChart data={trend.map((p) => ({ label: p.label, value: p.value }))} formatValue={formatPercent} accent />
          ) : (
            <p className="text-sm text-slate-600">
              One finished semester so far: <span className="font-semibold tabular-nums">{formatPercent(trend[0].value)}</span> ({trend[0].label}). A trend needs at least two.
            </p>
          )}
          <ul className="divide-y divide-slate-100 text-sm" aria-label="Change from one finished semester to the next">
            {trend.map((p) => (
              <li key={p.label} className="flex items-center justify-between gap-3 py-2">
                <span className="text-slate-700">{p.label}</span>
                <span className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums text-slate-900">{formatPercent(p.value)}</span>
                  {p.change !== null && p.movement ? <MovementTag movement={p.movement} change={p.change} /> : <span className="w-24" />}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

// ─── Modules ─────────────────────────────────────────────────────────────

export function ModulesPanel({ analytics }: { analytics: Analytics }) {
  const { histories, ranking } = analytics;
  const chart = analytics.results
    .filter((r) => r.currentMark !== null)
    .map((r) => ({
      label: `${r.module.code} · ${r.module.academicYear}${r.status === "COMPLETE" ? "" : " (in progress)"}`,
      value: r.currentMark!,
    }))
    .sort((a, b) => b.value - a.value);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Module marks" description="Final marks, and the current average for modules still in progress.">
        {chart.length === 0 ? (
          <p className="text-sm text-slate-500">No module has a mark yet.</p>
        ) : (
          <BarChart data={chart} formatValue={formatPercent} />
        )}
      </Card>

      <Card
        title="Strongest and weakest"
        description={
          ranking?.basis === "INCLUDES_PROVISIONAL"
            ? "Fewer than two modules are finished, so this includes in-progress averages."
            : "Based on finished modules."
        }
      >
        {!ranking ? (
          <p className="text-sm text-slate-500">Needs at least two modules with marks to compare.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {([["Strongest", ranking.strongest], ["Needs most attention", ranking.weakest]] as const).map(([title, list]) => (
              <div key={title}>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</h3>
                <ol className="mt-2 space-y-2 text-sm">
                  {list.map((m) => (
                    <li key={`${m.code}-${m.year}`} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-slate-800" title={m.name}>
                        {m.code} <span className="text-xs text-slate-500">{m.year}</span>
                      </span>
                      <span className="font-semibold tabular-nums text-slate-900">{formatPercent(m.mark)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Module history" description="Every attempt at each module, oldest first." className="lg:col-span-2">
        {histories.length === 0 ? (
          <p className="text-sm text-slate-500">No modules in this view.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {histories.map((h) => (
              <li key={h.code} className="py-3">
                <p className="text-sm font-medium text-slate-900">
                  {h.code} <span className="font-normal text-slate-500">{h.name}</span>
                  {h.repeated && <span className="ml-2 text-xs font-normal text-slate-500">Taken {h.attempts.length} times</span>}
                </p>
                <ul className="mt-1.5 space-y-1.5 text-sm">
                  {h.attempts.map((a) => (
                    <li key={a.result.module.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link to={`/grades/${a.result.module.id}`} className="w-14 text-slate-700 hover:text-blue-700 hover:underline">
                        {a.year}
                      </Link>
                      <span className="w-16 font-semibold tabular-nums text-slate-900">{a.mark === null ? none : formatPercent(a.mark)}</span>
                      <StatusTag status={a.result.status} />
                      {a.change !== null && a.movement && <MovementTag movement={a.movement} change={a.change} />}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ─── Coursework and exam ─────────────────────────────────────────────────

export function CourseworkExamPanel({ analytics }: { analytics: Analytics }) {
  const c = analytics.courseworkExam;
  return (
    <Card
      title="Coursework and examinations"
      description="Only modules with a marked coursework assessment and a marked exam can be compared."
    >
      {!c ? (
        <p className="text-sm text-slate-500">
          Nothing to compare yet. Set an assessment's type to Coursework or Examination when you add or edit it, and mark both kinds. Assessments with no type are left out, never guessed.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <Stat label="Coursework" value={<span>{formatPercent(c.meanCoursework)}</span>} />
            <Stat label="Examinations" value={<span>{formatPercent(c.meanExam)}</span>} />
            <Stat
              label="Difference"
              value={<span>{c.meanGap > 0 ? "+" : c.meanGap < 0 ? "−" : ""}{Math.abs(Math.round(c.meanGap * 10) / 10).toFixed(1)}</span>}
              hint={c.meanGap >= TREND_THRESHOLD ? "Exams stronger" : c.meanGap <= -TREND_THRESHOLD ? "Coursework stronger" : "About level"}
            />
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500">
                <th scope="col" className="pb-2 text-left font-medium">Module</th>
                <th scope="col" className="pb-2 text-right font-medium">Coursework</th>
                <th scope="col" className="pb-2 text-right font-medium">Exam</th>
              </tr>
            </thead>
            <tbody>
              {c.rows.map((row) => (
                <tr key={`${row.code}-${row.year}`} className="border-t border-slate-100">
                  <th scope="row" className="py-2 text-left font-medium text-slate-800">
                    {row.code} <span className="text-xs font-normal text-slate-500">{row.year}</span>
                  </th>
                  <td className="py-2 text-right tabular-nums">{formatPercent(row.coursework)}</td>
                  <td className="py-2 text-right tabular-nums">{formatPercent(row.exam)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-slate-500">
            Each side weights its assessments by their share of the module, so a large exam counts for more than a small quiz. The modules may differ in structure, so treat the gap as a pointer, not a verdict.
          </p>
        </div>
      )}
    </Card>
  );
}

// ─── Notes and method ────────────────────────────────────────────────────

export function NotesPanel({ notes }: { notes: string[] }) {
  return (
    <div className="space-y-3">
      {notes.length > 0 && (
        <ul className="space-y-2" aria-label="Things to keep in mind">
          {notes.map((note) => (
            <li key={note} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${TONE_STYLES.info}`}>
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {note}
            </li>
          ))}
        </ul>
      )}
      <details className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm">
        <summary className="cursor-pointer font-medium text-slate-800">How are these averages calculated?</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-slate-600">
          {AVERAGE_EXPLANATION.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </details>
    </div>
  );
}
