-- My Grades 2.0, Feature A: whether an assessment is coursework or an
-- examination, so results can be compared. Additive only: one nullable column,
-- no default and no backfill, so every existing assessment is unchanged and
-- simply has no category until the student sets one. Written to be safe to re-run.

DO $$ BEGIN
  CREATE TYPE "AssessmentCategory" AS ENUM ('COURSEWORK', 'EXAM');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "assessments" ADD COLUMN IF NOT EXISTS "category" "AssessmentCategory";
