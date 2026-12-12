-- My Grades 2.0, Feature B: saved what-if scenarios. Additive only: two new
-- tables, nothing existing is altered. Written to be safe to re-run.

CREATE TABLE IF NOT EXISTS "grade_scenarios" (
    "id" UUID NOT NULL,
    "module_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "all_mark" DECIMAL(5,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "grade_scenarios_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "grade_scenario_marks" (
    "scenario_id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "percent" DECIMAL(5,2) NOT NULL,

    CONSTRAINT "grade_scenario_marks_pkey" PRIMARY KEY ("scenario_id","assessment_id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "grade_scenarios_module_id_name_key" ON "grade_scenarios"("module_id", "name");
CREATE INDEX IF NOT EXISTS "grade_scenario_marks_assessment_id_idx" ON "grade_scenario_marks"("assessment_id");

-- Constraints have no IF NOT EXISTS, so each is added only when missing.
DO $$ BEGIN
  ALTER TABLE "grade_scenarios" ADD CONSTRAINT "grade_scenarios_module_id_fkey"
    FOREIGN KEY ("module_id") REFERENCES "academic_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "grade_scenario_marks" ADD CONSTRAINT "grade_scenario_marks_scenario_id_fkey"
    FOREIGN KEY ("scenario_id") REFERENCES "grade_scenarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "grade_scenario_marks" ADD CONSTRAINT "grade_scenario_marks_assessment_id_fkey"
    FOREIGN KEY ("assessment_id") REFERENCES "assessments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
