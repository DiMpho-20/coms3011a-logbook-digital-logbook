import { ArrowDownRight, ArrowUpRight, Equal, GitCompareArrows } from "lucide-react";
import type { GradeModule, GradeScenario } from "@logbook/shared";
import Card from "../Card";
import { formatPercent, formatPoints, formatSecured, formatWeight, type ModuleSummary } from "../../lib/grades";
import {
  compareScenarios,
  evaluateScenario,
  type ScenarioDraft,
  type ScenarioOutcome,
} from "../../lib/gradeScenarios";

const points = (value: number) => formatPoints(Math.abs(value)).replace(" pts", "");

function Verdict({ result, hasTarget }: { result: ScenarioOutcome; hasTarget: boolean }) {
  if (result.finalMark === null) {
    return <span className="text-slate-500">Incomplete: {formatWeight(Math.round(result.unfilledWeight * 10) / 10)} has no what-if mark</span>;
  }
  if (!hasTarget || result.margin === null) return <span className="text-slate-500">No target set</span>;
  if (result.outcome === "MEETS") {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700">
        {result.margin > 0.005 ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /> : <Equal className="h-3.5 w-3.5" aria-hidden="true" />}
        {result.margin > 0.005 ? `Meets target, ${points(result.margin)} to spare` : "Meets target"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-amber-700">
      <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
      Short by {points(result.margin)}
    </span>
  );
}

interface ScenarioComparisonProps {
  module: GradeModule;
  summary: ModuleSummary;
  scenarios: GradeScenario[];
  /** The what-if as it stands in the panel, saved or not. */
  draft: ScenarioDraft;
  activeId: string | null;
}

/**
 * Real results and hypothetical ones side by side, kept visibly apart: the
 * first row is what is actually secured, every other row is a "what if".
 */
export default function ScenarioComparison({ module, summary, scenarios, draft, activeId }: ScenarioComparisonProps) {
  const target = module.targetMark;
  const hasTarget = target !== null;
  const rows = compareScenarios(module, scenarios, target);
  const current = evaluateScenario(module, draft, target);

  return (
    <Card
      title="Compare scenarios"
      description={hasTarget ? `Each what-if against your ${formatWeight(target)} target.` : "Set a target to see which scenarios reach it."}
      icon={GitCompareArrows}
      bodyClassName="p-0 overflow-x-auto"
    >
      <table className="w-full min-w-[30rem] text-sm">
        <thead>
          <tr className="text-xs text-slate-500">
            <th scope="col" className="px-5 py-2 text-left font-medium">Scenario</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Final mark</th>
            <th scope="col" className="px-5 py-2 text-left font-medium">Against target</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-slate-100 bg-slate-50">
            <th scope="row" className="px-5 py-2 text-left font-medium text-slate-800">
              Recorded so far
              <span className="ml-2 rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600">Real</span>
            </th>
            <td className="px-3 py-2 text-right tabular-nums text-slate-800">{formatSecured(summary.securedPoints)}</td>
            <td className="px-5 py-2 text-slate-500">
              {summary.complete ? "Final" : `Up to ${formatPercent(summary.highestPossible)} possible`}
            </td>
          </tr>

          <tr className="border-t border-dashed border-blue-200">
            <th scope="row" className="px-5 py-2 text-left font-medium text-slate-800">
              What if? as it stands
              <span className="ml-2 rounded-full border border-dashed border-blue-300 bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                Hypothetical
              </span>
            </th>
            <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-900">
              {current.finalMark === null ? "—" : formatPercent(current.finalMark)}
            </td>
            <td className="px-5 py-2"><Verdict result={current} hasTarget={hasTarget} /></td>
          </tr>

          {rows.map(({ scenario, result }) => (
            <tr key={scenario.id} className="border-t border-dashed border-blue-200">
              <th scope="row" className="px-5 py-2 text-left font-medium text-slate-800">
                {scenario.name}
                <span className="ml-2 rounded-full border border-dashed border-blue-300 bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                  Hypothetical
                </span>
                {scenario.id === activeId && <span className="ml-2 text-xs font-normal text-slate-500">Loaded</span>}
                {result.ignoredMarks > 0 && (
                  <span className="block text-[11px] font-normal text-slate-500">
                    {result.ignoredMarks} {result.ignoredMarks === 1 ? "mark no longer applies" : "marks no longer apply"}: that work is marked now.
                  </span>
                )}
              </th>
              <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-900">
                {result.finalMark === null ? "—" : formatPercent(result.finalMark)}
              </td>
              <td className="px-5 py-2"><Verdict result={result} hasTarget={hasTarget} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
