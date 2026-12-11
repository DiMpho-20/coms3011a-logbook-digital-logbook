-- Indexes declared in schema.prisma that no earlier migration created
-- (audit 2026-12-11, M1). Most are the foreign-key columns every entry,
-- value and statistics query filters or joins on, so without them those
-- queries scan whole tables as a logbook grows.
--
-- Additive only: no table, column or row changes. IF NOT EXISTS keeps it
-- safe on a database where someone already created an index by hand.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoogleCalendarConnection_userId_idx" ON "GoogleCalendarConnection"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "entry_fields_project_id_idx" ON "entry_fields"("project_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "entry_values_field_id_idx" ON "entry_values"("field_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "entry_values_entry_id_idx" ON "entry_values"("entry_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "entry_versions_entry_id_idx" ON "entry_versions"("entry_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "logbook_entries_project_id_idx" ON "logbook_entries"("project_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "logbook_entries_status_idx" ON "logbook_entries"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "logbook_entries_due_date_idx" ON "logbook_entries"("due_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "logbook_entries_project_id_status_idx" ON "logbook_entries"("project_id", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "projects_user_id_idx" ON "projects"("user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "tags_user_id_idx" ON "tags"("user_id");

