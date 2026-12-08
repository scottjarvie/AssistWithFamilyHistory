import type { z } from "zod";

type Schema = Record<string, unknown>;

function schemaChildren(schema: Schema): Schema[] {
  const children: unknown[] = Object.values((schema.properties ?? {}) as Schema);
  for (const keyword of ["allOf", "anyOf", "oneOf"] as const) {
    if (Array.isArray(schema[keyword])) children.push(...schema[keyword]);
  }
  children.push(schema.items);
  return children.filter((value): value is Schema =>
    !!value && typeof value === "object" && !Array.isArray(value));
}

function collectRepeatedSchemas(root: Schema, definitions: Record<string, Schema>, minimumLength: number) {
  const candidates = new Map<string, Schema[]>();
  function visit(node: Schema) {
    const json = JSON.stringify(node);
    if (json.length <= minimumLength) return;
    const matches = candidates.get(json);
    if (matches) matches.push(node);
    else candidates.set(json, [node]);
    for (const child of schemaChildren(node)) visit(child);
  }
  for (const schema of [root, ...Object.values(definitions)]) {
    for (const child of schemaChildren(schema)) visit(child);
  }
  return candidates;
}

function deduplicate(root: Schema) {
  // Leave schemas with their own reference scopes or IDs to the converter.
  if (/"\$(?:ref|dynamicRef|id|defs)":/.test(JSON.stringify(root))) return root;
  const definitions: Record<string, Schema> = {};

  for (let index = 0; ; index++) {
    const key = index.toString(36);
    const ref = { $ref: `#/$defs/${key}` };
    const referenceLength = JSON.stringify(ref).length;
    let best: { nodes: Schema[]; savings: number } | undefined;
    for (const [json, nodes] of collectRepeatedSchemas(root, definitions, referenceLength)) {
      const savings = (json.length - referenceLength) * nodes.length - json.length - key.length - 4;
      if (savings > (best?.savings ?? (index === 0 ? 10 : 0))) best = { nodes, savings };
    }
    if (!best) break;

    // Factoring identical subtrees is lossless. Leave the tool root and the
    // definition roots in place so their properties and types stay visible.
    definitions[key] = { ...best.nodes[0] };
    for (const node of best.nodes) {
      for (const property of Object.keys(node)) delete node[property];
      Object.assign(node, ref);
    }
  }

  if (Object.keys(definitions).length) root.$defs = definitions;
  return root;
}

/** Compact the listed JSON Schema while retaining the original Zod validator. */
export function compactInputSchema(schema: z.ZodType) {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        ...standard.jsonSchema,
        input: (options: Parameters<typeof standard.jsonSchema.input>[0]) =>
          deduplicate(standard.jsonSchema.input(options)),
      },
    },
  };
}

/** Published per large property; the full item schema stays one call away. */
function outlineProperty(property: Schema): Schema {
  const keep = (keys: string[]) => Object.fromEntries(keys.filter(key => key in property).map(key => [key, property[key]]));
  if (property.type === "array") return { ...keep(["type", "description", "minItems", "maxItems"]), items: { type: "object" } };
  // An object keeps every constraint on its own keys, so the outline is never
  // looser about which keys, how many, or which are required.
  const properties = property.properties && typeof property.properties === "object" ? Object.keys(property.properties as Schema) : null;
  return {
    ...keep(["description"]),
    type: typeof property.type === "string" ? property.type : "object",
    ...keep(["required", "minProperties", "maxProperties"]),
    // Closed objects name their keys (additionalProperties alone would forbid all of them here).
    ...(properties && property.additionalProperties === false ? { propertyNames: { enum: properties } } : {}),
  };
}

/**
 * Publish an outline for a very large write tool: every top-level property and
 * the required list stay visible, and any property over `threshold` bytes
 * becomes its outer shape. Validation is unchanged: the full Zod schema still
 * checks every call, and family_history_describe_tools returns the full schema.
 */
export function outlineInputSchema(schema: z.ZodType, note: string, threshold = 300) {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        ...standard.jsonSchema,
        input: (options: Parameters<typeof standard.jsonSchema.input>[0]) => {
          const full = standard.jsonSchema.input(options) as Schema;
          const properties = Object.fromEntries(Object.entries((full.properties ?? {}) as Record<string, Schema>)
            .map(([key, value]) => [key, JSON.stringify(value).length > threshold ? outlineProperty(value) : value]));
          const { $defs, ...root } = full;
          const outlined: Schema = { ...root, description: note, properties };
          if ($defs && JSON.stringify(outlined).includes("\"$ref\"")) outlined.$defs = $defs;
          return deduplicate(outlined);
        },
      },
    },
  };
}
