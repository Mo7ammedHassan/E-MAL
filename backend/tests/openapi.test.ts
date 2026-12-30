import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { API_ROUTERS } from "../src/app";
import { discoverExpressRoutes } from "../src/scripts/generate-openapi";
import { ALL_API_TAGS } from "./helpers/route-coverage";

describe("OpenAPI 3.1 Specification Parity & Security Hygiene", () => {
  const specPath = path.resolve(__dirname, "../swagger/e-mall.openapi.json");
  const rawJson = fs.readFileSync(specPath, "utf-8");
  const spec = JSON.parse(rawJson);

  it("uses OpenAPI 3.1.0 and matches 100% of live Express routes", () => {
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.components?.securitySchemes?.bearerAuth).toBeTruthy();
    expect(spec.components?.schemas?.ErrorResponse).toBeTruthy();

    const liveRoutes = discoverExpressRoutes(API_ROUTERS).map(
      (r) => `${r.method.toUpperCase()} ${r.path}`,
    );

    const specRoutes: string[] = [];
    for (const [routePath, methods] of Object.entries<any>(spec.paths || {})) {
      for (const method of Object.keys(methods)) {
        specRoutes.push(`${method.toUpperCase()} ${routePath}`);
      }
    }

    expect(new Set(specRoutes)).toEqual(new Set(liveRoutes));
    expect(new Set(ALL_API_TAGS)).toEqual(
      new Set(API_ROUTERS.map((r) => r.tag)),
    );
    expect(Object.keys(spec.paths || {})).toHaveLength(96);
    expect(liveRoutes).toHaveLength(115);
  });

  it("declares every path parameter and contains zero JWTs, secrets, or personal PII", () => {
    for (const [routePath, methods] of Object.entries<any>(spec.paths || {})) {
      const expectedParams = Array.from(
        routePath.matchAll(/\{([A-Za-z0-9_]+)\}/g),
      ).map((m) => m[1]);

      for (const [method, op] of Object.entries<any>(methods)) {
        const declared = (op.parameters || [])
          .filter((p: any) => p.in === "path")
          .map((p: any) => p.name);
        for (const name of expectedParams) {
          expect(
            declared,
            `${method.toUpperCase()} ${routePath} missing path param {${name}}`,
          ).toContain(name);
        }
      }
    }

    // No hardcoded JWTs (eyJ...), real Mongo ObjectIds, or any email addresses
    expect(rawJson).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
    expect(rawJson).not.toMatch(/[a-f0-9]{24}/i);
    expect(rawJson).not.toMatch(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
    );
  });

  it("gives every operation a clear human-readable name, description, and documented tag", () => {
    for (const tag of spec.tags || []) {
      expect(
        tag.description && tag.description.trim().length >= 15,
        `Tag ${tag.name} is missing a clear description`,
      ).toBe(true);
    }

    for (const [routePath, methods] of Object.entries<any>(spec.paths || {})) {
      for (const [method, op] of Object.entries<any>(methods)) {
        const rawFallback = `${method.toUpperCase()} ${routePath}`;
        expect(
          op.summary && op.summary.trim().length >= 3 && op.summary !== rawFallback,
          `${rawFallback} is missing a clear summary (got "${op.summary}")`,
        ).toBe(true);
        expect(
          op.description && op.description.trim().length >= 15,
          `${rawFallback} is missing a description`,
        ).toBe(true);
      }
    }
  });
});
