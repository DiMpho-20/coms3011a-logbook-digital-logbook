import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import crypto from "node:crypto";
import app from "../app.js";
import prisma from "../prisma.js";
import { hashPassword, generateToken } from "../utils/auth.js";

/**
 * Audit 2026-12-11, M2: an id that is not a UUID used to reach Prisma, fail
 * there, and come back as a 500 "Failed to ..." from the controller. It now
 * answers 404, like an id that matches nothing.
 */

const USER = crypto.randomUUID();
let AUTH: Record<string, string>;
let projectId = "";

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: USER,
      email: `malformed_${Date.now()}@example.com`,
      passwordHash: await hashPassword("Password123"),
      fullName: "Malformed Ids",
      isEmailVerified: true,
    },
  });
  AUTH = { Authorization: `Bearer ${generateToken(USER)}` };
  projectId = (await prisma.project.create({ data: { userId: USER, name: `__malformed_${Date.now()}` } })).id;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: USER } }).catch(() => {});
});

describe("malformed ids answer 404, not 500", () => {
  const cases: [string, string, () => string, object?][] = [
    ["GET", "project", () => "/api/projects/abc"],
    ["GET", "project time summary", () => "/api/projects/abc/time-summary"],
    ["PUT", "project", () => "/api/projects/abc", { name: "x" }],
    ["DELETE", "project", () => "/api/projects/abc"],
    ["GET", "project entries", () => "/api/projects/abc/entries"],
    ["PUT", "entry", () => "/api/entries/abc", { durationMinutes: 1 }],
    ["DELETE", "entry", () => "/api/entries/abc"],
    ["GET", "entry versions", () => "/api/entries/abc/versions"],
    ["GET", "entry fields", () => "/api/projects/abc/entry-fields"],
    ["PUT", "entry field", () => "/api/entry-fields/abc", { name: "x" }],
    ["DELETE", "entry field", () => "/api/entry-fields/abc"],
    ["GET", "custom statistics", () => "/api/projects/abc/custom-statistics"],
    ["GET", "custom statistic", () => `/api/projects/${projectId}/custom-statistics/abc`],
    ["GET", "automation rules", () => "/api/projects/abc/automation-rules"],
    ["GET", "automation rule", () => `/api/projects/${projectId}/automation-rules/abc`],
    ["DELETE", "tag", () => "/api/tags/abc"],
  ];

  it.each(cases)("%s %s", async (method, _name, path, body) => {
    const call = request(app)[method.toLowerCase() as "get" | "put" | "delete"](path()).set(AUTH);
    const res = await (body ? call.send(body) : call);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  // The id check runs before requireAuth, so a malformed id is a 404 even
  // without a token. That reveals nothing: no lookup happens. A well-formed
  // id still needs a token.
  it("answers a malformed id without a token with 404, and a real one with 401", async () => {
    expect((await request(app).get("/api/projects/abc")).status).toBe(404);
    expect((await request(app).get(`/api/projects/${projectId}`)).status).toBe(401);
  });

  it("a well-formed id still reaches the controller", async () => {
    const res = await request(app).get(`/api/projects/${projectId}`).set(AUTH);
    expect(res.status).toBe(200);
  });
});
