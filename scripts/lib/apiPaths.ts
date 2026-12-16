import { readdirSync, statSync } from "fs";
import path from "path";

export function walkRouteFiles(dir: string): string[] {
  const files: string[] = [];

  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      files.push(...walkRouteFiles(fullPath));
    } else if (entry === "route.ts") {
      files.push(fullPath);
    }
  }

  return files;
}

export function toApiPath(apiRoot: string, filePath: string) {
  const relative = path.relative(apiRoot, filePath);
  const segments = relative.split(path.sep).slice(0, -1);
  return `/api/${segments.join("/")}`;
}
