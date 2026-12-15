import { mintPlaybackCapability, permitsPlayback } from "@/lib/media/playbackCapability";
import { WEBSITE_EVIDENCE_CHUNK_BYTES, WEBSITE_EVIDENCE_FILE_PATH } from "@/lib/media/evidenceStandard";
import { parseAudioRange } from "@/convex/lib/media/audio";
import { CONVEX_THUMBNAIL_MAX_BYTES } from "@/lib/media/cardPreview";
import { sanitizeDownloadFilename } from "@/lib/media/viewerContract";
/**
 * Serve a stored media file to the person who owns it.
 *
 * Convex file storage is private, and deliberately so: the same property that
 * lets `family_history_get_evidence` deliver a scan to a chosen AI without ever
 * minting a link means the person's own browser cannot load the object either.
 * This route closes that loop. It resolves a short-lived signed URL server-side,
 * streams the bytes back under the person's session, and never returns the
 * signed URL itself.
 *
 * A missing item and someone else's item both answer 404 — a media route must
 * not work as an existence oracle for another person's vault.
 */
import { NextRequest, NextResponse } from "next/server";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient, getConvexRuntimeIssue, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ mediaId: string }> },
) {
  if (!isConvexConfigured()) {
    const issue = getConvexRuntimeIssue();
    return NextResponse.json({ error: issue.title, details: issue.description }, { status: issue.statusCode });
  }

  try {
    const { vaultOwnerId } = await getVaultAccessContext();
    const { mediaId } = await context.params;

    const capability=_request.nextUrl.searchParams.get("capability");
    if(capability && !permitsPlayback(capability,vaultOwnerId,mediaId)) return NextResponse.json({error:"That media item is not available."},{status:404});
    const client = await getAuthedConvexClient();
    const rawRendition = _request.nextUrl.searchParams.get("rendition");
    const rendition = rawRendition === "tiny" || rawRendition === "medium" || rawRendition === "original"
      ? rawRendition
      : undefined;
    const download = _request.nextUrl.searchParams.get("download") === "1";
    const cleanedThumbnail = _request.nextUrl.searchParams.get("cleaned") === "1" ? true : undefined;
    const file = await client.action(api.vaultReads.getOwnedMediaFile, { vaultOwnerId, mediaId, rendition, cleanedThumbnail });
    const usesOpaqueB2Url = !!file && new URL(file.url).pathname.startsWith(WEBSITE_EVIDENCE_FILE_PATH);
    if (!file || (rendition === "tiny" && !usesOpaqueB2Url &&
      (file.sizeBytes === null || file.sizeBytes > CONVEX_THUMBNAIL_MAX_BYTES))) {
      return NextResponse.json({ error: "That media item is not available." }, { status: 404 });
    }

    const range = file.sizeBytes !== null ? parseAudioRange(_request.headers.get("range"),file.sizeBytes) : null;
    if(range?.kind === "refused") return new NextResponse(null,{status:416,headers:{"Content-Range":`bytes */${file.sizeBytes}`,"Cache-Control":"private, no-store"}});
    const start = range?.kind === "partial" ? range.start : 0;
    const end = range?.kind === "partial" ? range.end : (file.sizeBytes ?? 0) - 1;
    const size = end - start + 1;
    const upstream = usesOpaqueB2Url && size > WEBSITE_EVIDENCE_CHUNK_BYTES
      ? await readEvidenceChunks(file.url, start, end, file.sizeBytes!, range?.kind === "partial", _request.signal)
      : await fetch(file.url, {
        headers: range?.kind === "partial" ? { Range: `bytes=${start}-${end}` } : {},
        signal: _request.signal,
      });
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json({ error: "That media item could not be read." }, { status: 502 });
    }

    return new NextResponse(upstream.body, {
      status: upstream.status === 206 ? 206 : 200,
      headers: {
        "Content-Type": file.mimeType,
        "Accept-Ranges": "bytes",
        ...(upstream.headers.get("content-length") ? {"Content-Length":upstream.headers.get("content-length")!}:{}),
        ...(upstream.status===206 && upstream.headers.get("content-range") ? {"Content-Range":upstream.headers.get("content-range")!}:{}),
        // Private vault bytes: a shared cache must never keep a copy, and the
        // browser must not be able to hand the file to a viewer as a download
        // target under a guessed name.
        "Cache-Control": "private, no-store",
        "Content-Disposition": download
          ? `attachment; filename="${sanitizeDownloadFilename(file.title, file.mimeType)}"`
          : "inline",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return NextResponse.json({ error: issue.title, details: issue.description }, { status: issue.statusCode });
  }
}

/** Keep a single website response while each provider request stays below the relay ceiling. */
async function readEvidenceChunks(url: string, start: number, end: number, total: number, partial: boolean, signal: AbortSignal) {
  let offset = start;
  const fetchChunk = async () => {
    const chunkEnd = Math.min(end, offset + WEBSITE_EVIDENCE_CHUNK_BYTES - 1);
    const response = await fetch(url, { headers: { Range: `bytes=${offset}-${chunkEnd}` }, signal });
    if (response.status !== 206 || !response.body || response.headers.get("content-range") !== `bytes ${offset}-${chunkEnd}/${total}`) {
      await response.body?.cancel();
      throw new Error("Evidence range is unavailable.");
    }
    offset = chunkEnd + 1;
    return response.body.getReader();
  };
  let reader = await fetchChunk();
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk = await reader.read();
      if (chunk.done && offset <= end) {
        reader.releaseLock();
        reader = await fetchChunk();
        chunk = await reader.read();
      }
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel: reason => reader.cancel(reason),
  }), {
    status: partial ? 206 : 200,
    headers: {
      "Content-Length": String(end - start + 1),
      ...(partial ? { "Content-Range": `bytes ${start}-${end}/${total}` } : {}),
    },
  });
}

/** Mint only after the same owner read check used by playback itself. */
export async function POST(request:NextRequest,context:{params:Promise<{mediaId:string}>}) {
  const {vaultOwnerId}=await getVaultAccessContext();
  const {mediaId}=await context.params;
  const client=await getAuthedConvexClient();
  const file=await client.action(api.vaultReads.getOwnedMediaFile,{vaultOwnerId,mediaId});
  if(!file) return NextResponse.json({error:"That media item is not available."},{status:404});
  const url=new URL(request.url);
  url.search=`?capability=${encodeURIComponent(mintPlaybackCapability(vaultOwnerId,mediaId))}`;
  return NextResponse.json({playbackUrl:url.toString()},{headers:{"Cache-Control":"private, no-store"}});
}
