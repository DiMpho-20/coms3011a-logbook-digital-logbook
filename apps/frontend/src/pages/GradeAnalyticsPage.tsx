import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, BarChart3 } from "lucide-react";
import PageHeader from "../components/PageHeader";
import Card from "../components/Card";
import Skeleton from "../components/Skeleton";
import ErrorState from "../components/ErrorState";
import EmptyState from "../components/EmptyState";
import {
  CourseworkExamPanel,
  ModulesPanel,
  NotesPanel,
  OverallPanel,
  PeriodsPanel,
  TrendPanel,
} from "../components/grades/AnalyticsPanels";
import { fetchGradeModules, type GradeModule } from "../api";
import { analyse, NO_FILTER, type AnalyticsFilter } from "../lib/gradeAnalytics";
import { UNOFFICIAL_NOTE, academicYears, apiError, type TermFilter, type YearFilter } from "../lib/gradeDisplay";
import { button, chipToggle } from "../lib/ui";

const TERMS: { value: TermFilter; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: 1, label: "Semester 1" },
  { value: 2, label: "Semester 2" },
];

const selectCls =
  "h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500";

/**
 * My Grades 2.0, Feature A: how results have developed across semesters and
 * years. The page loads the same modules as My Grades and hands them to
 * lib/gradeAnalytics, which builds on the one grade engine; nothing here
 * calculates a mark.
 */
export default function GradeAnalyticsPage() {
  const [modules, setModules] = useState<GradeModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AnalyticsFilter>(NO_FILTER);

  const load = useCallback(async () => {
    setError(null);
    try {
      setModules(await fetchGradeModules());
    } catch (err) {
      setError(apiError(err, "Failed to load your modules"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const years = useMemo(() => academicYears(modules), [modules]);
  const codes = useMemo(() => [...new Set(modules.map((m) => m.code))].sort(), [modules]);
  const analytics = useMemo(() => analyse(modules, filter), [modules, filter]);

  const back = (
    <Link to="/grades" className={button("secondary")}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> My Grades
    </Link>
  );

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeader
        title="Analytics"
        subtitle="How your results have developed. Finished results are kept apart from work still in progress."
        action={back}
      />

      {loading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading your analytics">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : error ? (
        <Card><ErrorState message={error} onRetry={load} /></Card>
      ) : modules.length === 0 ? (
        <Card>
          <EmptyState
            icon={BarChart3}
            title="Nothing to analyse yet"
            description="Add a module and its assessments in My Grades. Once some are marked, your averages and trends appear here."
            action={<Link to="/grades" className={button("secondary")}>Go to My Grades</Link>}
          />
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label="Filters">
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Academic year
              <select
                className={selectCls}
                value={String(filter.year)}
                onChange={(e) => setFilter({ ...filter, year: (e.target.value === "ALL" ? "ALL" : Number(e.target.value)) as YearFilter })}
              >
                <option value="ALL">All years</option>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Module
              <select className={selectCls} value={filter.moduleCode} onChange={(e) => setFilter({ ...filter, moduleCode: e.target.value })}>
                <option value="ALL">All modules</option>
                {codes.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <div role="tablist" aria-label="Semester" className="flex flex-wrap gap-1">
              {TERMS.map((t) => (
                <button
                  key={t.label}
                  role="tab"
                  aria-selected={filter.term === t.value}
                  onClick={() => setFilter({ ...filter, term: t.value })}
                  className={chipToggle(filter.term === t.value)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {filter.term !== "ALL" && (
              <span className="text-xs text-slate-500">A full-year module counts only its Semester {filter.term} half in semester figures.</span>
            )}
          </div>

          {analytics.results.length === 0 ? (
            <Card>
              <EmptyState
                icon={BarChart3}
                compact
                title="No modules match these filters"
                description="Try another year, semester or module."
                action={<button className={button("secondary")} onClick={() => setFilter(NO_FILTER)}>Clear filters</button>}
              />
            </Card>
          ) : (
            <>
              <NotesPanel notes={analytics.notes} />
              <OverallPanel overall={analytics.overall} />
              <TrendPanel analytics={analytics} />
              <PeriodsPanel analytics={analytics} />
              <ModulesPanel analytics={analytics} />
              <CourseworkExamPanel analytics={analytics} />
            </>
          )}

          <p className="text-xs text-slate-500">{UNOFFICIAL_NOTE}</p>
        </>
      )}
    </div>
  );
}
