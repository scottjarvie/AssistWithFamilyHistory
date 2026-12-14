// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { fetchPhotoBytes } from "./evidencePhotoFetch";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("node:https", () => ({ request: vi.fn() }));

type Answer = { address: string; family: number };
function answers(...results: Answer[][]) {
  for (const result of results) vi.mocked(lookup).mockResolvedValueOnce(result as never);
}

function respond(statusCode: number, headers: Record<string, string>, chunks: Buffer[] = []) {
  vi.mocked(request).mockImplementationOnce((...args: unknown[]) => {
    const callback = args.at(-1) as (response: Readable) => void;
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      end: () => callback(Object.assign(Readable.from(chunks), { statusCode, headers })),
    }) as never;
  });
}
beforeEach(() => vi.resetAllMocks());

test("fetch_url sends the product User-Agent, pins DNS and returns exact bytes across checked redirects", async () => {
  const publicV4 = { address: "8.8.8.8", family: 4 };
  const publicV6 = { address: "2606:4700::1111", family: 6 };
  const wanted = Buffer.from([0, 22, 49, 255]);
  answers([publicV4], [publicV6]);
  respond(302, { location: "https://next.example.test/asset" });
  respond(200, { "content-length": "4" }, [wanted.subarray(0, 2), wanted.subarray(2)]);
  expect(new Uint8Array(await fetchPhotoBytes("https://photos.example.test/source"))).toEqual(new Uint8Array(wanted));
  expect(lookup).toHaveBeenNthCalledWith(1, "photos.example.test", { all: true, verbatim: true });
  expect(lookup).toHaveBeenNthCalledWith(2, "next.example.test", { all: true, verbatim: true });
  for (const [index, entry] of vi.mocked(request).mock.calls.entries()) {
    const options = entry[1] as {
      headers: Record<string, string>;
      agent: boolean;
      rejectUnauthorized: boolean;
      lookup: (host: string, request: { all: boolean }, cb: (error: unknown, value: Answer[]) => void) => void;
    };
    expect(options.headers).toEqual({
      accept: "image/*, */*;q=0.8",
      "accept-encoding": "identity",
      "user-agent": "AssistWithFamilyHistoryMediaFetcher/1.0 (+https://assistwithfamilyhistory.com)",
    });
    expect(options.agent).toBe(false);
    expect(options.rejectUnauthorized).toBe(true);
    const pinned = vi.fn();
    options.lookup("unused.example.test", { all: true }, pinned);
    expect(pinned).toHaveBeenCalledWith(null, [index === 0 ? publicV4 : publicV6]);
  }
  expect(lookup).toHaveBeenCalledTimes(2);
});

test("checks every resolved address and refuses redirects to private destinations before connecting", async () => {
  answers([
    { address: "8.8.8.8", family: 4 },
    { address: "10.1.1.1", family: 4 },
  ]);
  await expect(fetchPhotoBytes("https://photos.example.test/asset")).rejects.toThrow("public HTTPS");
  expect(request).not.toHaveBeenCalled();
  answers([{ address: "8.8.8.8", family: 4 }]);
  respond(302, { location: "https://[::ffff:127.0.0.1]/asset" });
  await expect(fetchPhotoBytes("https://photos.example.test/asset")).rejects.toThrow("public HTTPS");
  expect(request).toHaveBeenCalledTimes(1);
});

test("rejects encoded responses, partial bodies and oversized streams", async () => {
  const publicV4 = { address: "8.8.8.8", family: 4 };
  answers([publicV4], [publicV4], [publicV4]);
  respond(200, { "content-encoding": "gzip" });
  await expect(fetchPhotoBytes("https://photos.example.test/asset")).rejects.toThrow("complete bytes");
  respond(200, { "content-length": "3" }, [Buffer.from([1])]);
  await expect(fetchPhotoBytes("https://photos.example.test/asset")).rejects.toThrow("complete bytes");
  respond(200, {}, [Buffer.alloc(20 * 1024 * 1024 + 1)]);
  await expect(fetchPhotoBytes("https://photos.example.test/asset")).rejects.toThrow("complete bytes");
});
