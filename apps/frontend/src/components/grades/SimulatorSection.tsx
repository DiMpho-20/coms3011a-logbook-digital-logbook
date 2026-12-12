import { useCallback, useEffect, useMemo, useState } from "react";
import type { GradeModule, GradeScenario } from "@logbook/shared";
import {
  createGradeScenario,
  deleteGradeScenario,
  fetchGradeScenarios,
  updateGradeScenario,
} from "../../api";
import { apiError } from "../../lib/gradeDisplay";
import { draftOf, initialWhatIf, sameDraft, startingMark, type WhatIfState } from "../../lib/gradeScenarios";
import { useConfirm } from "../../lib/useConfirm";
import type { ModuleSummary } from "../../lib/grades";
import WhatIfPanel from "./WhatIfPanel";
import ScenarioManager from "./ScenarioManager";
import ScenarioComparison from "./ScenarioComparison";
import RequiredMarkPanel from "./RequiredMarkPanel";

interface SimulatorSectionProps {
  module: GradeModule;
  summary: ModuleSummary;
}

/**
 * The Advanced Grade Simulator (My Grades 2.0, Feature B): the What-if panel,
 * plus saved scenarios, a comparison of them, and the mark needed on one
 * assessment for several targets.
 *
 * It owns the working what-if and hands it to each panel, so the panels can't
 * disagree about what is being imagined. All figures come from the grade
 * engine through lib/gradeScenarios; nothing here calculates a mark, and
 * nothing here writes to a recorded one.
 */
export default function SimulatorSection({ module, summary }: SimulatorSectionProps) {
  const [whatIf, setWhatIf] = useState<WhatIfState>(() => initialWhatIf(summary));
  const [scenarios, setScenarios] = useState<GradeScenario[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setScenarios(await fetchGradeScenarios(module.id));
    } catch (err) {
      setLoadError(apiError(err, "Couldn't load your saved scenarios."));
    }
  }, [module.id]);

  useEffect(() => { load(); }, [load]);

  const draft = useMemo(() => draftOf(whatIf), [whatIf]);
  const active = scenarios.find((s) => s.id === activeId) ?? null;
  const dirty = active === null || !sameDraft(draft, { allMark: active.allMark, marks: active.marks });

  const cannotSave = !summary.setup.valid
    ? "Finish setting up this module's weights to save scenarios."
    : summary.complete
      ? "Everything is marked, so there is nothing left to imagine."
      : null;

  // Only marks for work that is still unmarked can be saved; the panel only offers those.
  const pendingIds = new Set(summary.rows.filter((row) => row.source === "pending").map((row) => row.id));
  const savable = () => ({
    allMark: draft.allMark,
    marks: Object.fromEntries(Object.entries(draft.marks).filter(([id]) => pendingIds.has(id))),
  });

  const loadScenario = (scenario: GradeScenario) => {
    const marks = Object.fromEntries(Object.entries(scenario.marks).filter(([id]) => pendingIds.has(id)));
    setWhatIf({
      all: scenario.allMark ?? startingMark(summary),
      mode: Object.keys(marks).length > 0 ? "each" : "all",
      each: marks,
    });
    setActiveId(scenario.id);
  };

  const create = async (name: string) => {
    const created = await createGradeScenario(module.id, { name, ...savable() });
    setScenarios((current) => [...current, created]);
    setActiveId(created.id);
  };

  const update = async (scenario: GradeScenario) => {
    const saved = await updateGradeScenario(scenario.id, savable());
    setScenarios((current) => current.map((s) => (s.id === saved.id ? saved : s)));
  };

  const rename = async (scenario: GradeScenario, name: string) => {
    const saved = await updateGradeScenario(scenario.id, { name });
    setScenarios((current) => current.map((s) => (s.id === saved.id ? saved : s)));
  };

  const remove = async (scenario: GradeScenario) => {
    const sure = await confirm({
      title: `Delete “${scenario.name}”?`,
      message: "This removes the saved what-if. Your recorded marks aren't affected.",
      confirmLabel: "Delete scenario",
    });
    if (!sure) return;
    await deleteGradeScenario(scenario.id);
    setScenarios((current) => current.filter((s) => s.id !== scenario.id));
    if (scenario.id === activeId) setActiveId(null);
  };

  const badge = active && !dirty ? `Hypothetical — saved as “${active.name}”` : undefined;

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <WhatIfPanel module={module} summary={summary} state={whatIf} onChange={setWhatIf} badge={badge} />
        {cannotSave === null && <RequiredMarkPanel module={module} summary={summary} draft={draft} />}
      </div>
      <div className="space-y-4">
        <ScenarioManager
          module={module}
          scenarios={scenarios}
          activeId={activeId}
          dirty={dirty}
          cannotSave={cannotSave}
          loadError={loadError}
          onRetry={load}
          onLoad={loadScenario}
          onCreate={create}
          onUpdate={update}
          onRename={rename}
          onDelete={remove}
        />
        {cannotSave === null && (
          <ScenarioComparison module={module} summary={summary} scenarios={scenarios} draft={draft} activeId={activeId} />
        )}
      </div>
      {confirmDialog}
    </div>
  );
}
