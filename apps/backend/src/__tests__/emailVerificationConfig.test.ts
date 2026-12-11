import { describe, it, expect, afterEach, afterAll } from "vitest";
import request from "supertest";
import app from "../app.js";
import prisma from "../prisma.js";
import { isEmailConfigured } from "../utils/email.js";

/**
 * Audit 2026-12-11, H3: registration decided whether email was set up by
 * checking only Resend and Gmail, while the sender prefers Brevo. With only
 * BREVO_API_KEY set, every new account was auto-verified as if in dev mode.
 */

const PROVIDER_KEYS = ["BREVO_API_KEY", "RESEND_API_KEY", "GMAIL_USER", "GMAIL_APP_PASSWORD"] as const;
const saved = Object.fromEntries(PROVIDER_KEYS.map((key) => [key, process.env[key]]));
const ts = Date.now();
const createdEmails: string[] = [];

function clearProviders() {
  for (const key of PROVIDER_KEYS) delete process.env[key];
}

afterEach(() => {
  clearProviders();
  for (const key of PROVIDER_KEYS) if (saved[key] !== undefined) process.env[key] = saved[key];
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: createdEmails } } }).catch(() => {});
});

describe("isEmailConfigured", () => {
  it("is false with no provider", () => {
    clearProviders();
    expect(isEmailConfigured()).toBe(false);
  });

  it.each([
    ["Brevo", { BREVO_API_KEY: "xkeysib-test" }],
    ["Resend", { RESEND_API_KEY: "re_test" }],
    ["Gmail", { GMAIL_USER: "a@example.com", GMAIL_APP_PASSWORD: "pw" }],
  ])("is true with %s", (_name, env) => {
    clearProviders();
    Object.assign(process.env, env);
    expect(isEmailConfigured()).toBe(true);
  });

  it("is false with only half of the Gmail pair", () => {
    clearProviders();
    process.env.GMAIL_USER = "a@example.com";
    expect(isEmailConfigured()).toBe(false);
  });
});

describe("registration and email verification", () => {
  const register = (label: string) => {
    const email = `verify_${label}_${ts}@example.com`;
    createdEmails.push(email);
    return request(app)
      .post("/api/auth/register")
      .send({ fullName: "Verify Test", email, password: "Password123" });
  };

  it("does not auto-verify when only Brevo is configured", async () => {
    clearProviders();
    process.env.BREVO_API_KEY = "xkeysib-test";

    const res = await register("brevo");

    expect(res.status).toBe(201);
    expect(res.body.message).not.toMatch(/dev mode/);
    expect(res.body.verificationRequired).toBe(true);
    const user = await prisma.user.findUnique({ where: { id: res.body.user.id } });
    expect(user?.isEmailVerified).toBe(false);
    expect(user?.emailVerificationToken).toBeTruthy();
  });

  it("auto-verifies when no provider is configured (local development)", async () => {
    clearProviders();

    const res = await register("dev");

    expect(res.status).toBe(201);
    expect(res.body.verificationRequired).toBe(false);
    const user = await prisma.user.findUnique({ where: { id: res.body.user.id } });
    expect(user?.isEmailVerified).toBe(true);
  });
});
