// Deprecated: temporary Postman-to-OpenAPI helper kept until Batch 14
// regenerates a clean OpenAPI 3.1 specification from the live Express routes.
const fs = require("fs");
const path = require("path");

const filePath = path.join(__dirname, "e-mall.openapi.json");
const jsonData = JSON.parse(fs.readFileSync(filePath, "utf8"));

function removeResponseHeaders(openApiDoc) {
  if (!openApiDoc || typeof openApiDoc !== "object" || !openApiDoc.paths) {
    return;
  }

  for (const pathItem of Object.values(openApiDoc.paths)) {
    if (!pathItem || typeof pathItem !== "object") continue;

    for (const operation of Object.values(pathItem)) {
      if (!operation || typeof operation !== "object" || !operation.responses) {
        continue;
      }

      for (const response of Object.values(operation.responses)) {
        if (response && typeof response === "object" && "headers" in response) {
          delete response.headers;
        }
      }
    }
  }
}

removeResponseHeaders(jsonData);

const outputPath = path.join(__dirname, "output.json");
fs.writeFileSync(outputPath, JSON.stringify(jsonData, null, 2) + "\n");
console.log("Response headers removed successfully. Output saved to output.json");
