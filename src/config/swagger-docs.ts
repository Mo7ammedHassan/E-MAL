import { Express } from "express";
import swaggerUi from "swagger-ui-express";
import { readFileSync } from "fs";
import path from "path";
import environment from "./environment";

export default function swaggerDocs(app: Express): void {
  if (environment.NODE_ENV === "production") {
    return;
  }

  const swaggerDocument = JSON.parse(
    readFileSync(path.resolve(__dirname, "../../swagger/output.json"), "utf-8"),
  );

  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));

  console.log(
    `Swagger docs available at http://localhost:${environment.PORT}/api-docs`,
  );
}
