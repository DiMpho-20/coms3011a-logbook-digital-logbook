import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import crypto from "node:crypto";

// Google itself is replaced: these tests cover what the logbook does with
// the identity Google returns, not Google's OAuth endpoints.
const profiles = new Map<string, { sub: string; email: string; emailVerified: boolean; name: string | null }>();
vi.mock("../services/googleSignIn.js", () => ({
  isGoogleSignInConfigured: () => process.env.GOOGLE_LOGIN_REDIRECT_URI !== undefined,
  googleSignInUrl: (state: string) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
  exchangeGoogleCode: async (code: string) => {
    const profile = profiles.get(code);
    if (!profile) throw new Error("invalid_grant");
    return profile;
  },
}));

import app from "../app.js";
import prisma from "../prisma.js";
import { hashPassword, generateGoogleState, generateGoogleHandoffToken, verifyToken } from "../utils/auth.js";

const ts = Date.now();
const NONCE = `nonce_${crypto.randomBytes(12).toString("hex")}`;
const APP_URL = "http://app.test";
const createdEmails: string[] = [];

const email = (label: string) => {
  const value = `google_${label}_${ts}@example.com`;
  createdEmails.push(value);
  return value;
};

/** Run the callback for a Google profile and return the redirect's fragment. */
async function callback(profile: { sub: string; email: string; emailVerified?: boolean; name?: string | null }) {
  const code = crypto.randomUUID();
  profiles.set(code, { emailVerified: true, name: "Google Person", ...profile });
  const res = await request(app)
    .get("/api/auth/google/callback")
    .query({ code, state: generateGoogleState(NONCE) });
  expect(res.status).toBe(302);
  expect(res.headers.location.startsWith(`${APP_URL}/login#`)).toBe(true);
  return new URLSearchParams(res.headers.location.split("#")[1]);
}

/** The whole round trip: callback, then the page completing the sign-in. */
async function signIn(profile: Parameters<typeof callback>[0]) {
  const fragment = await callback(profile);
  const token = fragment.get("google");
  expect(token).toBeTruthy();
  return request(app).post("/api/auth/google/complete").send({ token, nonce: NONCE });
}

beforeAll(() => {
  process.env.GOOGLE_LOGIN_REDIRECT_URI = "http://api.test/api/auth/google/callback";
  process.env.APP_URL = APP_URL;
});

afterAll(async () => {
  delete process.env.GOOGLE_LOGIN_REDIRECT_URI;
  delete process.env.APP_URL;
  await prisma.user.deleteMany({ where: { email: { in: createdEmails } } }).catch(() => {});
});

beforeEach(() => profiles.clear());

describe("GET /auth/google/url", () => {
  it("answers 503 when Google sign-in is not configured", async () => {
    const saved = process.env.GOOGLE_LOGIN_REDIRECT_URI;
    delete process.env.GOOGLE_LOGIN_REDIRECT_URI;
    const res = await request(app).get("/api/auth/google/url").query({ nonce: NONCE });
    process.env.GOOGLE_LOGIN_REDIRECT_URI = saved;

    expect(res.status).toBe(503);
  });

  it("requires a nonce → 400", async () => {
    expect((await request(app).get("/api/auth/google/url")).status).toBe(400);
    expect((await request(app).get("/api/auth/google/url").query({ nonce: "short" })).status).toBe(400);
  });

  it("returns Google's sign-in address with a signed state", async () => {
    const res = await request(app).get("/api/auth/google/url").query({ nonce: NONCE });
    expect(res.status).toBe(200);
    expect(res.body.url).toMatch(/^https:\/\/accounts\.google\.com\/.*state=/);
  });
});

describe("Google callback", () => {
  it("creates a verified account with no password for a new person", async () => {
    const address = email("new");
    const res = await signIn({ sub: `sub-new-${ts}`, email: address.toUpperCase(), name: "New Person" });

    expect(res.status).toBe(200);
    expect(verifyToken(res.body.token)).not.toBeNull();
    expect(res.body.user.email).toBe(address);

    const user = await prisma.user.findUnique({ where: { email: address } });
    expect(user).toMatchObject({ fullName: "New Person", isEmailVerified: true, passwordHash: null, googleId: `sub-new-${ts}` });
  });

  it("signs the same person in again without creating a second account", async () => {
    const address = email("again");
    await signIn({ sub: `sub-again-${ts}`, email: address });
    const res = await signIn({ sub: `sub-again-${ts}`, email: address });

    expect(res.status).toBe(200);
    expect(await prisma.user.count({ where: { email: address } })).toBe(1);
  });

  it("links an existing email-and-password account and verifies it", async () => {
    const address = email("existing");
    const existing = await prisma.user.create({
      data: { email: address, passwordHash: await hashPassword("Password123"), fullName: "Existing", isEmailVerified: false },
    });

    const res = await signIn({ sub: `sub-existing-${ts}`, email: address });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(existing.id);
    const after = await prisma.user.findUnique({ where: { id: existing.id } });
    expect(after).toMatchObject({ googleId: `sub-existing-${ts}`, isEmailVerified: true });
    expect(after?.passwordHash).toBe(existing.passwordHash);
  });

  it("refuses to re-link an account already tied to another Google account", async () => {
    const address = email("conflict");
    await signIn({ sub: `sub-conflict-a-${ts}`, email: address });

    const fragment = await callback({ sub: `sub-conflict-b-${ts}`, email: address });
    expect(fragment.get("googleError")).toBe("conflict");
  });

  it("refuses a Google account whose email Google has not verified", async () => {
    const fragment = await callback({ sub: `sub-unverified-${ts}`, email: email("unverified"), emailVerified: false });
    expect(fragment.get("googleError")).toBe("unverified");
  });

  it("reports a cancelled consent screen as denied", async () => {
    const res = await request(app).get("/api/auth/google/callback").query({ error: "access_denied" });
    expect(res.headers.location).toBe(`${APP_URL}/login#googleError=denied`);
  });

  it("reports a forged or expired state as expired", async () => {
    const res = await request(app).get("/api/auth/google/callback").query({ code: "x", state: "not-a-state" });
    expect(res.headers.location).toBe(`${APP_URL}/login#googleError=expired`);
  });

  it("reports a code Google rejects as failed", async () => {
    const res = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "unknown-code", state: generateGoogleState(NONCE) });
    expect(res.headers.location).toBe(`${APP_URL}/login#googleError=failed`);
  });
});

describe("POST /auth/google/complete", () => {
  it("refuses the hand-off token with a different nonce (another browser) → 401", async () => {
    const fragment = await callback({ sub: `sub-nonce-${ts}`, email: email("nonce") });
    const res = await request(app)
      .post("/api/auth/google/complete")
      .send({ token: fragment.get("google"), nonce: "some-other-browser-nonce" });
    expect(res.status).toBe(401);
  });

  it("refuses a session token in place of a hand-off token → 401", async () => {
    const address = email("session");
    const signedIn = await signIn({ sub: `sub-session-${ts}`, email: address });
    const res = await request(app).post("/api/auth/google/complete").send({ token: signedIn.body.token, nonce: NONCE });
    expect(res.status).toBe(401);
  });

  it("a hand-off token is not accepted as a session", async () => {
    const user = await prisma.user.findFirstOrThrow({ where: { email: { in: createdEmails } } });
    expect(verifyToken(generateGoogleHandoffToken(user.id, NONCE))).toBeNull();
  });

  it("still asks for the two-factor code when 2FA is on", async () => {
    const address = email("twofactor");
    await signIn({ sub: `sub-2fa-${ts}`, email: address });
    await prisma.user.update({ where: { email: address }, data: { isTwoFactorEnabled: true, twoFactorSecret: "x" } });

    const res = await signIn({ sub: `sub-2fa-${ts}`, email: address });
    expect(res.status).toBe(200);
    expect(res.body.requiresTwoFactor).toBe(true);
    expect(res.body.token).toBeUndefined();
  });
});

describe("accounts with no password", () => {
  it("cannot sign in with a password, and get the normal refusal → 401", async () => {
    const address = email("nopassword");
    await signIn({ sub: `sub-nopw-${ts}`, email: address });
    const res = await request(app).post("/api/auth/login").send({ email: address, password: "Password123" });
    expect(res.status).toBe(401);
  });

  it("are told to set a password before deleting the account → 400", async () => {
    const address = email("delete");
    const signedIn = await signIn({ sub: `sub-delete-${ts}`, email: address });
    const res = await request(app)
      .delete("/api/auth/account")
      .set("Authorization", `Bearer ${signedIn.body.token}`)
      .send({ confirmPassword: "anything" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Forgot password/);
  });

  it("can set a password through the reset flow and then sign in with it", async () => {
    const address = email("reset");
    await signIn({ sub: `sub-reset-${ts}`, email: address });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: address } });

    const raw = crypto.randomBytes(32).toString("hex");
    const { hashToken } = await import("../utils/tokens.js");
    await prisma.passwordReset.create({
      data: { userId: user.id, tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await request(app).post("/api/auth/reset-password").send({ token: raw, newPassword: "NewPassword1" })).status).toBe(200);

    const login = await request(app).post("/api/auth/login").send({ email: address, password: "NewPassword1" });
    expect(login.status).toBe(200);
  });
});
