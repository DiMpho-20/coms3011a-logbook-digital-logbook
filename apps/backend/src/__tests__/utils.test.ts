import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

// ── computedFields ──────────────────────────────────────────────────────
import {
  affectedComputedFields,
  calculateComputedValues,
  uncomputedFields,
  validateFormula,
} from "../utils/computedFields.js";

type Field = { id: string; type: string; formula: string | null };

describe("calculateComputedValues", () => {
  it("returns an empty object when there are no COMPUTED fields", () => {
    const fields: Field[] = [{ id: "f1", type: "TEXT", formula: null }];
    expect(calculateComputedValues(fields, {})).toEqual({});
  });

  it("evaluates a simple addition formula", () => {
    const fields: Field[] = [
      { id: "hours", type: "NUMBER", formula: null },
      { id: "rate", type: "NUMBER", formula: null },
      { id: "total", type: "COMPUTED", formula: "{hours} * {rate}" },
    ];
    const values = { hours: 8, rate: 50 };
    const result = calculateComputedValues(fields, values);
    expect(result).toEqual({ total: 400 });
  });

  it("evaluates nested expressions with parentheses", () => {
    const fields: Field[] = [
      { id: "a", type: "NUMBER", formula: null },
      { id: "b", type: "NUMBER", formula: null },
      { id: "c", type: "COMPUTED", formula: "({a} + {b}) * 2" },
    ];
    expect(calculateComputedValues(fields, { a: 3, b: 7 })).toEqual({ c: 20 });
  });

  it("defaults missing values to 0", () => {
    const fields: Field[] = [
      { id: "x", type: "NUMBER", formula: null },
      { id: "sum", type: "COMPUTED", formula: "{x} + 10" },
    ];
    expect(calculateComputedValues(fields, {})).toEqual({ sum: 10 });
  });

  it("throws on invalid formula characters", () => {
    const fields: Field[] = [
      { id: "bad", type: "COMPUTED", formula: "alert(1)" },
    ];
    expect(() => calculateComputedValues(fields, {})).toThrow(/Invalid formula/);
  });

  // Audit 2026-12-11, H2: a result that is not a finite number used to throw,
  // which rejected the whole entry. It now leaves only that field empty.
  it("leaves a field out when its result is not finite, instead of throwing", () => {
    const fields: Field[] = [
      { id: "x", type: "NUMBER", formula: null },
      { id: "div", type: "COMPUTED", formula: "1 / {x}" },
    ];
    expect(calculateComputedValues(fields, { x: 0 })).toEqual({});
    expect(calculateComputedValues(fields, {})).toEqual({});
  });

  it("leaves out fields that depend on one with no result, and keeps the rest", () => {
    const fields: Field[] = [
      { id: "pages", type: "NUMBER", formula: null },
      { id: "hours", type: "NUMBER", formula: null },
      { id: "rate", type: "COMPUTED", formula: "{pages} / {hours}" },
      { id: "rateX2", type: "COMPUTED", formula: "{rate} * 2" },
      { id: "pagesX2", type: "COMPUTED", formula: "{pages} * 2" },
    ];
    expect(calculateComputedValues(fields, { pages: 10, hours: 0 })).toEqual({ pagesX2: 20 });
    expect(calculateComputedValues(fields, { pages: 10, hours: 0 }, ["rateX2"])).toEqual({});
    expect(calculateComputedValues(fields, { pages: 10, hours: 2 })).toEqual({ rate: 5, rateX2: 10, pagesX2: 20 });
  });

  it("uncomputedFields names the computed fields that got no result", () => {
    const fields: Field[] = [
      { id: "x", type: "NUMBER", formula: null },
      { id: "div", type: "COMPUTED", formula: "1 / {x}" },
      { id: "plus", type: "COMPUTED", formula: "{x} + 1" },
    ];
    const values = calculateComputedValues(fields, { x: 0 });
    expect(uncomputedFields(fields, values)).toEqual(["div"]);
  });

  it("allows computed fields to reference other computed fields", () => {
    const fields: Field[] = [
      { id: "a", type: "NUMBER", formula: null },
      { id: "double", type: "COMPUTED", formula: "{a} * 2" },
      { id: "quadruple", type: "COMPUTED", formula: "{double} * 2" },
    ];
    expect(calculateComputedValues(fields, { a: 5 })).toEqual({
      double: 10,
      quadruple: 20,
    });
  });
});

describe("validateFormula", () => {
  const fields: Field[] = [
    { id: "hours", type: "NUMBER", formula: null },
    { id: "rate", type: "NUMBER", formula: null },
    { id: "name", type: "TEXT", formula: null },
  ];

  it("accepts a valid formula referencing numeric fields", () => {
    expect(() => validateFormula("{hours} * {rate}", fields)).not.toThrow();
  });

  it("accepts a formula with constants and operators", () => {
    expect(() => validateFormula("({hours} + 5) * 2", fields)).not.toThrow();
  });

  it("rejects a formula that references a non-numeric field", () => {
    expect(() => validateFormula("{name}", fields)).toThrow(/numeric or computed fields/);
  });

  it("rejects a formula that is incomplete or unbalanced", () => {
    // These pass the character check but would fail on every entry saved.
    for (const formula of ["{hours} +", "({hours} * 2", "{hours} * * 2", "()"]) {
      expect(() => validateFormula(formula, fields)).toThrow(/incomplete or malformed/);
    }
  });

  it("rejects a formula that references an unknown field", () => {
    expect(() => validateFormula("{unknown}", fields)).toThrow(/numeric or computed fields/);
  });

  it("rejects a formula with invalid characters", () => {
    expect(() => validateFormula("{hours} + abc", fields)).toThrow(/arithmetic operators/);
  });

  it("accepts a formula that uses another computed field", () => {
    const withTotal = [...fields, { id: "pay", type: "COMPUTED", formula: "{hours} * {rate}" }];
    expect(() => validateFormula("{pay} * 1.15", withTotal)).not.toThrow();
  });

  it("rejects a computed field that uses itself", () => {
    const withTotal = [...fields, { id: "pay", type: "COMPUTED", formula: "{hours} * {rate}" }];
    expect(() => validateFormula("{pay} + 1", withTotal, "pay")).toThrow(/numeric or computed fields/);
  });

  it("rejects computed fields that depend on each other in a loop", () => {
    const loop = [
      ...fields,
      { id: "a", type: "COMPUTED", formula: "{hours} * 2" },
      { id: "b", type: "COMPUTED", formula: "{a} + 1" },
    ];
    // Editing a to read b would make a → b → a.
    expect(() => validateFormula("{b} * 2", loop, "a")).toThrow(/loop/);
  });
});

describe("affectedComputedFields", () => {
  const fields: Field[] = [
    { id: "hours", type: "NUMBER", formula: null },
    { id: "pay", type: "COMPUTED", formula: "{hours} * 50" },
    { id: "withTax", type: "COMPUTED", formula: "{pay} * 1.15" },
    { id: "rounded", type: "COMPUTED", formula: "{withTax} + 0" },
    { id: "unrelated", type: "COMPUTED", formula: "2 * 3" },
  ];

  it("includes a computed field and everything that uses it, however indirectly", () => {
    expect(affectedComputedFields("pay", fields).sort()).toEqual(["pay", "rounded", "withTax"]);
  });

  it("gives only the dependents for a number field", () => {
    expect(affectedComputedFields("hours", fields).sort()).toEqual(["pay", "rounded", "withTax"]);
  });

  it("is empty when nothing depends on the field", () => {
    expect(affectedComputedFields("hours", [{ id: "hours", type: "NUMBER", formula: null }])).toEqual([]);
  });
});

describe("calculateComputedValues — chains", () => {
  it("works out a computed field used before it is defined", () => {
    const fields: Field[] = [
      { id: "a", type: "NUMBER", formula: null },
      { id: "quadruple", type: "COMPUTED", formula: "{double} * 2" },
      { id: "double", type: "COMPUTED", formula: "{a} * 2" },
    ];
    expect(calculateComputedValues(fields, { a: 5 })).toEqual({ quadruple: 20, double: 10 });
  });

  it("ignores a stale stored value for a computed field it depends on", () => {
    const fields: Field[] = [
      { id: "a", type: "NUMBER", formula: null },
      { id: "double", type: "COMPUTED", formula: "{a} * 2" },
      { id: "quadruple", type: "COMPUTED", formula: "{double} * 2" },
    ];
    expect(calculateComputedValues(fields, { a: 5, double: 999 })).toEqual({ double: 10, quadruple: 20 });
  });

  it("limits the result to the requested fields", () => {
    const fields: Field[] = [
      { id: "a", type: "NUMBER", formula: null },
      { id: "double", type: "COMPUTED", formula: "{a} * 2" },
      { id: "quadruple", type: "COMPUTED", formula: "{double} * 2" },
      { id: "broken", type: "COMPUTED", formula: "1 / {a}" },
    ];
    expect(calculateComputedValues(fields, { a: 0 }, ["quadruple"])).toEqual({ quadruple: 0 });
  });

  it("throws on a loop rather than recursing forever", () => {
    const fields: Field[] = [
      { id: "x", type: "COMPUTED", formula: "{y} + 1" },
      { id: "y", type: "COMPUTED", formula: "{x} + 1" },
    ];
    expect(() => calculateComputedValues(fields, {})).toThrow(/refers back/);
  });
});

// ── auth utils ──────────────────────────────────────────────────────────

describe("auth utils", () => {
  // We test the real implementations (bcryptjs + jsonwebtoken)
  // since they are fast enough for unit tests and give us confidence.

  // Dynamically import to allow env override before module load
  let hashPassword: (pw: string) => Promise<string>;
  let comparePassword: (pw: string, hash: string) => Promise<boolean>;
  let generateToken: (userId: string, tokenVersion?: number) => string;
  let verifyToken: (token: string) => { userId: string; tokenVersion: number } | null;

  beforeEach(async () => {
    // Set a test secret before importing
    process.env.JWT_SECRET = "test-secret-for-unit-tests";
    // Re-import to pick up the env var (vitest caches modules, so use vi.importActual)
    const mod = await import("../utils/auth.js");
    hashPassword = mod.hashPassword;
    comparePassword = mod.comparePassword;
    generateToken = mod.generateToken;
    verifyToken = mod.verifyToken;
  });

  it("hashPassword returns a bcrypt hash string", async () => {
    const hash = await hashPassword("MyPassword123");
    expect(hash).toMatch(/^\$2[aby]\$/); // bcrypt prefix
    expect(hash.length).toBeGreaterThan(50);
  });

  it("comparePassword returns true for matching password", async () => {
    const hash = await hashPassword("MatchMe");
    expect(await comparePassword("MatchMe", hash)).toBe(true);
  });

  it("comparePassword returns false for wrong password", async () => {
    const hash = await hashPassword("Correct");
    expect(await comparePassword("Wrong", hash)).toBe(false);
  });

  it("generateToken produces a valid JWT string", () => {
    const token = generateToken("user-123");
    expect(typeof token).toBe("string");
    // JWT has three base64url-encoded parts separated by dots
    expect(token.split(".")).toHaveLength(3);
  });

  it("verifyToken extracts the userId from a valid token", () => {
    const token = generateToken("user-abc");
    const payload = verifyToken(token);
    expect(payload).not.toBeNull();
    expect(payload!.userId).toBe("user-abc");
  });

  it("verifyToken returns null for an invalid token", () => {
    expect(verifyToken("not.a.valid-jwt")).toBeNull();
  });

  it("verifyToken returns null for a tampered token", () => {
    const token = generateToken("user-1");
    // Flip the last character to corrupt the signature
    const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    expect(verifyToken(tampered)).toBeNull();
  });

  it("carries the account's token version, and reads it back", () => {
    expect(verifyToken(generateToken("user-abc", 7))).toEqual({ userId: "user-abc", tokenVersion: 7 });
  });

  it("reads a token minted before versions existed as version 0", () => {
    // What every browser held the day the column was added: no `ver` claim at
    // all. Reading it as 0 — the column's default — is what stopped the change
    // from signing everybody out.
    const legacy = jwt.sign({ userId: "user-legacy" }, process.env.JWT_SECRET!, { expiresIn: "7d" });
    expect(verifyToken(legacy)).toEqual({ userId: "user-legacy", tokenVersion: 0 });
  });

  it("reads a version it cannot trust as 0 rather than using it", () => {
    const odd = jwt.sign({ userId: "user-odd", ver: "7" }, process.env.JWT_SECRET!, { expiresIn: "7d" });
    expect(verifyToken(odd)).toEqual({ userId: "user-odd", tokenVersion: 0 });
  });
});

// ── entryFormat ─────────────────────────────────────────────────────────

describe("createFormatVersion", () => {
  let createFormatVersion: typeof import("../utils/entryFormat.js").createFormatVersion;

  beforeEach(async () => {
    const mod = await import("../utils/entryFormat.js");
    createFormatVersion = mod.createFormatVersion;
  });

  function makeMockPrisma(
    fields: any[],
    latestVersion: { version: number } | null,
  ) {
    const client = {
      entryField: {
        findMany: vi.fn().mockResolvedValue(fields),
      },
      entryFormatVersion: {
        findFirst: vi.fn().mockResolvedValue(latestVersion),
        create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: "fv-1", ...data })),
      },
    };
    // createFormatVersion reads and writes inside one transaction (BUG-001);
    // run the callback against the same client so the assertions on the spies
    // above still see every query it makes.
    return {
      ...client,
      $transaction: (run: (tx: unknown) => unknown) => run(client),
    } as any;
  }

  it("creates version 1 when no previous versions exist", async () => {
    const now = new Date("2026-09-01T00:00:00Z");
    const fields = [
      { id: "f1", projectId: "p1", name: "Hours", type: "NUMBER", required: false, formula: null, archivedAt: null, createdAt: now, updatedAt: now },
    ];
    const prisma = makeMockPrisma(fields, null);

    const result = await createFormatVersion(prisma, "p1");

    expect(prisma.entryField.findMany).toHaveBeenCalledWith({
      where: { projectId: "p1", archivedAt: null },
      orderBy: { createdAt: "asc" },
    });
    expect(prisma.entryFormatVersion.findFirst).toHaveBeenCalledWith({
      where: { projectId: "p1" },
      orderBy: { version: "desc" },
    });
    expect(result.version).toBe(1);
    expect(result.projectId).toBe("p1");
    expect(Array.isArray(result.fields)).toBe(true);
    expect(result.fields).toHaveLength(1);
    if (Array.isArray(result.fields)) {
      expect(result.fields[0].name).toBe("Hours");
    }
  });

  it("increments version from the latest", async () => {
    const now = new Date();
    const fields = [
      { id: "f1", projectId: "p1", name: "A", type: "TEXT", required: true, formula: null, archivedAt: null, createdAt: now, updatedAt: now },
      { id: "f2", projectId: "p1", name: "B", type: "NUMBER", required: false, formula: null, archivedAt: null, createdAt: now, updatedAt: now },
    ];
    const prisma = makeMockPrisma(fields, { version: 5 });

    const result = await createFormatVersion(prisma, "p1");

    expect(result.version).toBe(6);
    expect(result.fields).toHaveLength(2);
  });

  it("excludes archived fields from the snapshot", async () => {
    const prisma = makeMockPrisma([], null);

    const result = await createFormatVersion(prisma, "p1");

    expect(result.version).toBe(1);
    expect(result.fields).toHaveLength(0);
  });
});
