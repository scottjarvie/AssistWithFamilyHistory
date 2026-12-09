import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient, getConvexRuntimeIssue } from "@/lib/convex/server";
import { decodeGedcom, GEDCOM_MAX_BYTES, GedcomError } from "@/lib/import/gedcom";
import { getVaultAccessContext } from "@/lib/vault/server";

export const maxDuration = 300;

export async function POST(request: Request) {
  // The upload is a browser action using the current website session.
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Open Imports in the website to upload your GEDCOM." }, { status: 403 });
  }
  try {
    const { vaultOwnerId, mode } = await getVaultAccessContext();
    if (mode !== "user") return Response.json({ error: "Sign in to import a GEDCOM." }, { status: 401 });
    const client = await getAuthedConvexClient({ requireAuthentication: true });

    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: "Choose a GEDCOM file first." }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > GEDCOM_MAX_BYTES) {
        await reader.cancel();
        return Response.json({ error: "Choose a GEDCOM up to 3 MiB." }, { status: 413 });
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const result = await client.action(api.gedcomImport.importGedcom, { vaultOwnerId, text: decodeGedcom(bytes) });
    return Response.json(result, { status: "error" in result ? 400 : 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof GedcomError) return Response.json({ error: error.message }, { status: 400 });
    const issue = getConvexRuntimeIssue(error);
    return Response.json({ error: "The import could not finish. Retry with the same file to pick up any remaining records." }, { status: issue.statusCode });
  }
}
