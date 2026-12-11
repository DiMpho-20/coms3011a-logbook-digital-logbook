import type { Router } from "express";
import { z } from "zod";

/**
 * Answer 404 for a route parameter that cannot be an id at all.
 *
 * Every id in the database is a UUID. A value such as "abc" in
 * /projects/abc used to reach Prisma, which rejects it as an invalid UUID;
 * the controllers' catch blocks then answered 500 "Failed to fetch project"
 * and logged a stack trace (audit 2026-12-11, M2). A malformed id names
 * nothing, so it gets the same 404 a well-formed id that matches nothing gets.
 */
const isUuid = (value: string) => z.uuid().safeParse(value).success;

const NOT_FOUND: Record<string, string> = {
  projectId: "Project not found",
};

export function rejectMalformedIds(router: Router, names: string[] = ["id", "projectId"]): void {
  for (const name of names) {
    router.param(name, (_req, res, next, value: string) => {
      if (isUuid(value)) return next();
      res.status(404).json({ error: NOT_FOUND[name] ?? "Not found" });
    });
  }
}
