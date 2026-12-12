# My Grades 2.0: Assessment and Implementation Plan

!!! note "Status: scope closed after two milestones"
    **Delivered:** Feature A (Academic Performance Analytics) and Feature B
    (Advanced Grade Simulator). **Not built, by decision:** C (Degree Progress),
    D (Academic Rules and Grading Policies), E (Reports and Export) and F
    (Workload Planner). Sections 2 to 4 below describe the original plan for all
    six and are kept as the record of that analysis; the known gaps that D and C
    would have filled (subminimums, DP rules, credits, a credit-weighted average)
    are listed under Limitations in [My Grades](../extra-features/my-grades.md).

This document records what My Grades is today, what the six new capabilities
depend on, and the order and Git strategy used to build them. It is written
before any Feature A code so the reasoning can be reviewed first.

## 1. Assessment of the current implementation

| Layer | What exists | Where |
|---|---|---|
| Data | `AcademicModule` (code, name, academicYear, type, semester, semester1Weight, targetMark) and `Assessment` (name, section, weight, mark fields, missed, date, dateKind, remind, position). `@@unique([userId, code, academicYear])` already models a repeated module as a new row. | `apps/backend/prisma/schema.prisma` |
| Engine | `computeModule()` is pure: it takes one module and returns sections, per-assessment rows, secured points, average so far, highest possible, target status and an explanation. It never throws; bad input becomes `setup.issues`. | `apps/frontend/src/lib/grades.ts` |
| Display helpers | Year and semester filters, upcoming assessments, countdowns, target-status copy. No arithmetic. | `apps/frontend/src/lib/gradeDisplay.ts` |
| API | Authenticated CRUD under `/api/grades`. Ownership is checked once, in `router.param`, through the module. Zod schemas validate fields; `*Problem` functions validate the merged record. | `apps/backend/src/routes`, `controllers/grades.controller.ts`, `schemas/grades.schema.ts` |
| Shared types | `GradeModule`, `GradeAssessment` and the input types, built into `packages/shared/dist`. | `packages/shared/src/grades.ts` |
| UI | `/grades` (cards, filters, upcoming) and `/grades/:moduleId` (stats, table, target, what-if, explainer). | `pages/GradesPage.tsx`, `pages/GradeModulePage.tsx`, `components/grades/` |
| Charts | Hand-written SVG/CSS `TrendChart` and `BarChart`. No charting library. | `components/TrendChart.tsx`, `BarChart.tsx` |
| Tests | 93 engine tests, page tests, backend API and validation tests against a real Postgres. Coverage floors: backend 80, frontend 78. | `__tests__/` folders |
| Deploy | Push to `main` runs CI (typecheck, lint, tests, build), then deploys the API through a Render hook and the frontend to Cloudflare Pages. Render runs `prisma migrate deploy` on start. | `.github/workflows/ci.yml` |

### Strengths to preserve

- **One calculation engine.** The schema comment says it plainly: only what the
  student entered is stored; every figure is derived. That means no stale
  totals and no second implementation to keep in step.
- **Invalid setups are reported, not guessed.** A target is never computed on
  weights that don't total 100.
- **Missing is not zero.** `percent` is `null` until a mark exists; only
  `missed` counts as 0%.

### Gaps that matter for the new work

1. **No assessment category.** Nothing says whether an assessment is
   coursework or an examination. `dateKind` (DUE/TEST) is not a substitute: a
   class test is coursework, an exam is not. Features A (coursework vs exam),
   D (subminimums) and F all need this.
2. **No credits, programme or pass rule.** "Completed" can't yet mean "passed".
3. **Module identity is per user and year.** Good for repeats (same `code`,
   different `academicYear`), but there is no link between a module and a
   degree requirement.
4. **Reminders are tied to an assessment.** `Reminder` has an `assessmentId`
   relation; study tasks (Feature F) will need their own link.
5. **The engine takes one module.** Cross-module aggregation (Feature A) has to
   be built on top of it without re-deriving weighted marks.

## 2. Dependency analysis

```mermaid
flowchart LR
    ENG[Grade engine<br/>computeModule]
    CAT[Assessment category<br/>coursework / exam]
    A[A. Analytics]
    B[B. Simulator]
    D[D. Rules and policies]
    C[C. Degree progress]
    E[E. Reports and export]
    F[F. Workload planner]

    ENG --> A
    CAT --> A
    ENG --> B
    ENG --> D
    CAT --> D
    D -->|"what counts as passed"| C
    D -->|"eligibility on results"| A
    A --> E
    B --> E
    C --> E
    D --> E
    CAT --> F
    ENG --> F
```

Reading the graph:

- **A and B depend only on the engine.** They can go first. A needs the
  coursework/exam category for one of its comparisons, so that field is added
  in A.
- **C depends on D.** "Completed" must mean *passed under the configured
  rules*, otherwise the tracker would quietly treat any attempted module as
  completed, which the brief forbids.
- **E depends on A, B, C, D.** A report is a rendering of their outputs, so it
  comes late and must call the same functions.
- **F is mostly independent** and touches reminders, so it goes last.

### Proposed order adjustment

The brief's order is A, B, C, D, E, F. **I propose A, B, D, C, E, F**: swap C
and D. Reason: C's central rule, attempted versus successfully completed,
needs D's pass logic. Building C first would mean either hardcoding "50% is a
pass" (which the brief rules out) or building C twice. Feature A is unaffected,
so I'm starting it now; this swap only matters once A and B are done.

## 3. Database and API impact

| Feature | Database | API | Migration risk |
|---|---|---|---|
| A. Analytics | One additive column: `assessments.category` (nullable enum `COURSEWORK` / `EXAM`). | `category` accepted and returned on assessments. No new routes: analytics are derived client-side from `GET /grades/modules`. | Low. Nullable, no backfill, no default. |
| B. Simulator | New `GradeScenario` (userId, moduleId, name, JSON of what-if marks). | CRUD under `/grades/modules/:id/scenarios`. | Low. New table only. |
| D. Rules | New `ModuleRuleSet` (one per module, JSON validated by a shared schema), optional programme-level defaults. | `GET/PUT /grades/modules/:id/rules`. | Low. New table only. |
| C. Degree | New `Degree`, `DegreeRequirement` (module slot, required or elective group, credits), `credits` on `AcademicModule` (nullable). Prerequisites as a self-relation on requirements. | CRUD under `/degrees`. | Medium. Needs care to avoid duplicating `AcademicModule`. |
| E. Reports | None. | None. CSV and PDF are generated from the same derived data. | None. |
| F. Planner | New `StudyTask` (userId, optional moduleId and assessmentId, due date, done). | CRUD under `/planner/tasks`. | Low. Extends, not replaces, reminders. |

All migrations are additive. No column is dropped or retyped, so Render's
`migrate deploy` on start is safe and a rollback is a code revert.

## 4. Prioritised backlog

1. **A. Analytics.** Category field, analytics module, page, tests, docs.
2. **B. Simulator.** Scenario model and API, multi-scenario UI, required-mark
   solver reusing `computeModule`'s `hypothetical` option.
3. **D. Rules and policies.** Rule schema, evaluator, conflict validation,
   explanation of each rule, eligibility shown apart from the calculated mark.
4. **C. Degree tracker.** Degree configuration, credits, prerequisites,
   attempted versus completed using D's pass result.
5. **E. Reports and export.** CSV first (no dependency), then PDF.
6. **F. Planner.** Calendar, weekly workload, overlap detection, study tasks.

## 5. Git branch and commit strategy

- One branch per feature, from an up-to-date `main`:
  `feature/grades-analytics`, `feature/grades-simulator`,
  `feature/grades-rules`, `feature/degree-progress`,
  `feature/academic-reports`, `feature/workload-planner`.
- Each feature lands as a small number of focused commits, never one commit
  for all six. Conventional-style messages matching the existing history
  (`feat:`, `docs:`, `test:`).
- Before each commit: typecheck, lint, the tests for the touched area, then
  the full suite and a production build before pushing.
- Branches are pushed to the `github` remote, never `main`. Merging a
  reviewed pull request into `main` is what triggers the deployment, so
  deployment is a decision for you at the end of each milestone.
- No `Co-Authored-By` trailer is added to any commit.

## 6. Risks and decisions needing approval

| # | Risk or decision | Proposal |
|---|---|---|
| 1 | **Order swap** (D before C) | Approve, as in section 2. |
| 2 | **Deploy versus "don't push to main".** CI deploys on a push to `main`. | Push feature branches and open a PR; deploy happens only when you merge it. I won't merge without your say-so. |
| 3 | **Assessment `category` column** added in A | Nullable and additive. Assessments without a category are excluded from the coursework/exam comparison rather than guessed. |
| 4 | **Averages without credits.** Credits don't exist until C. | A uses an unweighted mean of module marks and says so on screen. When C adds credits, a credit-weighted average is offered next to it. |
| 5 | **Full-year modules in semester averages.** | A full-year module contributes each semester's own section mark to that semester's average, once that section is fully marked. Its overall mark goes in the year average only when the whole module is complete. |
| 6 | **Rules stored as validated JSON** versus many columns (D) | JSON with a shared Zod schema: rules vary by university, and columns would hardcode one university's shape. |
| 7 | **PDF generation** (E) | Needs a dependency or the browser's print path. Decide when E starts; the cheapest option is a print stylesheet. |
| 8 | **Client-side aggregation limits.** Analytics load every module. | Fine at student scale (tens of modules). Revisit only if a report needs server-side generation. |
| 9 | **Unmerged local work.** My earlier stash holds dashboard changes not on GitHub. | Left untouched in `stash@{0}`. Everything here starts from `github/main`. |
