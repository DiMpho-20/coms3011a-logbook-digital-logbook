import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import crypto from "node:crypto";
import app from "../app.js";
import prisma from "../prisma.js";
import { hashPassword, generateToken } from "../utils/auth.js";

/**
 * Audit 2026-12-11, H2: a computed field whose formula has no answer for an
 * entry (Rate = Pages / Hours with Hours at 0 or blank) used to reject the
 * whole save with "Formula for <uuid> did not produce a number". The entry
 * now saves and only that computed value is left empty.
 */

const OWNER = crypto.randomUUID();
const ts = Date.now();

let AUTH: Record<string, string>;
let projectId = "";
let pagesId = "";
let hoursId = "";
let rateId = "";

const createEntry = (values: Record<string, unknown>) =>
  request(app).post(`/api/projects/${projectId}/entries`).set(AUTH).send({ durationMinutes: 30, values });

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: OWNER,
      email: `computed_${ts}@example.com`,
      passwordHash: await hashPassword("Password123"),
      fullName: "Computed Owner",
      isEmailVerified: true,
    },
  });
  AUTH = { Authorization: `Bearer ${generateToken(OWNER)}` };

  projectId = (await prisma.project.create({ data: { userId: OWNER, name: `__computed_${ts}` } })).id;
  pagesId = (await prisma.entryField.create({ data: { projectId, name: "Pages", type: "NUMBER" } })).id;
  hoursId = (await prisma.entryField.create({ data: { projectId, name: "Hours", type: "NUMBER" } })).id;
  rateId = (
    await prisma.entryField.create({
      data: { projectId, name: "Rate", type: "COMPUTED", formula: `{${pagesId}} / {${hoursId}}` },
    })
  ).id;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: OWNER } }).catch(() => {});
});

describe("computed fields never block saving an entry", () => {
  it("saves an entry whose divisor is 0, with no Rate value → 201", async () => {
    const res = await createEntry({ [pagesId]: "10", [hoursId]: "0" });

    expect(res.status).toBe(201);
    expect(res.body.values[pagesId]).toBe(10);
    expect(res.body.values[rateId]).toBeUndefined();
    expect(await prisma.entryValue.count({ where: { entryId: res.body.id, fieldId: rateId } })).toBe(0);
  });

  it("saves an entry whose divisor is left blank → 201", async () => {
    const res = await createEntry({ [pagesId]: "10" });

    expect(res.status).toBe(201);
    expect(res.body.values[rateId]).toBeUndefined();
  });

  it("still works the value out when it can", async () => {
    const res = await createEntry({ [pagesId]: "12", [hoursId]: "3" });

    expect(res.status).toBe(201);
    expect(res.body.values[rateId]).toBe(4);
  });

  it("clears an old result when an update makes the formula unanswerable", async () => {
    const created = await createEntry({ [pagesId]: "8", [hoursId]: "2" });
    expect(created.body.values[rateId]).toBe(4);

    const updated = await request(app)
      .put(`/api/entries/${created.body.id}`)
      .set(AUTH)
      .send({ values: { [hoursId]: "0" } });

    expect(updated.status).toBe(200);
    expect(await prisma.entryValue.count({ where: { entryId: created.body.id, fieldId: rateId } })).toBe(0);
  });

  it("statistics over the computed field skip the entries without a value", async () => {
    // Rate values stored so far: 4 (12/3). The updated entry was cleared.
    const res = await request(app)
      .post(`/api/projects/${projectId}/custom-statistics`)
      .set(AUTH)
      .send({ name: "Average rate", expression: "AVG(Rate)" });

    expect(res.status).toBe(201);
    expect(res.body.error).toBeNull();
    expect(res.body.value).toBe(4);
  });
});
