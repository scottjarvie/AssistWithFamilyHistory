/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parsePlaceReferenceInput } from "../lib/placeReference";
import { api, internal } from "./_generated/api";
import { proPassAccountHash } from "./lib/proPassAccess";
import {
  fetchPlaceReference, placeReferenceRequestUrl, PLACE_REFERENCE_DEADLINE_MS, PLACE_REFERENCE_RESPONSE_BYTES,
  type PlaceReferenceData,
} from "./lib/placeReferenceUpstreams";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const issuer = "https://synthetic-place.clerk.test";
const owner = "user_synthetic_place_owner";
const other = "user_synthetic_place_other";
const address = "4600 Silver Hill Rd, Washington, DC";

const censusMatch = () => Response.json({ result: { addressMatches: [
  { matchedAddress: "4600 SILVER HILL RD, WASHINGTON, DC, 20233", coordinates: { x: -76.92, y: 38.84 }, tigerLine: { tigerLineId: "657091557" } },
  { matchedAddress: "Out of bounds", coordinates: { x: 181, y: 10 } },
] } });
const emptyWiki = () => Response.json({ search: [] });

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("normalizes international place names and rejects markup, control characters, URLs and oversized text", () => {
  expect(parsePlaceReferenceInput({ placeName: "  Sa\u0303o   João-d’El-Rei  ", usAddress: address }))
    .toEqual({ placeName: "São João-d’El-Rei", usAddress: address });
  for (const placeName of ["", "---", "Café\nParis", "http://example.com", "x&limit=100", "<b>York</b>", "A".repeat(161)]) {
    expect(() => parsePlaceReferenceInput({ placeName })).toThrow();
  }
});

test("parses only bounded Wikidata candidates and keeps dates, rank, jurisdiction qualifiers and source IDs", async () => {
  const value = (type: string, value: unknown) => ({ datavalue: { type, value } });
  const statement = (type: string, data: unknown, rank = "normal") => ({ mainsnak: value(type, data), rank });
  const year = (year: string) => ({ time: `+${year}-00-00T00:00:00Z`, precision: 9, calendarmodel: "http://www.wikidata.org/entity/Q1985727" });
  const item = (id: string) => ({ id });
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const request = new URL(url);
    expect(request.origin).toBe("https://www.wikidata.org");
    expect(new Headers(init.headers).get("user-agent")).toContain("AssistWithFamilyHistory/1.0");
    expect(init.redirect).toBe("error");
    expect(init.credentials).toBe("omit");
    if (request.searchParams.get("action") === "wbsearchentities") {
      expect(request.searchParams.get("search")).toBe("New York");
      expect(request.searchParams.get("limit")).toBe("5");
      return Response.json({ search: [{ id: "Q123", label: "New York", description: "Public place" }, { id: "not-a-qid" }] });
    }
    if (request.searchParams.get("props") === "claims") {
      expect(request.searchParams.get("ids")).toBe("Q123");
      return Response.json({ entities: { Q123: { claims: {
        P625: [statement("globecoordinate", { latitude: 40, longitude: -74, globe: "http://www.wikidata.org/entity/Q2" })],
        P17: [statement("wikibase-entityid", item("Q3"), "deprecated"), statement("wikibase-entityid", item("Q30"))],
        P571: [statement("time", year("1624"))],
        P576: [statement("time", year("1898"))],
        P131: [{ ...statement("wikibase-entityid", item("Q101")), qualifiers: {
          P580: [value("time", year("1664"))], P582: [value("time", year("1776"))],
        } }],
        P18: [statement("string", "unrelated.jpg")],
      } } } });
    }
    expect(request.searchParams.get("ids")).toBe("Q30|Q101");
    return Response.json({ entities: { Q30: { labels: { en: { value: "United States" } } } } });
  });
  vi.stubGlobal("fetch", fetchMock);
  const result = await fetchPlaceReference("wikidata", "New York");
  expect(result.matches).toEqual([{
    id: "Q123", label: "New York", description: "Public place",
    coordinates: { latitude: 40, longitude: -74 }, country: { id: "Q30", label: "United States" },
    inception: { time: "+1624-00-00T00:00:00Z", precision: 9, calendar: "Q1985727" },
    dissolved: { time: "+1898-00-00T00:00:00Z", precision: 9, calendar: "Q1985727" },
    jurisdictions: [{ id: "Q101", start: expect.objectContaining({ time: "+1664-00-00T00:00:00Z" }),
      end: expect.objectContaining({ time: "+1776-00-00T00:00:00Z" }) }],
  }]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("narrows oversized Wikidata claims to the requested historical properties", async () => {
  const properties: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (raw: string) => {
    const params = new URL(raw).searchParams;
    if (params.get("action") === "wbsearchentities") {
      return Response.json({ search: [{ id: "Q90", label: "Paris" }] });
    }
    const property = params.get("property");
    if (!property) return new Response("oversized", {
      headers: { "content-length": String(PLACE_REFERENCE_RESPONSE_BYTES + 1) },
    });
    properties.push(property);
    return Response.json({ claims: property === "P625" ? { P625: [{ mainsnak: {
      datavalue: { type: "globecoordinate", value: { latitude: 48.85, longitude: 2.35, globe: "http://www.wikidata.org/entity/Q2" } },
    } }] } : {} });
  }));
  expect((await fetchPlaceReference("wikidata", "Paris")).matches).toMatchObject([
    { id: "Q90", coordinates: { latitude: 48.85, longitude: 2.35 } },
  ]);
  expect(properties).toEqual(["P625", "P17", "P571", "P576", "P131"]);
});

test("blocks anonymous, OAuth and mismatched website sessions before fetching", async () => {
  const t = convexTest(schema, modules);
  const fetchMock = vi.fn(censusMatch);
  vi.stubGlobal("fetch", fetchMock);
  const args = { vaultOwnerId: owner, usAddress: address };
  const lookup = api.placeReference.lookupHistoricalPlace;
  await expect(t.action(lookup, args)).rejects.toThrow("website person session required");
  await expect(t.withIdentity({ issuer, subject: owner, client_id: "synthetic-ai" }).action(lookup, args))
    .rejects.toThrow("website person session required");
  await expect(t.withIdentity({ issuer, subject: other }).action(lookup, args)).rejects.toThrow("owner_mismatch");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("separately caches successful and empty results per owner, retries outages and refreshes expired entries", async () => {
  const t = convexTest(schema, modules);
  const first = t.withIdentity({ issuer, subject: owner });
  const second = t.withIdentity({ issuer, subject: other });
  let wikiUp = false;
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.credentials).toBe("omit");
    const request = new URL(url);
    if (request.hostname === "www.wikidata.org") {
      expect(request.searchParams.get("search")).toBe("Jamestown");
      expect(request.searchParams.has("address")).toBe(false);
      return wikiUp ? emptyWiki() : new Response(null, { status: 503 });
    }
    expect(request.hostname).toBe("geocoding.geo.census.gov");
    expect(request.searchParams.get("address")).toBe(address);
    expect(request.searchParams.get("benchmark")).toBe("Public_AR_Current");
    return censusMatch();
  });
  vi.stubGlobal("fetch", fetchMock);
  const lookup = api.placeReference.lookupHistoricalPlace;
  const input = { vaultOwnerId: owner, placeName: "  Jamestown ", usAddress: address };
  expect((await first.action(lookup, input)).sources).toMatchObject([
    { source: "wikidata", status: "unavailable" },
    { source: "census", status: "ok", cached: false, matches: [{ coordinates: { latitude: 38.84, longitude: -76.92 } }] },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  wikiUp = true;
  expect((await first.action(lookup, input)).sources).toMatchObject([
    { source: "wikidata", status: "ok", cached: false, matches: [] },
    { source: "census", status: "ok", cached: true },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const cached = await first.action(lookup, { ...input, placeName: "jamestown" });
  expect(cached.sources).toMatchObject([{ cached: true }, { cached: true }]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await second.action(lookup, { ...input, vaultOwnerId: other });
  expect(fetchMock).toHaveBeenCalledTimes(5);

  await t.run(async ctx => {
    for (const row of await ctx.db.query("placeReferenceCache").collect()) {
      expect(row.key).toMatch(/^[a-f0-9]{64}$/);
      expect(row.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(row.expiresAt - row.retrievedAt).toBe(14 * 24 * 60 * 60 * 1_000);
      await ctx.db.patch(row._id, { expiresAt: 0 });
    }
  });
  expect((await first.action(lookup, input)).sources).toMatchObject([{ cached: false }, { cached: false }]);
  expect(fetchMock).toHaveBeenCalledTimes(7);
});

test.each(["before headers", "during body"])("stops at the deadline %s", async stage => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    stage === "before headers"
      ? new Promise<Response>(() => {})
      : Promise.resolve(new Response(new ReadableStream({ cancel }))));
  vi.stubGlobal("fetch", fetchMock);
  const result = fetchPlaceReference("wikidata", "Jamestown");
  const check = expect(result).rejects.toThrow("timed out");
  expect(PLACE_REFERENCE_DEADLINE_MS).toBe(8_000);
  await vi.advanceTimersByTimeAsync(PLACE_REFERENCE_DEADLINE_MS);
  await check;
  expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledTimes(stage === "during body" ? 1 : 0);
});

test.each(["declared size", "streamed size"])("rejects upstream payloads past 256 KiB by %s", async mode => {
  const cancel = vi.fn();
  const body = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(PLACE_REFERENCE_RESPONSE_BYTES));
    controller.enqueue(new Uint8Array(1));
  }, cancel });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(body, {
    headers: mode === "declared size" ? { "content-length": String(PLACE_REFERENCE_RESPONSE_BYTES + 1) } : {},
  }))));
  await expect(fetchPlaceReference("census", address)).rejects.toThrow("size limit");
  expect(cancel).toHaveBeenCalledOnce();
});

test("provider URL guard allows only the two HTTPS API origins and safely encodes parameters", () => {
  for (const endpoint of [
    "http://www.wikidata.org/w/api.php", "https://www.wikidata.org.example.com/",
    "https://www.wikidata.org:444/", "https://user:pass@www.wikidata.org/",
    "https://www.wikidata.org@geocoding.geo.census.gov/", "https://www.census.gov/",
    "file:///etc/hosts", "//www.wikidata.org/", "not a URL",
  ]) expect(() => placeReferenceRequestUrl(endpoint, {})).toThrow("Invalid reference provider URL");

  const address = "Village & County #2";
  const url = new URL(placeReferenceRequestUrl(
    "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress", { address },
  ));
  expect(url.origin).toBe("https://geocoding.geo.census.gov");
  expect(url.searchParams.get("address")).toBe(address);
  expect(placeReferenceRequestUrl("https://www.wikidata.org/w/api.php", { action: "wbsearchentities" }))
    .toBe("https://www.wikidata.org/w/api.php?action=wbsearchentities");
});

test("a deleted website account cannot use a warm cache or fetch on a miss", async () => {
  const t = convexTest(schema, modules);
  const person = t.withIdentity({ issuer, subject: owner });
  const fetchMock = vi.fn(censusMatch);
  vi.stubGlobal("fetch", fetchMock);
  const lookup = api.placeReference.lookupHistoricalPlace;
  await person.action(lookup, { vaultOwnerId: owner, usAddress: address });
  const snapshot = () => t.run(ctx => ctx.db.query("placeReferenceCache").collect());
  const before = await snapshot();
  await t.run(async ctx => ctx.db.insert("proPassDeletedAccounts", {
    userIdHash: await proPassAccountHash(owner), deletedAt: Date.now(),
  }));

  for (const usAddress of [address, "1 Library Plaza, Anytown, VA"]) {
    await expect(person.action(lookup, { vaultOwnerId: owner, usAddress })).rejects.toThrow("deleted account");
  }
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(await snapshot()).toEqual(before);
});

const cacheKey = (seed: number) => seed.toString(16).padStart(8, "0").padEnd(64, "0");
const censusData = (address: string): PlaceReferenceData => ({
  source: "census", matches: [{ address, coordinates: { latitude: 0, longitude: 0 } }],
});

test("250 slots bound the entire cache and a collision never returns the replaced key's payload", async () => {
  const t = convexTest(schema, modules);
  const retrievedAt = Date.now();
  const data: PlaceReferenceData = { source: "wikidata", matches: [] };
  for (let i = 0; i < 251; i++) {
    await t.mutation(internal.placeReference.writeCache, { owner, key: cacheKey(i), retrievedAt, data });
  }
  const rows = await t.run(ctx => ctx.db.query("placeReferenceCache").collect());
  expect(rows).toHaveLength(250);
  expect(new Set(rows.map(row => row.slot)).size).toBe(250);
  expect((await t.query(internal.placeReference.readCache, { owner, key: cacheKey(0) })).entry).toBeNull();
  expect((await t.query(internal.placeReference.readCache, { owner, key: cacheKey(250) })).entry?.data).toEqual(data);
});

test("the cache counts UTF-8 bytes and rejects payloads larger than 16 KiB", async () => {
  const t = convexTest(schema, modules);
  const retrievedAt = Date.now();
  const base = JSON.stringify(censusData("")).length;
  const room = 16_384 - base;
  const boundary = "é".repeat(Math.floor(room / 2)) + "x".repeat(room % 2);
  const accepted = censusData(boundary);
  const oversized = censusData(boundary + "x");
  for (const [seed, data] of [[0, accepted], [1, oversized]] as const) {
    await t.mutation(internal.placeReference.writeCache, { owner, key: cacheKey(seed), retrievedAt, data });
  }

  const rows = await t.run(ctx => ctx.db.query("placeReferenceCache").collect());
  expect(rows).toHaveLength(1);
  expect(new TextEncoder().encode(JSON.stringify(rows[0].data)).byteLength).toBe(16_384);
  await t.run(ctx => ctx.db.patch(rows[0]._id, { data: oversized }));
  expect((await t.query(internal.placeReference.readCache, { owner, key: cacheKey(0) })).entry).toBeNull();
});

test("SHA-256 cache integrity failure triggers a fresh lookup and repairs the row", async () => {
  const t = convexTest(schema, modules);
  const person = t.withIdentity({ issuer, subject: owner });
  const fetchMock = vi.fn(censusMatch);
  vi.stubGlobal("fetch", fetchMock);
  const lookup = () => person.action(api.placeReference.lookupHistoricalPlace, { vaultOwnerId: owner, usAddress: address });
  const row = () => t.run(ctx => ctx.db.query("placeReferenceCache").unique());
  await lookup();
  const before = (await row())!;
  expect(before.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
  await t.run(ctx => ctx.db.patch(before._id, { data: censusData("Corrupted address") }));

  expect((await lookup()).sources).toMatchObject([{ cached: false, matches: [{ address: expect.stringContaining("SILVER HILL") }] }]);
  expect((await lookup()).sources).toMatchObject([{ cached: true }]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect((await row())?.payloadSha256).toBe(before.payloadSha256);
});
