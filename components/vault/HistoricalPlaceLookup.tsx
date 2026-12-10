"use client";

import { useState } from "react";
import { lookupHistoricalPlace } from "@/app/app/places/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { PlaceReferenceResult, WikiDate } from "@/convex/lib/placeReferenceUpstreams";
import {
  allowedPlaceReferenceUrl, isWikidataItemId, parsePlaceReferenceInput,
  PLACE_REFERENCE_INPUT_MAX, PLACE_REFERENCE_LINK_ORIGINS,
} from "@/lib/placeReference";

const title = "Verify Historical Place";
const linkClass = "font-medium text-primary underline underline-offset-2";

function wikidataDate(date: WikiDate) {
  const [year, month, day] = date.time.slice(1, -10).split("-");
  const parts = [String(Number(year))];
  if (date.precision >= 10) parts.push(month);
  if (date.precision >= 11) parts.push(day);
  const era = date.time.startsWith("-") ? " BCE" : "";
  const precision = ["billion-year", "hundred-million-year", "ten-million-year", "million-year",
    "hundred-thousand-year", "ten-thousand-year", "millennium", "century", "decade"][date.precision];
  const calendar = date.calendar === "Q1985786" ? " (Julian)" : date.calendar === "Q1985727" ? "" : ` (${date.calendar})`;
  return parts.join("-") + era + (precision ? ` (${precision} precision)` : "") + calendar;
}

function Coordinates({ latitude, longitude }: { latitude: number; longitude: number }) {
  return <p className="tabular-nums">{latitude.toFixed(5)}, {longitude.toFixed(5)}</p>;
}

function WikidataLink({ id, label }: { id: string; label?: string }) {
  return isWikidataItemId(id)
    ? <a className={linkClass} href={`https://www.wikidata.org/wiki/${id}`} target="_blank" rel="noopener noreferrer">{label ?? id}</a>
    : <span>{label ?? id}</span>;
}

export function HistoricalPlaceResults({ result }: { result: PlaceReferenceResult }) {
  return <div className="space-y-5" aria-live="polite">
    {result.sources.map(source => {
      const provenance = result.provenance[source.source];
      const sourceUrl = allowedPlaceReferenceUrl(provenance.url, PLACE_REFERENCE_LINK_ORIGINS);
      return <section key={source.source} className="space-y-2">
        <h3 className="text-sm font-semibold">
          {sourceUrl
            ? <a className={linkClass} href={sourceUrl.href} target="_blank" rel="noopener noreferrer">{provenance.name}</a>
            : provenance.name}
          {" · "}{provenance.license}
        </h3>
        <p className="text-sm text-muted-foreground">{provenance.note}</p>
        {source.status === "unavailable" ? (
          <p className="text-sm">This source is temporarily unavailable. Try again shortly.</p>
        ) : <>
          {source.matches.length === 0 && <p className="text-sm">No matches found.</p>}
          {source.matches.length > 0 && <ul className="divide-y divide-border rounded-md border border-border bg-card">
            {source.source === "wikidata" ? source.matches.map(match => (
              <li key={match.id} className="space-y-1 break-words p-3 text-sm">
                <WikidataLink id={match.id} label={match.label} />
                {match.description && <p className="text-muted-foreground">{match.description}</p>}
                {match.detailsLimited && <p className="text-muted-foreground">Claims unavailable here. Open Wikidata to check this entry.</p>}
                {match.coordinates && <Coordinates {...match.coordinates} />}
                {match.country && <p>Country <WikidataLink {...match.country} /></p>}
                {match.inception && <p>Established {wikidataDate(match.inception)}</p>}
                {match.dissolved && <p>Dissolved {wikidataDate(match.dissolved)}</p>}
                {match.jurisdictions.length > 0 && <div>
                  <p>Administrative jurisdictions</p>
                  <ul className="list-disc space-y-1 ps-5">
                    {match.jurisdictions.map(({ id, label, start, end }, index) => (
                      <li key={`${id}-${index}`}>
                        <WikidataLink id={id} label={label} />
                        {start && ` from ${wikidataDate(start)}`}{end && ` until ${wikidataDate(end)}`}
                      </li>
                    ))}
                  </ul>
                </div>}
              </li>
            )) : source.matches.map((match, index) => (
              <li key={`${match.address}-${index}`} className="space-y-1 break-words p-3 text-sm">
                <p className="font-medium">{match.address}</p>
                <Coordinates {...match.coordinates} />
              </li>
            ))}
          </ul>}
        </>}
      </section>;
    })}
  </div>;
}

export function HistoricalPlaceLookup({ vaultOwnerId }: { vaultOwnerId: string }) {
  const [result, setResult] = useState<PlaceReferenceResult>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function lookup(form: FormData) {
    setError("");
    setResult(undefined);
    let input;
    try {
      input = parsePlaceReferenceInput({
        placeName: String(form.get("placeName") ?? ""),
        usAddress: String(form.get("usAddress") ?? ""),
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Check the place name or address.");
      return;
    }

    setPending(true);
    try {
      setResult(await lookupHistoricalPlace({
        expectedOwner: vaultOwnerId,
        placeName: input.placeName || undefined,
        usAddress: input.usAddress || undefined,
      }));
    } catch {
      setError("The lookup could not run. Reload Places if you changed trees, or try again.");
    } finally {
      setPending(false);
    }
  }

  return <Sheet>
    <SheetTrigger asChild><Button variant="outline">{title}</Button></SheetTrigger>
    <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
      <SheetHeader className="py-5 pe-14 ps-5">
        <SheetTitle className="text-lg">{title}</SheetTitle>
        <SheetDescription>
          Enter a public place name for Wikidata, a public U.S. street address for the Census Geocoder, or both. Each search is sent to its provider.
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-5 px-5 pb-6">
        <form onSubmit={event => {
          event.preventDefault();
          if (!pending) void lookup(new FormData(event.currentTarget));
        }}>
          <fieldset disabled={pending} className="grid min-w-0 gap-3">
            <label className="grid gap-1.5 text-sm font-medium">
              Place name
              <Input name="placeName" maxLength={PLACE_REFERENCE_INPUT_MAX} placeholder="Wells Cathedral" className="h-11" />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Current U.S. street address
              <Input name="usAddress" maxLength={PLACE_REFERENCE_INPUT_MAX} placeholder="Street, city, state or ZIP" className="h-11" />
            </label>
            <Button type="submit" className="min-h-11 justify-self-start">Look up</Button>
          </fieldset>
        </form>
        {pending && <p role="status" className="text-sm">Looking up public references…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && <HistoricalPlaceResults result={result} />}
      </div>
    </SheetContent>
  </Sheet>;
}
