"use node";

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { IncomingMessage } from "node:http";
import { EVIDENCE_RELAY_BODY_BYTES } from "./evidenceStandard";

export const PHOTO_FETCH_USER_AGENT = "AssistWithFamilyHistoryMediaFetcher/1.0 (+https://assistwithfamilyhistory.com)";
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;

function isPublicAddress(address: string) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(address) !== 6) return false;
  const [first, second] = address
    .toLowerCase()
    .split(":")
    .map((part) => parseInt(part || "0", 16));
  return (
    first >= 0x2000 &&
    first <= 0x3fff &&
    first !== 0x2002 &&
    first !== 0x3fff &&
    !(first === 0x2001 && (second <= 0x1ff || second === 0xdb8))
  );
}

function checkedUrl(raw: string, base?: URL) {
  const url = new URL(raw, base);
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  if (
    (!host.includes(".") && !host.startsWith("[")) ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    host === "localhost" ||
    [".localhost", ".local", ".internal", ".home.arpa"].some((suffix) => host.endsWith(suffix))
  )
    throw new Error("Photo URL must be on a public HTTPS host.");
  return url;
}

async function openPinned(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  signal.throwIfAborted();
  const family = isIP(hostname);
  let abortLookup!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    abortLookup = () => reject(new Error("Photo fetch timed out."));
    signal.addEventListener("abort", abortLookup, { once: true });
  });
  let addresses;
  try {
    addresses = family
      ? [{ address: hostname, family }]
      : await Promise.race([lookup(hostname, { all: true, verbatim: true }), aborted]);
  } finally {
    signal.removeEventListener("abort", abortLookup);
  }
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address)))
    throw new Error("Photo URL must resolve entirely to public addresses.");
  const approved = addresses[0];
  const pinnedLookup: LookupFunction = (_host, options, callback) => {
    if (options.all) callback(null, [approved]);
    else callback(null, approved.address, approved.family);
  };
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: "GET",
        headers: { accept: "image/*, */*;q=0.8", "accept-encoding": "identity", "user-agent": PHOTO_FETCH_USER_AGENT },
        lookup: pinnedLookup,
        agent: false,
        rejectUnauthorized: true,
        signal,
      },
      resolve,
    );
    outgoing.once("error", reject);
    outgoing.end();
  });
}

/** Every hop has its own DNS check and pinned TLS connection. No caller headers are forwarded. */
export async function fetchPhotoBytes(raw: string) {
  if (raw.length > 8_192 || !/^https:\/\//i.test(raw)) throw new Error("Expected an HTTPS photo URL.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let url = checkedUrl(raw);
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      const response = await openPinned(url, controller.signal);
      try {
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location && hops < MAX_REDIRECTS) {
          url = checkedUrl(response.headers.location, url);
          continue;
        }
        if (
          status !== 200 ||
          response.headers["content-range"] ||
          (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity")
        )
          throw new Error("The photo URL did not return a complete image.");
        const length = response.headers["content-length"];
        const expected = length === undefined ? undefined : Number(length);
        if (
          expected !== undefined &&
          (!Number.isSafeInteger(expected) || expected < 1 || expected > EVIDENCE_RELAY_BODY_BYTES)
        )
          throw new Error("Photo size is outside the upload limit.");
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > EVIDENCE_RELAY_BODY_BYTES) throw new Error("Photo size is outside the upload limit.");
          chunks.push(chunk);
        }
        if (!size || (expected !== undefined && size !== expected))
          throw new Error("The photo response was empty or incomplete.");
        return new Uint8Array(Buffer.concat(chunks, size)).buffer;
      } finally {
        response.destroy();
      }
    }
    throw new Error("Photo redirect limit reached.");
  } catch {
    // DNS, TLS and fetch errors can include a temporary source URL.
    throw new Error("The photo could not be downloaded as complete bytes from public HTTPS.");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
