import { useMemo, useState } from "react";
import { Crosshair } from "lucide-react";
import type { GradeModule } from "@logbook/shared";
import Card from "../Card";
import { formatPercent, formatRequired, formatWeight, type ModuleSummary, type RequiredMarkResult } from "../../lib/grades";
import { TARGET_PRESETS } from "../../lib/gradeDisplay";
import { defaultExamId, requiredAcrossTargets, type ScenarioDraft } from "../../lib/gradeScenarios";

const inputCls =
  "h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500";

/** What a result means, in words, without judging the student. */
function describe(result: RequiredMarkResult): { text: string; strong?: boolean } {
  switch (result.status) {
    case "ACHIEVABLE":
      return { text: formatRequired(result.required!), strong: true };
    case "ALREADY_SECURED":
      return { text: "Already secured, even with 0%" };
    case "NOT_REACHABLE":
      return { text: result.best === null ? "Out of reach" : `Out of reach (best possible ${formatPercent(result.best)})` };
    case "OTHERS_UNSET":
      return { text: "Set a mark for the other remaining work first" };
    default:
      return { text: "Not available" };
  }
}

interface RequiredMarkPanelProps {
  module: GradeModule;
  summary: ModuleSummary;
  /** How the rest of the remaining work is assumed to go. */
  draft: ScenarioDraft;
}

/**
 * "What do I need on the exam?" — the mark needed on one remaining assessment
 * for each of several targets. The solving is requiredMarkOn in the grade
 * engine; this panel only chooses the assessment and the targets and says what
 * has been assumed about everything else.
 */
export default function RequiredMarkPanel({ module, summary, draft }: RequiredMarkPanelProps) {
  const pending = summary.rows.filter((row) => row.source === "pending");
  const [chosen, setChosen] = useState<string | null>(null);
  const [custom, setCustom] = useState("");

  const assessmentId = chosen && pending.some((row) => row.id === chosen) ? chosen : defaultExamId(module);
  const row = pending.find((r) => r.id === assessmentId);

  const customTarget = custom.trim() === "" ? null : Number(custom);
  const customValid = customTarget !== null && Number.isFinite(customTarget) && customTarget >= 0 && customTarget <= 100;

  const targets = useMemo(() => {
    const list: number[] = TARGET_PRESETS.map((preset) => preset.value);
    if (module.targetMark !== null) list.push(module.targetMark);
    if (customValid) list.push(customTarget!);
    return list;
  }, [module.targetMark, customValid, customTarget]);

  const rows = useMemo(
    () => (assessmentId ? requiredAcrossTargets(module, assessmentId, targets, draft) : []),
    [module, assessmentId, targets, draft]
  );

  if (pending.length === 0 || !row) return null;

  const othersLeft = pending.length > 1 || summary.sections.some((s) => s.assessmentCount === 0 && s.moduleWeight > 0);
  const markFor = (target: number) => {
    if (module.targetMark === target) return "Your target";
    return customValid && customTarget === target ? "Custom" : null;
  };

  return (
    <Card
      title="Mark needed on one assessment"
      description="For each target, the mark you'd need on this assessment."
      icon={Crosshair}
      bodyClassName="p-5 space-y-4"
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Assessment
          <select className={inputCls} value={assessmentId ?? ""} onChange={(e) => setChosen(e.target.value)}>
            {pending.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({formatWeight(Math.round(r.effectiveWeight * 10) / 10)} of the module)
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Another target (%)
          <input
            type="number"
            min={0}
            max={100}
            step="any"
            className={`${inputCls} w-24`}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="e.g. 65"
          />
        </label>
      </div>
      {custom.trim() !== "" && !customValid && <p className="text-xs text-amber-700">Enter a target between 0 and 100.</p>}

      <p className="text-xs text-slate-600">
        {othersLeft
          ? draft.allMark === null
            ? "Other remaining work has no what-if mark yet, so set one above."
            : `Everything else left is taken from What if? above: ${draft.allMark}% unless you set it individually.`
          : "Nothing else is left to mark, so no assumption is needed."}
      </p>

      <table className="w-full text-sm">
        <caption className="sr-only">Mark needed on {row.name} for each target</caption>
        <thead>
          <tr className="text-xs text-slate-500">
            <th scope="col" className="py-1 text-left font-medium">Target</th>
            <th scope="col" className="py-1 text-right font-medium">Needed on {row.name}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ target, result }) => {
            const { text, strong } = describe(result);
            const label = markFor(target);
            return (
              <tr key={target} className="border-t border-slate-100">
                <th scope="row" className="py-2 text-left font-medium text-slate-800">
                  {formatWeight(target)}
                  {label && <span className="ml-2 text-xs font-normal text-slate-500">{label}</span>}
                </th>
                <td className={`py-2 text-right tabular-nums ${strong ? "font-semibold text-slate-900" : "text-slate-600"}`}>{text}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-[11px] text-slate-500">Rounded up to a tenth, so following it never leaves you just short.</p>
    </Card>
  );
}
