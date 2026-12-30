import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { API_ROUTERS, app } from "../src/app";
import { createStoreProductSchema } from "../src/apis/store/products/validations/store-product.validation";
import { createStoreSchema } from "../src/apis/store/validations/create-store.validation";
import { sendEmail, sentEmailsInTest } from "../src/apis/auth/services/email.service";
import { disconnectTestDb, resetTestDatabase } from "./helpers/test-db";

describe("Batch 24 — Full Rate Limiting, NoSQL Guard, Image URLs, XSS & nodemailer 11", () => {
  beforeEach(async () => {
    sentEmailsInTest.length = 0;
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("configures rate limiting across all mounted routers (auth & user use per-route limiters)", () => {
    const perRouteLimited = new Set(["/auth", "/user"]);
    for (const entry of API_ROUTERS) {
      if (perRouteLimited.has(entry.prefix)) continue;
      expect(
        "limiterMax" in entry && typeof entry.limiterMax === "number" && entry.limiterMax > 0,
        `Router ${entry.prefix} must configure limiterMax`,
      ).toBe(true);
    }
  });

  it("blocks NoSQL operator keys, dotted keys, prototype keys, and nested query objects while allowing '$' in normal strings", async () => {
    // Mongo operator in body -> 400
    const bodyOp = await request(app)
      .post("/auth/login")
      .send({ email: { $ne: "" }, password: "StrongPassword!1" });
    expect(bodyOp.status).toBe(400);
    expect(bodyOp.body.message).toMatch(/forbidden key/i);

    // Dotted key in body -> 400
    const dottedBody = await request(app)
      .post("/auth/login")
      .send({ "user.email": "x@example.com", password: "StrongPassword!1" });
    expect(dottedBody.status).toBe(400);

    // Prototype pollution key in raw JSON -> 400
    const protoBody = await request(app)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email":"a@b.com","password":"StrongPassword!1","__proto__":{"isAdmin":true}}');
    expect(protoBody.status).toBe(400);

    // Bracketed operator & prototype keys under Express 5 simple parser -> blocked by nosqlSanitize directly.
    const queryOp = await request(app).get("/categories?search[$ne]=abc");
    expect(queryOp.status).toBe(400);
    expect(queryOp.body.message).toMatch(/invalid query parameter/i);

    const queryProto = await request(app).get("/categories?__proto__[x]=1");
    expect(queryProto.status).toBe(400);
    expect(queryProto.body.message).toMatch(/invalid query parameter/i);

    // Dotted query key -> 400
    const queryDot = await request(app).get("/products?a.b=1");
    expect(queryDot.status).toBe(400);
    expect(queryDot.body.message).toMatch(/invalid query parameter/i);

    // Payment webhook bypasses req.body scan so signature verification runs first (401, not 400).
    const webhookDotted = await request(app)
      .post("/payments/webhook")
      .set("Content-Type", "application/json")
      .send({ data: { "card.brand": "visa" } });
    expect([401, 503]).toContain(webhookDotted.status);

    // '$' in normal string values remains allowed (handled safely by $literal in GET /products).
    const normalVal = await request(app).get("/products?color=$$UNDEF");
    expect(normalVal.status).toBe(200);
  });

  it("rejects unsafe/inline image URLs and oversized URLs while accepting valid http(s) URLs", () => {
    const fakeId = "507f1f77bcf86cd799439011";
    const baseProduct = {
      name: "Shirt",
      categoryId: fakeId,
      variants: [{ sku: "S-1", price: 100 }],
    };

    expect(
      createStoreProductSchema.safeParse({
        ...baseProduct,
        images: ["javascript:alert(1)"],
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        ...baseProduct,
        images: ["data:text/html,<script>alert(1)</script>"],
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        ...baseProduct,
        variants: [
          {
            sku: "S-1",
            price: 100,
            imageUrl: `data:image/png;base64,${"A".repeat(200)}`,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        ...baseProduct,
        images: [`https://cdn.example.com/${"a".repeat(1000)}.png`],
      }).success,
    ).toBe(false);

    expect(
      createStoreProductSchema.safeParse({
        ...baseProduct,
        images: ["https://cdn.example.com/shirt.png"],
        variants: [
          {
            sku: "S-1",
            price: 100,
            imageUrl: "https://cdn.example.com/shirt-var.png",
            images: ["https://cdn.example.com/shirt-var-2.png"],
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      createStoreSchema.safeParse({
        name: "My Store",
        email: "store@example.com",
        categoryId: fakeId,
        logo: "javascript:alert(1)",
      }).success,
    ).toBe(false);

    expect(
      createStoreSchema.safeParse({
        name: "My Store",
        email: "store@example.com",
        categoryId: fakeId,
        logo: "https://trusted.com@evil.com/logo.png",
      }).success,
    ).toBe(false);

    expect(
      createStoreSchema.safeParse({
        name: "My Store",
        email: "store@example.com",
        categoryId: fakeId,
        logo: "https://cdn.example.com/logo.png",
      }).success,
    ).toBe(true);
  });

  it("sanitizes XSS payloads in body text while preserving passwords", async () => {
    const { default: xssMiddleware } = await import("../src/middlewares/xss");
    const req: any = {
      body: {
        name: '<script>alert("x")</script>Hello',
        password: "<script>KeepRaw!1</script>",
        imageUrl: "https://cdn.example.com/a.png?x=1&y=2",
      },
    };
    xssMiddleware(req, {} as any, () => {});
    expect(req.body.name).not.toContain("<script>");
    expect(req.body.password).toBe("<script>KeepRaw!1</script>");
    expect(req.body.imageUrl).toBe("https://cdn.example.com/a.png?x=1&y=2");
  });

  it("uses nodemailer >= 11 and guards recipient email length", async () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    );
    const major = Number(String(pkg.dependencies.nodemailer).replace(/^\D*/, "").split(".")[0]);
    expect(major).toBeGreaterThanOrEqual(11);

    await sendEmail({
      to: "user@example.com",
      subject: "Test",
      text: "Hello",
    });
    expect(sentEmailsInTest).toHaveLength(1);

    await expect(
      sendEmail({
        to: `${"a".repeat(250)}@example.com`,
        subject: "Test",
        text: "Too long",
      }),
    ).rejects.toThrow(/invalid recipient email/i);
  });
});
