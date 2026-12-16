import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import http from "./http";
import schema from "./schema";
import { FAMILY_HISTORY_CONTROL_TOOLS, FAMILY_HISTORY_TOOLS } from "../lib/mcp/catalog";

const modules = import.meta.glob<Record<string, unknown>>([
  "./**/*.ts", "!./_generated/**", "!./**/*.test.ts", "!./**/*.d.ts",
]);

function groupFunctions(rows: string[]): Record<string, string> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const match = /^([\w/-]+):([\w$]+) (public|internal) (query|mutation|action)$/.exec(row);
    if (match?.[0] !== row) throw new Error(`Non-canonical Convex function row: ${row}`);
    const [, modulePath, name, visibility, kind] = match;
    const key = `${modulePath} ${visibility} ${kind}`;
    const names = groups.get(key) ?? [];
    names.push(name);
    groups.set(key, names);
  }
  return Object.fromEntries([...groups].map(([key, names]) => [key, names.join(", ")]));
}

function expandFunctions(groups: Record<string, string>): string[] {
  return Object.entries(groups).flatMap(([key, names]) => {
    const match = /^([\w/-]+) (public|internal) (query|mutation|action)$/.exec(key);
    const nameList = /^[\w$]+(?:, [\w$]+)*$/.exec(names);
    if (match?.[0] !== key || nameList?.[0] !== names) {
      throw new Error(`Non-canonical Convex function group: ${key}: ${names}`);
    }
    const [, modulePath, visibility, kind] = match;
    return names.split(", ").map(name => `${modulePath}:${name} ${visibility} ${kind}`);
  });
}

function functionDigest(rows: string[]): string {
  // Sort the multiset without deduplicating repeated definitions.
  return createHash("sha256").update(JSON.stringify([...rows].sort())).digest("hex");
}

test("registered Convex function names, kinds, visibility and HTTP routes", async () => {
  const definitions = await Promise.all(Object.entries(modules).map(async ([path, load]) => {
    const modulePath = path.slice(2, -3);
    return Object.entries(await load()).flatMap(([name, value]) => {
      if (typeof value !== "function") return [];
      const fn = value as { isPublic?: boolean; isInternal?: boolean; isQuery?: boolean; isMutation?: boolean; isAction?: boolean };
      if (!fn.isPublic && !fn.isInternal) return [];
      const visibility = fn.isPublic ? "public" : "internal";
      const kind = fn.isQuery ? "query" : fn.isMutation ? "mutation" : fn.isAction ? "action" : "unknown";
      expect(kind, `${modulePath}:${name}`).not.toBe("unknown");
      return [`${modulePath}:${name} ${visibility} ${kind}`];
    });
  }));
  const functions = definitions.flat().sort();
  expect(functions).toContain("vaultReads:getOwnedMediaFile public action");
  const grouped = groupFunctions(functions);
  expect(functionDigest(expandFunctions(grouped))).toBe(functionDigest(functions));
  expect(grouped).toMatchSnapshot();
  expect(http.getRoutes().map(([path, method]) => `${method} ${path}`)).toMatchSnapshot();
});

test("Convex schema validators and indexes by table", () => {
  // Convex uses this runtime serializer when deploying the schema.
  const serializable = schema as unknown as { export(): string };
  const exported: { schemaValidation: boolean; tables: { tableName: string }[] } = JSON.parse(serializable.export());
  const tables = exported.tables.map(table => `${table.tableName} ${createHash("sha256").update(JSON.stringify(table)).digest("hex")}`).sort();
  expect({ schemaValidation: exported.schemaValidation, tables }).toMatchSnapshot();
});

test("connector tool listings and compatibility aliases", () => {
  expect({
    listed: [...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_TOOLS].map(tool => tool.name),
    aliases: FAMILY_HISTORY_TOOLS.flatMap(tool => tool.alias ? [`${tool.alias} → ${tool.name}`] : []),
    connectionDescription: FAMILY_HISTORY_CONTROL_TOOLS[0].description,
  }).toMatchSnapshot();
});
