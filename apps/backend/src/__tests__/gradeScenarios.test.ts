import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import crypto from "node:crypto";
import app from "../app.js";
import prisma from "../prisma.js";
import { hashPassword, generateToken } from "../utils/auth.js";
import { MAX_SCENARIOS_PER_MODULE } from "../schemas/gradeScenarios.schema.js";

// My Grades 2.0, Feature B — saved what-if scenarios against the database:
// what is stored, that the marks have to be about this module's remaining
// work, that a scenario never changes a recorded mark, that deleting things
// cleans up after itself, and that one student can't reach another's.
// Field validation and route guards are in gradesValidation.test.ts.

const USER_A = crypto.randomUUID();
const USER_B = crypto.randomUUID();
const ts = Date.now();

let HA: Record<string, string>;
let HB: Record<string, string>;

async function makeUser(id: string, email: string, name: string) {
  await prisma.user.create({
    data: { id, email, passwordHash: await hashPassword("Password123"), fullName: name, isEmailVerified: true },
  });
  return { Authorization: `Bearer ${generateToken(id)}` };
}

let codeCount = 0;
const uniqueCode = () => `S${ts % 100000}X${++codeCount}`;

async function makeModule(headers = HA) {
  const res = await request(app)
    .post("/api/grades/modules")
    .set(headers)
    .send({ code: uniqueCode(), name: "Scenario Module", academicYear: 2026, type: "SEMESTER", semester: 1 });
  expect(res.status).toBe(201);
  return res.body;
}

async function makeAssessment(moduleId: string, body: Record<string, unknown>, headers = HA) {
  const res = await request(app).post(`/api/grades/modules/${moduleId}/assessments`).set(headers).send(body);
  expect(res.status).toBe(201);
  return res.body;
}

/** A module with one marked test and two assessments still to come. */
async function moduleWithWork() {
  const module = await makeModule();
  const test = await makeAssessment(module.id, { name: "Test", weight: 30, markPercent: 70 });
  const project = await makeAssessment(module.id, { name: "Project", weight: 30 });
  const exam = await makeAssessment(module.id, { name: "Exam", weight: 40 });
  return { module, test, project, exam };
}

const scenarios = (moduleId: string, headers = HA) => request(app).get(`/api/grades/modules/${moduleId}/scenarios`).set(headers);
const create = (moduleId: string, body: Record<string, unknown>, headers = HA) =>
  request(app).post(`/api/grades/modules/${moduleId}/scenarios`).set(headers).send(body);
const patch = (id: string, body: Record<string, unknown>, headers = HA) =>
  request(app).patch(`/api/grades/scenarios/${id}`).set(headers).send(body);

beforeAll(async () => {
  HA = await makeUser(USER_A, `scenarios_a_${ts}@example.com`, "Scenarios A");
  HB = await makeUser(USER_B, `scenarios_b_${ts}@example.com`, "Scenarios B");
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [USER_A, USER_B] } } });
});

describe("creating and listing", () => {
  it("saves a bare scenario with just a name", async () => {
    const { module } = await moduleWithWork();
    const res = await create(module.id, { name: "Plan A" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ moduleId: module.id, name: "Plan A", allMark: null, marks: {} });
    expect(res.body.id).toEqual(expect.any(String));
  });

  it("keeps the mark for everything left and the mark for particular assessments", async () => {
    const { module, project, exam } = await moduleWithWork();
    const res = await create(module.id, { name: "Strong finish", allMark: 62.5, marks: { [project.id]: 80, [exam.id]: 75.5 } });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ allMark: 62.5, marks: { [project.id]: 80, [exam.id]: 75.5 } });
  });

  it("trims the name and lists scenarios in the order they were saved", async () => {
    const { module } = await moduleWithWork();
    await create(module.id, { name: "  First  " });
    await create(module.id, { name: "Second" });
    const list = await scenarios(module.id);
    expect(list.status).toBe(200);
    expect(list.body.map((s: { name: string }) => s.name)).toEqual(["First", "Second"]);
  });

  it("lists nothing for a module with no scenarios", async () => {
    const { module } = await moduleWithWork();
    expect((await scenarios(module.id)).body).toEqual([]);
  });

  it("keeps each module's scenarios apart", async () => {
    const one = await moduleWithWork();
    const two = await moduleWithWork();
    await create(one.module.id, { name: "Only here" });
    expect((await scenarios(two.module.id)).body).toEqual([]);
  });

  it("turns invalid fields away with the reason", async () => {
    const { module } = await moduleWithWork();
    const res = await create(module.id, { name: "Bad", allMark: 120 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("allMark must be between 0 and 100");
  });
});

describe("what a scenario's marks may refer to", () => {
  it("refuses a mark for an assessment that is already marked", async () => {
    const { module, test } = await moduleWithWork();
    const res = await create(module.id, { name: "Rewrite history", marks: { [test.id]: 90 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('"Test" is already marked, so a scenario can\'t set a mark for it');
    expect((await scenarios(module.id)).body).toEqual([]);
  });

  it("treats a missed assessment as marked", async () => {
    const module = await makeModule();
    const missed = await makeAssessment(module.id, { name: "Missed quiz", weight: 100, missed: true });
    const res = await create(module.id, { name: "Nope", marks: { [missed.id]: 50 } });
    expect(res.status).toBe(400);
  });

  it("refuses an assessment from another module", async () => {
    const mine = await moduleWithWork();
    const other = await moduleWithWork();
    const res = await create(mine.module.id, { name: "Cross", marks: { [other.exam.id]: 50 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("A mark refers to an assessment that isn't in this module");
  });

  it("refuses another student's assessment, and an id that doesn't exist", async () => {
    const mine = await moduleWithWork();
    const theirModule = await makeModule(HB);
    const theirs = await makeAssessment(theirModule.id, { name: "Theirs", weight: 100 }, HB);
    expect((await create(mine.module.id, { name: "Peek", marks: { [theirs.id]: 50 } })).status).toBe(400);
    expect((await create(mine.module.id, { name: "Ghost", marks: { [crypto.randomUUID()]: 50 } })).status).toBe(400);
  });
});

describe("names and limits", () => {
  it("refuses a duplicate name in the same module, whatever its case", async () => {
    const { module } = await moduleWithWork();
    await create(module.id, { name: "Plan A" });
    const res = await create(module.id, { name: "plan a" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('You already have a scenario called "plan a" for this module');
  });

  it("allows the same name in a different module", async () => {
    const one = await moduleWithWork();
    const two = await moduleWithWork();
    expect((await create(one.module.id, { name: "Plan A" })).status).toBe(201);
    expect((await create(two.module.id, { name: "Plan A" })).status).toBe(201);
  });

  it("refuses to rename onto an existing name, but lets a scenario change its own case", async () => {
    const { module } = await moduleWithWork();
    await create(module.id, { name: "Plan A" });
    const b = (await create(module.id, { name: "Plan B" })).body;
    expect((await patch(b.id, { name: "PLAN A" })).status).toBe(409);
    expect((await patch(b.id, { name: "PLAN B" })).body.name).toBe("PLAN B");
  });

  it("stops at the per-module limit, and frees space when one is deleted", async () => {
    const { module } = await moduleWithWork();
    let last: { id: string } = { id: "" };
    for (let i = 0; i < MAX_SCENARIOS_PER_MODULE; i++) {
      const res = await create(module.id, { name: `Plan ${i}` });
      expect(res.status).toBe(201);
      last = res.body;
    }
    const over = await create(module.id, { name: "One too many" });
    expect(over.status).toBe(409);
    expect(over.body.error).toContain(`up to ${MAX_SCENARIOS_PER_MODULE} scenarios`);

    expect((await request(app).delete(`/api/grades/scenarios/${last.id}`).set(HA)).status).toBe(204);
    expect((await create(module.id, { name: "Now there's room" })).status).toBe(201);
  });
});

describe("editing", () => {
  it("renames without touching the marks", async () => {
    const { module, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Old", allMark: 60, marks: { [exam.id]: 70 } })).body;
    const res = await patch(made.id, { name: "New" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "New", allMark: 60, marks: { [exam.id]: 70 } });
  });

  it("changes the mark for everything left, and clears it with null", async () => {
    const { module } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", allMark: 60 })).body;
    expect((await patch(made.id, { allMark: 80 })).body.allMark).toBe(80);
    expect((await patch(made.id, { allMark: null })).body.allMark).toBeNull();
  });

  it("replaces the marks as a whole, and clears them with an empty object", async () => {
    const { module, project, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", marks: { [project.id]: 50, [exam.id]: 60 } })).body;
    const replaced = await patch(made.id, { marks: { [exam.id]: 90 } });
    expect(replaced.body.marks).toEqual({ [exam.id]: 90 });
    const cleared = await patch(made.id, { marks: {} });
    expect(cleared.body.marks).toEqual({});
  });

  it("refuses an invalid replacement and leaves the scenario as it was", async () => {
    const { module, test, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", allMark: 60, marks: { [exam.id]: 70 } })).body;
    const res = await patch(made.id, { marks: { [test.id]: 99 }, allMark: 10 });
    expect(res.status).toBe(400);
    const after = (await scenarios(module.id)).body[0];
    expect(after).toMatchObject({ allMark: 60, marks: { [exam.id]: 70 } });
  });

  it("refuses an empty update", async () => {
    const { module } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan" })).body;
    const res = await patch(made.id, {});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Nothing to update");
  });
});

describe("a scenario is never a recorded mark", () => {
  it("leaves every assessment exactly as the student entered it", async () => {
    const { module, project, exam } = await moduleWithWork();
    const before = (await request(app).get(`/api/grades/modules/${module.id}`).set(HA)).body;

    const made = (await create(module.id, { name: "Dream", allMark: 100, marks: { [project.id]: 100, [exam.id]: 100 } })).body;
    await patch(made.id, { marks: { [exam.id]: 95 }, allMark: 90 });

    const after = (await request(app).get(`/api/grades/modules/${module.id}`).set(HA)).body;
    expect(after.assessments).toEqual(before.assessments);
    expect(after.assessments.find((a: { id: string }) => a.id === exam.id)).toMatchObject({ markPercent: null, markObtained: null, missed: false });
  });

  it("keeps a scenario's mark when the assessment is later marked for real, without changing the real mark", async () => {
    const { module, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", marks: { [exam.id]: 90 } })).body;
    await request(app).patch(`/api/grades/assessments/${exam.id}`).set(HA).send({ markPercent: 55 });

    const stored = (await scenarios(module.id)).body.find((s: { id: string }) => s.id === made.id);
    expect(stored.marks).toEqual({ [exam.id]: 90 }); // still saved; the engine ignores it once the assessment has a mark
    const assessment = await prisma.assessment.findUnique({ where: { id: exam.id } });
    expect(assessment?.markPercent?.toNumber()).toBe(55);
  });
});

describe("deleting", () => {
  it("deletes a scenario and its marks, but not the assessments", async () => {
    const { module, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", marks: { [exam.id]: 70 } })).body;
    expect((await request(app).delete(`/api/grades/scenarios/${made.id}`).set(HA)).status).toBe(204);
    expect((await request(app).delete(`/api/grades/scenarios/${made.id}`).set(HA)).status).toBe(404);
    expect(await prisma.gradeScenarioMark.count({ where: { scenarioId: made.id } })).toBe(0);
    expect(await prisma.assessment.findUnique({ where: { id: exam.id } })).not.toBeNull();
  });

  it("drops a scenario's mark when its assessment is deleted, keeping the scenario", async () => {
    const { module, project, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", allMark: 60, marks: { [project.id]: 50, [exam.id]: 70 } })).body;
    await request(app).delete(`/api/grades/assessments/${project.id}`).set(HA);
    const after = (await scenarios(module.id)).body.find((s: { id: string }) => s.id === made.id);
    expect(after).toMatchObject({ allMark: 60, marks: { [exam.id]: 70 } });
  });

  it("removes every scenario and mark with the module", async () => {
    const { module, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Plan", marks: { [exam.id]: 70 } })).body;
    await request(app).delete(`/api/grades/modules/${module.id}`).set(HA);
    expect(await prisma.gradeScenario.count({ where: { id: made.id } })).toBe(0);
    expect(await prisma.gradeScenarioMark.count({ where: { scenarioId: made.id } })).toBe(0);
  });

  it("removes a deleted student's scenarios", async () => {
    const id = crypto.randomUUID();
    const headers = await makeUser(id, `scenarios_c_${ts}@example.com`, "Scenarios C");
    const module = await makeModule(headers);
    const made = (await create(module.id, { name: "Plan" }, headers)).body;
    await prisma.user.delete({ where: { id } });
    expect(await prisma.gradeScenario.count({ where: { id: made.id } })).toBe(0);
  });
});

describe("ownership", () => {
  it("won't list, create, change or delete another student's scenarios", async () => {
    const { module, exam } = await moduleWithWork();
    const made = (await create(module.id, { name: "Private", allMark: 60, marks: { [exam.id]: 70 } })).body;

    expect((await scenarios(module.id, HB)).status).toBe(404);
    expect((await create(module.id, { name: "Intruder" }, HB)).status).toBe(404);
    expect((await patch(made.id, { name: "Taken", allMark: 0 }, HB)).status).toBe(404);
    expect((await request(app).delete(`/api/grades/scenarios/${made.id}`).set(HB)).status).toBe(404);

    const after = (await scenarios(module.id)).body;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: "Private", allMark: 60, marks: { [exam.id]: 70 } });
  });

  it("needs a signed-in student", async () => {
    const { module } = await moduleWithWork();
    expect((await request(app).get(`/api/grades/modules/${module.id}/scenarios`)).status).toBe(401);
  });
});
