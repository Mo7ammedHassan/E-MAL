import { Express } from "express";
import swaggerUi from "swagger-ui-express";
import { readFileSync } from "fs";
import path from "path";
import environment from "./environment";

export default function swaggerDocs(app: Express): void {
  if (environment.NODE_ENV === "production") {
    return;
  }

  const specPath = path.resolve(__dirname, "../../swagger/e-mall.openapi.json");
  const swaggerDocument = JSON.parse(readFileSync(specPath, "utf-8"));

  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));

  if (environment.NODE_ENV !== "test") {
    console.log(
      `Swagger docs available at http://localhost:${environment.PORT}/api-docs`,
    );
  }
}
