import fs from "fs/promises";
import path from "path";

const templateCache = new Map<string, string>();
const inFlightLoads = new Map<string, Promise<string>>();
let diskReads = 0;

/**
 * Reads an HTML email template from disk ONCE per process and serves subsequent
 * calls from an in-memory cache (deduplicating concurrent initial loads).
 */
export async function loadEmailTemplate(filename: string): Promise<string> {
  const safeName = path.basename(filename);
  const cached = templateCache.get(safeName);
  if (cached !== undefined) {
    return cached;
  }

  const existingLoad = inFlightLoads.get(safeName);
  if (existingLoad) {
    return existingLoad;
  }

  const templatePath = path.join(__dirname, "../templates", safeName);
  const loadPromise = fs
    .readFile(templatePath, "utf-8")
    .then((content) => {
      diskReads += 1;
      templateCache.set(safeName, content);
      return content;
    })
    .finally(() => {
      inFlightLoads.delete(safeName);
    });

  inFlightLoads.set(safeName, loadPromise);
  return loadPromise;
}

export function getEmailTemplateCacheStats() {
  return {
    cachedCount: templateCache.size,
    cachedTemplates: Array.from(templateCache.keys()),
    diskReads,
  };
}

export function clearEmailTemplateCache(): void {
  templateCache.clear();
  inFlightLoads.clear();
  diskReads = 0;
}
