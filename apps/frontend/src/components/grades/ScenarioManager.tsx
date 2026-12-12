import { useState } from "react";
import { Bookmark, Check, Pencil, Trash2, X } from "lucide-react";
import type { GradeModule, GradeScenario } from "@logbook/shared";
import Card from "../Card";
import { formatPercent } from "../../lib/grades";
import { evaluateScenario } from "../../lib/gradeScenarios";
import { apiError } from "../../lib/gradeDisplay";
import { button } from "../../lib/ui";

const inputCls =
  "h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500";

interface ScenarioManagerProps {
  module: GradeModule;
  scenarios: GradeScenario[];
  /** The scenario loaded into the What-if panel, if any. */
  activeId: string | null;
  /** The what-if differs from the loaded scenario (or from nothing). */
  dirty: boolean;
  /** Why the current what-if can't be saved, e.g. nothing is left to imagine; null when it can. */
  cannotSave: string | null;
  loadError: string | null;
  onRetry: () => void;
  onLoad: (scenario: GradeScenario) => void;
  onCreate: (name: string) => Promise<void>;
  onUpdate: (scenario: GradeScenario) => Promise<void>;
  onRename: (scenario: GradeScenario, name: string) => Promise<void>;
  onDelete: (scenario: GradeScenario) => Promise<void>;
}

/**
 * Save, load, rename, update and delete what-if scenarios. A scenario is only
 * ever a hypothesis: nothing here touches a recorded mark.
 */
export default function ScenarioManager({
  module,
  scenarios,
  activeId,
  dirty,
  cannotSave,
  loadError,
  onRetry,
  onLoad,
  onCreate,
  onUpdate,
  onRename,
  onDelete,
}: ScenarioManagerProps) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = scenarios.find((s) => s.id === activeId) ?? null;

  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(apiError(err, "Could not save that."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Give the scenario a name.");
    if (await run(() => onCreate(trimmed))) setName("");
  };

  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renaming) return;
    const trimmed = renaming.name.trim();
    if (!trimmed) return setError("A scenario needs a name.");
    const scenario = scenarios.find((s) => s.id === renaming.id);
    if (!scenario) return;
    if (await run(() => onRename(scenario, trimmed))) setRenaming(null);
  };

  return (
    <Card
      title="Saved scenarios"
      description="Keep a few what-ifs to compare. They're hypotheses; your recorded marks never change."
      icon={Bookmark}
      bodyClassName="p-5 space-y-4"
    >
      {loadError && (
        <p role="alert" className="text-sm text-slate-600">
          {loadError}{" "}
          <button type="button" onClick={onRetry} className="font-medium text-blue-700 hover:underline">Try again</button>
        </p>
      )}

      <form onSubmit={save} className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="scenario-name">Scenario name</label>
        <input
          id="scenario-name"
          className={inputCls}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder={`e.g. Strong finish (${scenarios.length + 1})`}
          disabled={cannotSave !== null}
        />
        <button type="submit" disabled={busy || cannotSave !== null} className={button("secondary", "sm")}>
          Save as new
        </button>
        {active && dirty && (
          <button
            type="button"
            disabled={busy || cannotSave !== null}
            onClick={() => run(() => onUpdate(active))}
            className={button("primary", "sm")}
          >
            Update “{active.name}”
          </button>
        )}
      </form>
      {cannotSave && <p className="text-xs text-slate-500">{cannotSave}</p>}
      {active && dirty && !cannotSave && (
        <p className="text-xs text-slate-500">You've changed the what-if since loading “{active.name}”. Update it, or save this as a new one.</p>
      )}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}

      {scenarios.length === 0 ? (
        !loadError && <p className="text-sm text-slate-500">No saved scenarios yet. Set up a what-if above, name it and save it.</p>
      ) : (
        <ul className="divide-y divide-slate-100" aria-label="Saved scenarios">
          {scenarios.map((scenario) => {
            const result = evaluateScenario(module, { allMark: scenario.allMark, marks: scenario.marks }, null);
            const isActive = scenario.id === activeId;
            return (
              <li key={scenario.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                {renaming?.id === scenario.id ? (
                  <form onSubmit={rename} className="flex min-w-0 flex-1 items-center gap-2">
                    <input
                      className={inputCls}
                      aria-label={`New name for ${scenario.name}`}
                      value={renaming.name}
                      maxLength={80}
                      autoFocus
                      onChange={(e) => setRenaming({ id: scenario.id, name: e.target.value })}
                    />
                    <button type="submit" disabled={busy} aria-label="Save name" className={button("ghost", "sm")}>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Cancel renaming" onClick={() => setRenaming(null)} className={button("ghost", "sm")}>
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800" title={scenario.name}>
                      {scenario.name}
                      {isActive && <span className="ml-2 text-xs font-normal text-slate-500">Loaded</span>}
                    </span>
                    <span className="text-sm tabular-nums text-slate-600">
                      {result.finalMark === null ? "Incomplete" : formatPercent(result.finalMark)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onLoad(scenario)}
                        disabled={cannotSave !== null || (isActive && !dirty)}
                        className={button("ghost", "sm")}
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        aria-label={`Rename ${scenario.name}`}
                        onClick={() => setRenaming({ id: scenario.id, name: scenario.name })}
                        className={button("ghost", "sm")}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${scenario.name}`}
                        disabled={busy}
                        onClick={() => run(() => onDelete(scenario))}
                        className={`${button("ghost", "sm")} text-red-600 hover:text-red-700`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
