import { HeritagePrompts } from "@/components/marketing/HeritagePrompts";
import { SafeLink } from "@/components/layout/SafeLink";
import {
  boundsToViewBox,
  getWorldMapGeometry,
  mercatorArcPath,
  projectMercator,
  type MapBox,
} from "@/lib/atlas/worldMap";
import { FaqList } from "../FamilyHistoryFaq";
import { RecordMap } from "./RecordMap";
import { EvidenceExamples } from "./EvidenceExamples";
import { DrawingDefs, ConnectDrawing } from "./drawings";
import {

  SAMPLE_MOVES,
  SAMPLE_PLACES,
  SAMPLE_SHADED_COUNTRIES,
} from "./content";
import { Parts, IdeasButton } from "./Interactions";
import { SampleFanChart } from "./SampleFanChart";
import { SampleAtlasPreviews, type SampleMapLayer, type SampleMapView } from "./SampleAtlasPreviews";

/** Grow a box around its centre to a target width:height ratio. */
function toAspect(box: MapBox, ratio: number): MapBox {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const width = Math.max(box.width, box.height * ratio);
  const height = width / ratio;
  const round = (value: number) => Math.round(value * 10) / 10;
  return { x: round(cx - width / 2), y: round(cy - height / 2), width: round(width), height: round(height) };
}

function overlaps(a: MapBox, b: MapBox) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function inside(point: { x: number; y: number }, box: MapBox) {
  return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
}

const MAP_RATIO = 2.2;

/**
 * Project the example family's map on the server from the bundled Natural
 * Earth basemap, keeping only the countries in view so the page stays light.
 */
export function buildSampleMap(): SampleMapLayer {
  const geometry = getWorldMapGeometry();
  const views: Record<SampleMapView, MapBox> = {
    journey: toAspect(boundsToViewBox({ west: -88, east: 8, north: 61, south: 37 }, 0.02), MAP_RATIO),
    isles: toAspect(boundsToViewBox({ west: -8.5, east: 1.5, north: 57.4, south: 52.4 }, 0.05), MAP_RATIO),
  };
  const shaded = new Set<string>(SAMPLE_SHADED_COUNTRIES);
  const countries = geometry.countries
    .filter(country => overlaps(country.bbox, views.journey) || overlaps(country.bbox, views.isles))
    .map(country => ({
      id: country.id || country.canonicalName,
      name: country.canonicalName,
      path: country.path,
      shaded: shaded.has(country.canonicalName),
    }));
  const places = SAMPLE_PLACES.map(place => ({
    id: place.id,
    name: place.name,
    labelLeft: place.labelLeft,
    ...projectMercator(place.lng, place.lat),
  }));
  const at = new Map(places.map(place => [place.id, place]));
  const moves = SAMPLE_MOVES.flatMap(move => {
    const from = at.get(move.from);
    const to = at.get(move.to);
    if (!from || !to) return [];
    const view: SampleMapView = inside(from, views.isles) && inside(to, views.isles) ? "isles" : "journey";
    return [{ id: move.id, year: move.year, text: move.text, from: move.from, to: move.to, view, path: mercatorArcPath(from, to) }];
  });
  return { views, countries, places, moves };
}

export function HomeLanding() {
  const map = buildSampleMap();
  return (
    <main className="fh-main" id="main-content" tabIndex={-1}>
      <DrawingDefs />
      <section className="fh-hero fh-width" aria-labelledby="fh-hero-heading">
        <div className="fh-hero-copy">
          <h1 id="fh-hero-heading">Assist your AI to assist you with <em>your family history.</em></h1>
          <p>
            Keep every ancestor tied to the record behind them, in a private
            vault your AI can read, search and add to. You review what it
            proposes and decide what stays.
          </p>
          <div className="fh-actions">
            <SafeLink className="fh-button folio-press" href="/sign-up" prefetch={false}>
              Start your private vault
            </SafeLink>
            <SafeLink className="fh-button fh-secondary folio-press" href="#connect">
              How to connect
            </SafeLink>
          </div>
        </div>
        <SampleFanChart />
      </section>
      <div className="fh-width">
        <SampleAtlasPreviews map={map} />
          <HeritagePrompts/>
        <section className="fh-parts" aria-labelledby="fh-parts-heading">
          <h2 id="fh-parts-heading">
            With the right data, your AI is even more helpful
          </h2>
          <RecordMap />
          <details className="fh-other-ways"><summary>More ways to use your research desk</summary><Parts /></details>
        </section>
        <div className="fh-freedom-faq">
          <section className="fh-freedom" aria-labelledby="fh-freedom-heading">
            <h2 id="fh-freedom-heading">Freedom to change AI tools</h2>
            <p className="fh-pair">AI models change. Your data stays.</p>
            <p className="fh-lede">
              Try another compatible AI. The people, sources, questions and
              stories you save stay in your Assist With Family History account.
            </p>
            <ul className="fh-facts">
              <li>
                <b>Switch whenever you like.</b> Connect another compatible AI
                to the same research trail.
              </li>
              <li>
                <b>Nothing to rebuild.</b> Your records stay here between
                conversations.
              </li>
              <li>
                <b>Yours to take.</b> Download your records as JSON. Original
                media files are separate.
              </li>
            </ul>
            <details>
              <summary>You, your AI, and this site</summary>
              <p>
                <b>You</b> choose the research, accept conclusions and decide
                what to share.
              </p>
              <p>
                <b>Your AI</b> reads, compares, plans and drafts with the
                abilities its own app has.
              </p>
              <p>
                <b>This site</b> keeps what you save connected, attributed and
                available to revisit.
              </p>
            </details>
            <details>
              <summary>One record, a research trail</summary>
              <p className="fh-label">An example</p>
              <p>
                You save a census page. Your AI reads the household and proposes
                links to your people. You review the claims. Later, another AI
                can return to the same source before drafting a story.
              </p>
            </details>
            <SafeLink href="/roadmap" className="fh-more inline-flex min-h-11 items-center md:pointer-fine:min-h-6">See the roadmap →</SafeLink>
            <IdeasButton />
          </section>
          <section className="fh-faq" aria-labelledby="fh-faq-heading">
            <h2 id="fh-faq-heading">Frequently Asked <em>Questions</em></h2>
            <FaqList/>
          </section>
        </div>
        <EvidenceExamples />
        <section
          className="fh-connect"
          id="connect"
          aria-labelledby="fh-connect-heading"
        >
          <div>
            <h2 id="fh-connect-heading">Connect your AI</h2>
            <p>
              Use the setup guide to connect the AI you choose.
            </p>
          </div>
          <ConnectDrawing />
          <div>
            <SafeLink className="fh-button folio-press" href="/ai">
              See setup steps →
            </SafeLink>
            <p className="fh-ai-note">
              AI reading this page? Start with <a href="/ai.txt">/ai.txt</a>.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
