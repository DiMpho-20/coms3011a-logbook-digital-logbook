import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import crypto from "node:crypto";
import { registerSchema, loginSchema, forgotPasswordSchema } from "@logbook/shared";
import app from "../app.js";
import prisma from "../prisma.js";
import { hashPassword } from "../utils/auth.js";

/**
 * Email addresses are compared without regard to case (audit 2026-12-11, H1).
 *
 * Before the fix, "Mixed.Case@Example.com" and "mixed.case@example.com" were
 * two different accounts, and signing in with the "wrong" capitals failed.
 */

const ts = Date.now();
const PASSWORD = "Password123";
const TYPED_EMAIL = `  Case.Test_${ts}@Example.COM `;
const STORED_EMAIL = `case.test_${ts}@example.com`;

// An account saved before the fix, with capitals still in the column.
const LEGACY_ID = crypto.randomUUID();
const LEGACY_EMAIL = `Legacy.Case_${ts}@Example.com`;

const createdIds: string[] = [LEGACY_ID];

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: LEGACY_ID,
      email: LEGACY_EMAIL,
      passwordHash: await hashPassword(PASSWORD),
      fullName: "Legacy Case User",
      isEmailVerified: true,
    },
  });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: createdIds } } }).catch(() => {});
});

describe("shared auth schemas normalise email", () => {
  it.each([
    ["register", registerSchema, { fullName: "Some One", password: PASSWORD }],
    ["login", loginSchema, { password: PASSWORD }],
    ["forgot password", forgotPasswordSchema, {}],
  ] as const)("%s trims and lowercases the address", (_name, schema, rest) => {
    const parsed = schema.parse({ ...rest, email: "  Some.One@Example.COM " });
    expect(parsed.email).toBe("some.one@example.com");
  });

  it("still rejects an address that is not an email", () => {
    expect(loginSchema.safeParse({ email: "  NOT-AN-EMAIL ", password: "x" }).success).toBe(false);
  });
});

describe("auth routes ignore email case", () => {
  it("register stores the address in lowercase", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ fullName: "Case Test", email: TYPED_EMAIL, password: PASSWORD });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(STORED_EMAIL);
    createdIds.push(res.body.user.id);
  });

  it("refuses a second account for the same address in different case → 409", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ fullName: "Case Test", email: STORED_EMAIL.toUpperCase(), password: PASSWORD });

    expect(res.status).toBe(409);
    expect(await prisma.user.count({ where: { email: { equals: STORED_EMAIL, mode: "insensitive" } } })).toBe(1);
  });

  it("signs in whatever capitals are typed", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: STORED_EMAIL.toUpperCase(), password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
  });

  it("signs in an older account that was saved with capitals", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: LEGACY_EMAIL.toLowerCase(), password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(LEGACY_ID);
  });

  it("refuses to register the lowercase twin of an older capitalised account → 409", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ fullName: "Twin", email: LEGACY_EMAIL.toLowerCase(), password: PASSWORD });

    expect(res.status).toBe(409);
  });

  it("forgot-password finds the account regardless of case", async () => {
    const res = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: LEGACY_EMAIL.toUpperCase() });

    expect(res.status).toBe(200);
    expect(await prisma.passwordReset.count({ where: { userId: LEGACY_ID } })).toBe(1);
  });
});
