import { NextFunction, Response } from "express";
import { Prisma } from "@prisma/client";
import type { AcademicModule, Assessment, GradeScenario as ScenarioRow, GradeScenarioMark } from "@prisma/client";
import { z } from "zod";
import type { GradeScenario } from "@logbook/shared";
import prisma from "../prisma.js";
import type { AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { MAX_SCENARIOS_PER_MODULE, createScenarioSchema, updateScenarioSchema } from "../schemas/gradeScenarios.schema.js";

// My Grades 2.0, Feature B: saved what-if scenarios for a module. A scenario
// only ever holds hypothetical marks. It never touches an assessment: the
// recorded marks live on assessments, and the grade engine lets a scenario
// fill only the ones that have no mark.

type LoadedScenario = ScenarioRow & { marks: GradeScenarioMark[]; module: AcademicModule };

const SCENARIO_INCLUDE = { marks: true } satisfies Prisma.GradeScenarioInclude;

// ── Ownership ────────────────────────────────────────────────────────────
// Run by grades.routes.ts for every route with a :scenarioId (router.param).
// The owner is reached through the module, as it is for assessments.

export async function loadOwnedScenario(req: AuthenticatedRequest, res: Response, next: NextFunction, id: string) {
  try {
    const scenario = z.uuid().safeParse(id).success
      ? await prisma.gradeScenario.findFirst({
          where: { id, module: { userId: req.userId! } },
          include: { ...SCENARIO_INCLUDE, module: true },
        })
      : null;
    if (!scenario) return res.status(404).json({ error: "Scenario not found" });
    res.locals.scenario = scenario;
    next();
  } catch (error) {
    console.error("Failed to load scenario:", error);
    return res.status(500).json({ error: "Failed to load scenario" });
  }
}

const ownedModule = (res: Response) => res.locals.module as AcademicModule;
const ownedScenario = (res: Response) => res.locals.scenario as LoadedScenario;

// ── Shaping ──────────────────────────────────────────────────────────────

export function formatScenario(scenario: ScenarioRow & { marks: GradeScenarioMark[] }): GradeScenario {
  return {
    id: scenario.id,
    moduleId: scenario.moduleId,
    name: scenario.name,
    allMark: scenario.allMark === null ? null : scenario.allMark.toNumber(),
    marks: Object.fromEntries(scenario.marks.map((mark) => [mark.assessmentId, mark.percent.toNumber()])),
    createdAt: scenario.createdAt.toISOString(),
    updatedAt: scenario.updatedAt.toISOString(),
  };
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Prisma's "record to update/delete not found", e.g. it was deleted between the ownership check and the write. */
const isNotFound = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";

const duplicateName = (name: string) => `You already have a scenario called "${name}" for this module`;

/** The same rule as the grade engine: a mark, or a missed flag, means the assessment is marked. */
const isMarked = (a: Assessment) =>
  a.missed || a.markPercent !== null || (a.markObtained !== null && a.markMax !== null);

/**
 * A scenario's marks have to be about this module's remaining work: each id
 * must be one of its assessments, and one that has no mark yet. Returns the
 * reason it isn't, or null.
 */
async function marksProblem(moduleId: string, marks: Record<string, number>): Promise<string | null> {
  const ids = Object.keys(marks);
  if (ids.length === 0) return null;
  const found = await prisma.assessment.findMany({ where: { moduleId, id: { in: ids } } });
  if (found.length !== ids.length) return "A mark refers to an assessment that isn't in this module";
  const marked = found.find(isMarked);
  if (marked) return `"${marked.name}" is already marked, so a scenario can't set a mark for it`;
  return null;
}

async function nameTaken(moduleId: string, name: string, exceptId?: string): Promise<boolean> {
  const clash = await prisma.gradeScenario.findFirst({
    where: { moduleId, name: { equals: name, mode: "insensitive" }, ...(exceptId && { NOT: { id: exceptId } }) },
    select: { id: true },
  });
  return clash !== null;
}

const markRows = (marks: Record<string, number>) =>
  Object.entries(marks).map(([assessmentId, percent]) => ({ assessmentId, percent }));

// ── GET /grades/modules/:moduleId/scenarios ──────────────────────────────

export const listScenarios = async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const scenarios = await prisma.gradeScenario.findMany({
      where: { moduleId: ownedModule(res).id },
      include: SCENARIO_INCLUDE,
      orderBy: { createdAt: "asc" },
    });
    return res.json(scenarios.map(formatScenario));
  } catch (error) {
    console.error("Failed to fetch scenarios:", error);
    return res.status(500).json({ error: "Failed to fetch scenarios" });
  }
};

// ── POST /grades/modules/:moduleId/scenarios ─────────────────────────────

export const createScenario = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const parsed = createScenarioSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

    const module = ownedModule(res);
    const input = parsed.data;
    const marks = input.marks ?? {};

    const problem = await marksProblem(module.id, marks);
    if (problem) return res.status(400).json({ error: problem });
    if (await nameTaken(module.id, input.name)) return res.status(409).json({ error: duplicateName(input.name) });
    const count = await prisma.gradeScenario.count({ where: { moduleId: module.id } });
    if (count >= MAX_SCENARIOS_PER_MODULE) {
      return res.status(409).json({ error: `A module can hold up to ${MAX_SCENARIOS_PER_MODULE} scenarios. Delete one to save another.` });
    }

    try {
      const scenario = await prisma.gradeScenario.create({
        data: { moduleId: module.id, name: input.name, allMark: input.allMark ?? null, marks: { create: markRows(marks) } },
        include: SCENARIO_INCLUDE,
      });
      return res.status(201).json(formatScenario(scenario));
    } catch (error) {
      // Two saves at once with the same name get past the check above; the database has the last word.
      if (isUniqueViolation(error)) return res.status(409).json({ error: duplicateName(input.name) });
      throw error;
    }
  } catch (error) {
    console.error("Failed to create scenario:", error);
    return res.status(500).json({ error: "Failed to create scenario" });
  }
};

// ── PATCH /grades/scenarios/:scenarioId ──────────────────────────────────
// `marks`, when sent, replaces the scenario's marks as a whole.

export const updateScenario = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const parsed = updateScenarioSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

    const current = ownedScenario(res);
    const changes = parsed.data;

    if (changes.marks !== undefined) {
      const problem = await marksProblem(current.moduleId, changes.marks);
      if (problem) return res.status(400).json({ error: problem });
    }
    if (changes.name !== undefined && (await nameTaken(current.moduleId, changes.name, current.id))) {
      return res.status(409).json({ error: duplicateName(changes.name) });
    }

    try {
      const scenario = await prisma.$transaction(async (tx) => {
        if (changes.marks !== undefined) {
          await tx.gradeScenarioMark.deleteMany({ where: { scenarioId: current.id } });
          await tx.gradeScenarioMark.createMany({
            data: markRows(changes.marks).map((mark) => ({ ...mark, scenarioId: current.id })),
          });
        }
        return tx.gradeScenario.update({
          where: { id: current.id },
          data: {
            ...(changes.name !== undefined && { name: changes.name }),
            ...(changes.allMark !== undefined && { allMark: changes.allMark }),
          },
          include: SCENARIO_INCLUDE,
        });
      });
      return res.json(formatScenario(scenario));
    } catch (error) {
      if (isUniqueViolation(error)) return res.status(409).json({ error: duplicateName(changes.name ?? current.name) });
      throw error;
    }
  } catch (error) {
    if (isNotFound(error)) return res.status(404).json({ error: "Scenario not found" });
    console.error("Failed to update scenario:", error);
    return res.status(500).json({ error: "Failed to update scenario" });
  }
};

// ── DELETE /grades/scenarios/:scenarioId ─────────────────────────────────

export const deleteScenario = async (_req: AuthenticatedRequest, res: Response) => {
  try {
    await prisma.gradeScenario.delete({ where: { id: ownedScenario(res).id } });
    return res.status(204).send();
  } catch (error) {
    if (isNotFound(error)) return res.status(404).json({ error: "Scenario not found" });
    console.error("Failed to delete scenario:", error);
    return res.status(500).json({ error: "Failed to delete scenario" });
  }
};
