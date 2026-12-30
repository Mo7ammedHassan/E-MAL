import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import environment from "../src/config/environment";
import {
  createStoreProductSchema,
} from "../src/apis/store/products/validations/store-product.validation";
import { updateStoreOrderSchema } from "../src/apis/store/validations/store-order.validation";
import { disconnectTestDb, resetTestDatabase } from "./helpers/test-db";

describe("Batch 23 — Dependency Upgrades, Validation Bounds & /ready Hardening", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("caps Zod validation error output to at most 10 issues", async () => {
    const res = await request(app)
      .post("/auth/register")
      .send({
        name: "Valid Name",
        email: "not-an-email",
        password: "short",
        phoneNumber: "bad",
      });
    expect(res.status).toBe(400);

    // Trigger >15 Zod issues via oversized tags array of non-strings.
    const invalidTags = Array.from({ length: 25 }, () => 123);
    const fakeId = "507f1f77bcf86cd799439011";
    const parsed = createStoreProductSchema.safeParse({
      name: "P",
      categoryId: fakeId,
      variants: [{ sku: "S1", price: 10 }],
      tags: invalidTags,
    });
    expect(parsed.success).toBe(false);

    const storeRes = await request(app)
      .post("/auth/register")
      .send({ name: "", email: "bad", password: "1", phoneNumber: "x" });
    expect(storeRes.status).toBe(400);
    // Use globalErrorHandler directly by hitting middleware via synthetic oversized ZodError on /store or schema check.
    const { default: validate } = await import(
      "../src/middlewares/validate-body.middleware"
    );
    const middleware = validate(createStoreProductSchema);
    let capturedErr: any;
    middleware(
      {
        body: {
          name: "P",
          categoryId: fakeId,
          variants: [{ sku: "S1", price: 10 }],
          tags: invalidTags,
        },
      } as any,
      {} as any,
      (err: any) => {
        capturedErr = err;
      },
    );
    expect(capturedErr?.statusCode).toBe(400);
    // Each Zod 4 issue message for wrong type contains "expected string, received number".
    const occurrences = (
      String(capturedErr.message).match(/expected string/g) || []
    ).length;
    expect(occurrences).toBeLessThanOrEqual(10);
    expect(occurrences).toBeGreaterThan(0);
  });

  it("enforces max bounds on product variants/images/tags/attributes and order missingItems", () => {
    const fakeId = "507f1f77bcf86cd799439011";
    const validVariant = { sku: "SKU-1", price: 10 };

    expect(
      createStoreProductSchema.safeParse({
        name: "P",
        categoryId: fakeId,
        variants: Array.from({ length: 51 }, (_, i) => ({ sku: `S-${i}`, price: 10 })),
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        name: "P",
        categoryId: fakeId,
        variants: [validVariant],
        images: Array.from({ length: 21 }, (_, i) => `https://img/${i}.png`),
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        name: "P",
        categoryId: fakeId,
        variants: [
          {
            ...validVariant,
            images: Array.from({ length: 21 }, (_, i) => `https://img/${i}.png`),
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        name: "P",
        categoryId: fakeId,
        variants: [validVariant],
        tags: Array.from({ length: 31 }, (_, i) => `tag-${i}`),
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        name: "P",
        categoryId: fakeId,
        variants: [
          {
            ...validVariant,
            attributes: Array.from({ length: 31 }, (_, i) => ({
              name: `k${i}`,
              value: `v${i}`,
            })),
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      updateStoreOrderSchema.safeParse({
        status: "rejected",
        missingItems: Array.from({ length: 101 }, () => ({
          orderItemId: fakeId,
          reason: "out",
        })),
      }).success,
    ).toBe(false);
  });

  it("rejects emails longer than 254 characters on auth and store schemas", async () => {
    const longEmail = `${"a".repeat(250)}@example.com`;
    expect(longEmail.length).toBeGreaterThan(254);

    const reg = await request(app).post("/auth/register").send({
      name: "Long Email",
      email: longEmail,
      password: "StrongPassword!1",
    });
    expect(reg.status).toBe(400);

    const login = await request(app).post("/auth/login").send({
      email: longEmail,
      password: "StrongPassword!1",
    });
    expect(login.status).toBe(400);

    const forgot = await request(app).post("/auth/forgot-password").send({
      email: longEmail,
    });
    expect(forgot.status).toBe(400);

    const resend = await request(app)
      .post("/auth/send-code-email-verification")
      .send({ email: longEmail });
    expect(resend.status).toBe(400);
  });

  it("returns minimal /ready payload in production and full telemetry in non-production", async () => {
    const devRes = await request(app).get("/ready");
    expect(devRes.status).toBe(200);
    expect(devRes.body.checks.cache).toBeDefined();
    expect(devRes.body.checks.queue).toBeDefined();
    expect(devRes.body.metrics).toBeDefined();

    const prevEnv = environment.NODE_ENV;
    (environment as any).NODE_ENV = "production";
    try {
      const prodRes = await request(app).get("/ready");
      expect(prodRes.status).toBe(200);
      expect(prodRes.body.status).toBe("ready");
      expect(prodRes.body.checks).toEqual({ mongodb: "ok" });
      expect(prodRes.body.metrics).toBeUndefined();
    } finally {
      (environment as any).NODE_ENV = prevEnv;
    }
  });

  it("removes dead uuid dependency from package.json", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    );
    expect(pkg.dependencies?.uuid).toBeUndefined();
    expect(pkg.devDependencies?.["@types/uuid"]).toBeUndefined();
  });
});
