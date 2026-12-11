import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import request from "supertest";

// Record verification emails instead of sending them.
const sent = vi.hoisted(() => [] as { to: string; token: string }[]);
vi.mock("../utils/email.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/email.js")>();
  return {
    ...actual,
    isEmailConfigured: () => true,
    sendVerificationEmail: vi.fn(async (to: string, token: string) => {
      sent.push({ to, token });
    }),
  };
});

import app from "../app.js";
import prisma from "../prisma.js";
import { VERIFICATION_LINK_MINUTES } from "../utils/email.js";

/**
 * Verification links last VERIFICATION_LINK_MINUTES. Registering again is
 * refused for an address that already has an account, so once a link expires
 * a sign-in with the right password must send a fresh one.
 */

const ts = Date.now();
const email = `verifylink_${ts}@example.com`;
const password = "Password123";

beforeEach(() => {
  sent.length = 0;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email } }).catch(() => {});
});

const login = () => request(app).post("/api/auth/login").send({ email, password });

describe("email verification link lifetime", () => {
  it("is 7 minutes", () => {
    expect(VERIFICATION_LINK_MINUTES).toBe(7);
  });

  it("registers with a link that expires in 7 minutes", async () => {
    const before = Date.now();
    const res = await request(app)
      .post("/api/auth/register")
      .send({ fullName: "Link Test", email, password });

    expect(res.status).toBe(201);
    expect(res.body.verificationRequired).toBe(true);
    expect(sent).toHaveLength(1);

    const user = await prisma.user.findUnique({ where: { email } });
    const ms = user!.emailVerificationExpiry!.getTime() - before;
    expect(ms).toBeGreaterThan(6.9 * 60_000);
    expect(ms).toBeLessThanOrEqual(7 * 60_000 + 5_000);
  });

  it("does not resend while the link is still valid", async () => {
    const res = await login();

    expect(res.status).toBe(403);
    expect(res.body.verificationResent).toBeUndefined();
    expect(res.body.error).toMatch(/spam/i);
    expect(sent).toHaveLength(0);
  });

  it("sends a fresh link on sign-in once the old one has expired, and the fresh one works", async () => {
    await prisma.user.update({
      where: { email },
      data: { emailVerificationExpiry: new Date(Date.now() - 1000) },
    });

    const res = await login();
    expect(res.status).toBe(403);
    expect(res.body.verificationResent).toBe(true);
    expect(res.body.error).toMatch(/new one/i);
    expect(sent).toHaveLength(1);

    const verify = await request(app).post("/api/auth/verify-email").send({ token: sent[0].token });
    expect(verify.status).toBe(200);

    expect((await login()).status).toBe(200);
  });

  it("does not resend for a wrong password", async () => {
    await prisma.user.update({
      where: { email },
      data: { isEmailVerified: false, emailVerificationExpiry: new Date(Date.now() - 1000) },
    });

    const res = await request(app).post("/api/auth/login").send({ email, password: "WrongPass123" });

    expect(res.status).toBe(401);
    expect(sent).toHaveLength(0);
  });
});
