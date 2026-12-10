# Assist With Family History — Site Guide

The canonical product North Star and operating guide for **Assist With Family History**. Written for the people and AIs who build, audit, and evolve the site. Git keeps history; the [tracker](../tracker/GUIDE.md) holds active work. Shared rules every Assist site follows (support, storage limits, URL map, launch and update rules, navigation, delivery) live in the family [Core Philosophy](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md) (aligned to **v1.26.0**; see [Core Philosophy Alignment](#core-philosophy-alignment)); visual language lives in the [Family Folio design system](../design/family-folio-system.md); the draft AI-era interchange format lives in the [OpenHeritage Vault Standard](../product/openheritage-vault-standard.md); settled and open owner questions live in [`site-guide-content.json`](site-guide-content.json).

> **How to read status labels in this guide:** Every capability states clearly whether it is **Live** (shipped on `main` today), **Active build** (in active engineering), or **Target** (approved direction not yet shipped). Never cite a Target capability as already live in public copy or AI tool instructions.

---

## The North Star: The Multi-AI Living Heritage Vault

**Assist your AI to assist you with your family history.**

Original evidence, competing interpretations, and a durable research trail that survives every conversation, subscription change, and switch of AI—that is the heart of **Assist With Family History**.

Traditional genealogy websites were designed around *one tree, one box, and one flattened answer per detail*—poorly suited to conflicting records, spelling variants, faded scans, place and building histories, private family lore, or handing deep research cleanly between specialized AIs. Meanwhile, ordinary AI chat threads scroll away and disappear.

**Assist With Family History is the permanent, visual, multi-AI Living Heritage Vault** beside shared trees like FamilySearch: a private workspace where you can direct one AI to harvest records and scans, a second independent AI to audit transcriptions, dates, and family legends against primary evidence, a third to research the historic town, homestead, or parish, and—once the research is deep—draft stories and media grounded in the real records.

### Four Defining Principles

1. **AI-scale depth; human-first hierarchy.** AIs can gather, cross-reference, and write far more evidence, transcriptions, alternate readings, and historical context than any human wants on one screen—so the vault stores generously while presenting what matters most first: current best understanding, key primary evidence, open conflicts, and clear visual hierarchy, with deeper layers one click away.
2. **Preserve originals untouched so future AIs can out-read today's AIs.** Keep original scans, photographs, handwritten journals, book PDFs, audio recordings, and verbatim transcriptions intact in private storage, connected across every person, household, street, and town they touch. Never summarize an original away; future models will read faded cursive and correlate clues today's models miss.
3. **Separate *proof strength*, *disposition*, and *provenance* *(Live schema, harvest & Atlas display; owner promotion UI, `superseded`, and 3-axis split Target)*.** Live claims (`sourceFacts`) track disposition states (`candidate`, `ai_accepted`, `accepted`, `conflict`, `rejected`) plus `confidence`, `originalText`, and `informationKind`, alongside the 4-rung **Proof Ladder** (`harvested | audited | accepted | proof_ready`), **separate Provenance** (`proofProvenance` recording `human` vs. `ai`, unverified client/model display hint, exact timestamp, and append-only `auditTrail`), `evidenceValuation`, and `whyLeading` (`lib/vault/proofLadder.ts`). Owner promotion UI (`Accepted` / `Proof-Ready`), `Superseded` disposition, full 3-axis evidence analysis, and non-person claim subjects remain **Target**.
4. **Zero lock-in, bold open standards.** Manual **GEDCOM 5.5.1 / 7.0** `.ged` import is **Live** on `/app/imports`, while GEDCOM 7 / GEDZip & 5.5.1 export *(Target)* and the open **[OpenHeritage Vault (OHV-1)](../product/openheritage-vault-standard.md)** portable preservation bag *(Target)* extend compatibility to everything legacy formats cannot express—building on live vault capabilities (bounded `<2 KB` AI Gap Radars, expiring search logs, and claim audit trails) plus Target layers (region/page anchors and place/building dossiers).

### What Family History Is *Not*

- **Not a single-answer family tree website.** FamilySearch stays the shared global tree; this is the person's private research vault beside it.
- **Not an autonomous genealogy service.** It does not promise complete genealogy, archive access, unattended research, automatic import, infallible conclusions, or automatic publishing.
- **Not a folder of scans.** Files connect to the people, places, events, claims, and stories they inform rather than sitting unlinked in a flat folder.
- **Not an AI on its own—and complete without one.** Everything a connected AI can add, inspect, or organize, the person can also do directly by hand.

---

## The Person, Their AI, and the Site

- **The person** decides what to research, which conclusions to accept, which identities to merge, what is shared or published, and which AI(s) connect.
- **Their AI** *(using whatever capabilities its client has)* searches outside archives or FamilySearch under the person's direction, transcribes records, compares competing evidence, audits prior claims, researches place and era context, tracks dead ends, and drafts stories.
- **The site** preserves evidence, models the family/place/context graph, provides structured visual views, exposes bounded OAuth/MCP tools, enforces privacy and proof gates, and supports portable export. It has no autonomous AI of its own.

**Boundary rule *(Live)*:** The site governs only its own boundary—whether a connected AI may use Family History's tools and data. A refused tool call limits the product operation, never the outside conversation; a broad conversation never authorizes one private read or one change here.

**Outside-world rule *(Live)*:** The site never acts in the outside world. It does not contact relatives, archives, churches, or record providers, buy, publish elsewhere, crawl in the background, or act on FamilySearch. It never stores FamilySearch, Ancestry, archive, browser, or AI passwords, cookies, or sessions, and inherits none of the AI's outside access. Only what is deliberately saved through its own tools or routes becomes Family History data.

**Public place references:** The Places lookup and its connected AI tool send only the public place name or U.S. address expressly submitted for lookup to Wikidata or the U.S. Census Geocoder. Results stay in the lookup response. Check leads against period records before updating a saved Place.

---

## Trust Rules, The 4-Rung Proof Ladder & Evidence Analysis

Genealogy carries real consequences for real families. These rules hold everywhere—for every person, every import, and every connected AI.

<a id="the-4-rung-proof-ladder-active-build--orthogonal-to-disposition-and-provenance"></a>
### The 4-Rung Proof Ladder *(Live schema, harvest/audit intake & Atlas display; owner promotion UI Target — orthogonal to Disposition and Provenance)*

Aligned with the **Board for Certification of Genealogists (BCG)** and the 5-part **Genealogical Proof Standard (GPS)** (*reasonably exhaustive research, complete and accurate citations, thorough analysis and correlation, resolution of conflicts, and a soundly reasoned written conclusion*), without forcing approval paralysis during large harvests. On `main` today (`lib/vault/proofLadder.ts`), `proofLevel` and `proofProvenance` live on `persons`, `relationships`, `events`, `sources`, and `sourceFacts`; `family_history_import_tree_batch` writes `harvested` / `audited` (and refuses `accepted` / `proof_ready` from AI intake), GEDCOM import writes `harvested`, and both `family_history_get_gap_radar` and Visual Atlas read `proofLevel`. Dedicated owner UI flows to promote records to **Accepted** and **Proof-Ready** remain **Target**.

| Proof Rung | Meaning | Who Can Promote |
| --- | --- | --- |
| **1. Harvested** | Captured from an import, FamilySearch walk, archive search, or upload—visible right away for exploration, clearly badged **Harvested** so it never masquerades as proven fact. | Human or connected AI (on intake). |
| **2. Audited** | Independently cross-checked against original evidence (e.g., a second AI or human comparing a scan against its transcription, grouping spelling variants, flagging conflicts, and drafting *"why this leads"*). | Human or connected AI (with audit note). |
| **3. Accepted** | Confirmed as the current working understanding on the canonical profile while competing claims stay visible beside it. | **Vault owner only** (individually or via zero-conflict batch acceptance; conflicts, identity merges, and living-person changes always stop for explicit owner confirmation). |
| **4. Proof-Ready** | Meets all five BCG Genealogical Proof Standard elements: reasonably exhaustive search documented, complete original citations, thorough correlation, zero unresolved conflicts, and an owner-approved written proof summary. | **Vault owner only** (with documented written proof reasoning). |

### Separate Disposition, Provenance & Evidence Classification

Never bake `"AI"` into a proof rung name, and never collapse disposition, provenance, or source quality into one field:

- **Disposition:**
  - *Live (`sourceFacts`):* disposition states (`candidate`, `ai_accepted`, `accepted`, `conflict`, `rejected`), plus `confidence`, `originalText`, `informationKind` (`primary | secondary | family_lore | undetermined`), the 4-rung `proofLevel` (`harvested | audited | accepted | proof_ready`), `proofProvenance`, `evidenceValuation` (`primary_original | primary_derivative | secondary | authored | family_lore`), `whyLeading`, and bounded append-only `auditTrail` (up to 24 entries).
  - *Target:* adds `superseded`, owner promotion workflows for `accepted` and `proof_ready`, splitting `evidenceValuation` into full 3-axis Evidence Analysis (`sourceType`, `informationQuality`, `evidenceRole`), and non-person claim subjects.
- **Separate Provenance *(Live server provenance + Live `proofProvenance` & `auditTrail`)*:** Server-derived `creationProvenance` (`user`, `chosen_ai`, `first_party_ai`, `system`) stays authoritative. Beside it, `proofProvenance` records `actorKind` (`human` vs. `ai`), exact timestamp (`recordedAt`), and—as explicit unverified display hints—`clientName` and `model` (never trusted for access control). On `sourceFacts`, harvest intake (`convex/lib/treeHarvest.ts`) seeds one initial `auditTrail` entry per newly created claim (skipping existing claims); `auditTrail` entries record `actorKind`, `recordedAt`, and optional `model` without a `clientName` field.
- **Evidence Analysis *(Live `evidenceValuation` + `informationKind`; full 3-axis split Target, following Evidence Explained / BCG)*:** Live `sourceFacts` record `informationKind` and `evidenceValuation` (`primary_original | primary_derivative | secondary | authored | family_lore`). Target expands this into three explicit axes:
  1. **Source Type:** `original | derivative | authored | unknown`
  2. **Information Quality:** `primary | secondary | undetermined | family_lore`
  3. **Evidence Role:** `direct | indirect | negative`
- **Reasoning ("The WHY") *(Live on `sourceFacts.whyLeading` via harvest intake; owner editor UI Target)*:** Leading conclusions explain in plain English why one interpretation currently prevails over conflicting records.

### Non-Negotiable Trust Rules *(Live)*

1. **Evidence first.** Important claims without a supporting source are visibly marked unsourced. A source reference alone does not prove a claim: show which detail it supports, how directly, what conflicts, and who reviewed it.
2. **Keep the review decision visible.** The private vault can mark supported claims and relationships about deceased people as accepted by AI. Confidence uses a 1–10 score with a short basis. Conflicting or sensitive evidence, possible identity matches, and story review go to the person. The Queue shows competing sources alongside the decision and keeps a history with one-click undo for automatic acceptance.
3. **Never silently merge people.** Two records that might be the same person stay separate until the person decides *same person*, *different people*, or *not sure yet*. No AI can merge or split identities.
4. **Keep the kinds of knowing apart.** Never flatten a record-supported fact, verbatim quote or transcription, owner conclusion, reasonable inference, historical context, family memory/lore, AI synthesis, and unresolved contradiction into one undifferentiated truth.
5. **Context is setting, not personal proof.** *"Cork was in famine in 1847"* enriches a Place or Topic; it is not evidence about an individual unless sources connect them.
6. **Corrections keep the trail.** Accepted claims and transcriptions can be superseded and names renormalized, but every correction is an attributed, append-only change—never a silent overwrite.
7. **Living people are private by default** (see [Living people, privacy and sharing](#living-people-privacy-and-sharing)).
8. **Sharing and publishing are explicit acts**, never a side effect of import, AI use, a suggestion, or a connection.
9. **No guarantee of accuracy.** The product never claims genealogical certainty, legal rights, archival completeness, or finished research.

---

## Trees: Separate Workspaces *(Target — single vault per owner is Live today)*

- **Live today:** One private owner-scoped vault per account.
- **Target architecture:** A person can keep **several trees**, each its own separate workspace switched like a profile—for their own family, a friend's or relative's tree, or a genealogist's clients. Switching is a deliberate move, not a filter.
  - **Inside a tree:** People, Relationships, Events, Claims, Sources and their files, Places, Projects and Questions, Stories/Creations, Notes, Research Logs, Negative Searches, and Lists. Nothing in one tree appears in another.
  - **Across all trees (account level):** Resources (curated archive directories, websites, software), Preferences, Personal AI Instructions, the AI connection, and the Queue (each Queue item names its tree). Whether **Topics** sit at account level or inside each tree remains an **open owner question** in [`site-guide-content.json`](site-guide-content.json).
  - **Connected AIs** work in the active tree by default, switch only when the person asks or names a tree, and never mix records across trees.

---

## Building Blocks

A **building block** is a named kind of information the person and their AI can save, connect, inspect, and revisit.

### Main Blocks

| Block | Status | What It Holds |
| --- | --- | --- |
| **Person** | Live (including `spellingVariants` & `proofLevel`/`proofProvenance`; owner Proof Ladder UI Target) | Living or deceased individual: names over time (birth, married, anglicized, nicknames), **spelling-variant clusters** with handwriting/phonetic notes, sex, living/deceased status, life summary, external IDs (e.g., FamilySearch ID). Can be an ancestor, witness, neighbor, or uncertain identity. |
| **Source** | Live (+ Target page/region anchors) | Any record, photograph, letter, journal, headstone, county book, newspaper item, oral-history recording, or written family memory. Holds original files, repository/provenance, citation, append-only verbatim transcriptions/indexed fields/translations/AI readings (`sourceContents`), rights, and privacy. Preserved once and connected across every person, place, and event it mentions. |
| **Place & Building** | Live (+ Target heritage/visiting dossiers) | Hierarchical, time-aware locations: country, county, parish, town, address, street, cemetery, church, temple, school, farm, house, building, workplace, ship. Tracks former names, border shifts over time, coordinates, linked media, and reusable historical context. |
| **Topic** | Live | Subject connecting many lives—a war, migration, famine, religious movement, occupation, community, or ship—always labelled as historical context with sources and time/place scope. |
| **Project & Question** | Live research tasks, findings & `negativeSearch` log; nested Projects/Questions Target | Structured research work (*Trace the Scottish line*, *Who were Mary Kelly's parents?*), research plans, attributed research reports, **search-outcome logs** (distinguishing empty searches from paywalls/unavailable collections with `retryAfter` dates), and written proof conclusions. |
| **Story & Creations** | Live written Stories; Target multimedia Creations Studio | Narratives written to be read (life sketches, migration stories, family histories)—and, once deep research lands, stored AI-produced **audio episodes, illustrated books, and short documentaries**, each recording authorship, request, and frozen citations to underlying sources. |

### Unambiguous Authorship & Supporting Records

- **Note** *(human-authored)* · **Research** *(AI-authored findings, audits, and search logs)* · **Story / Creations** *(co-authored; every version records author and request)*.
- **Claim** *(Live via `sourceFacts`: person-scoped candidate/accepted/conflict/rejected claims with `originalText`, `confidence`, `informationKind`, `proofLevel`, `proofProvenance`, `evidenceValuation`, `whyLeading`, and `auditTrail`; Target adds `superseded`, owner promotion UI, full 3-axis Evidence Analysis split, and non-person subjects)* — one statement a source makes about a subject. The product and AI tools say **Claim**, never "Fact."
- **Record Persona** *(Live)* — a person exactly as one record writes them (`"Jno. Smyth, Head, 42, b. Ireland"`), never rewritten to fit a conclusion; its link to a canonical Person starts proposed.
- **Relationship** *(Live)* — direct Person↔Person edges (`Couple`, `ParentChild` with lineage types, `Godparent`, `Guardian`, `Other`, plus social/FAN-club links via Connections) with dates, citations, and review state.
- **Event** *(Live)* — dated, approximate, inferred, or range events with places and multi-person roles (`primary`, `witness`, `officiant`, `family`, `other`).
- **Connection** *(Live)* — typed links (`about`, `mentions`, `depicts`, `taken_at`, `located_in`, `member_of`, `practiced`, `participated_in`, `worked_at`, `lived_at`, `buried_at`, `supports`, `contradicts`, `possibly_same_as`, `related`). Photos are a canonical case: one Source connects to every depicted person (with optional region/face boxes), the event, the place, and any story—AI-suggested tags arrive as proposals.
- **Many results rule *(Live doctrine)*:** When an AI finds many entries at once (e.g., 30 baptisms with a surname), it saves Research describing criteria and exclusions, a List of candidates, and Proposed Claims or Possible matches only for entries likely belonging to the family—never dumping 30 entries straight onto a Person profile.

---

<a id="multi-view-visual-atlas-active-build--tiered-visual-hierarchy"></a>
## Multi-View Visual Atlas *(Live on `/app/atlas` and `/app/timeline` — tiered visual hierarchy)*

Different research questions call for different lenses over the same underlying vault records. The Visual Atlas (`/app/atlas`, backed by owner-gated bounded snapshots in `convex/atlasReads.ts` and registered in `components/atlas/atlasViews.ts`) establishes an intentional **two-tier visual hierarchy** so essential views lead cleanly while bold experimental views can prove their value, earn promotion, or be retired:

<a id="primary-views-prominent-core-navigation"></a>
### Primary Views *(Live — Main URL-Synced Bar `?view=&person=`)*
1. **Interactive Pedigree / Landscape Tree** — pan/zoom ancestor exploration with recenter, source depth, and Proof Ladder indicators.
2. **Dynamic Color-Coded Fan Chart** — multi-generation radial chart with instant color lenses (*Generation*, *Birth Region*, *Source Count*, *Proof Status*, *Missing Evidence Heatmap*).
3. **Descendancy Explorer** — anchor on an ancestor and expand down through spouses, children, and cousin branches.
4. **Classic Family Group Sheet** — clean archival folio sheet showing parents, marriage facts, every child in birth order, events, and citations.
5. **Comparative Multi-Person Timeline** — stack a household or branch chronologically alongside overlapping historical context eras, highlighting multi-year source droughts (also available directly at `/app/timeline`).
6. **Migration & Place Atlas Map** — interactive geographic map plotting life events, homesteads, and migration arcs over time.

<a id="explorer-lab-views-secondary-tier--experiment-promote-or-retire"></a>
### Explorer Lab Views *(Live in Labelled Lab Drawer — Experiment, Promote, or Retire)*
7. **Evidence & Document X-Ray** — inspects linked people, citations, and competing claims (`EvidenceXRayView.tsx`, **Live**); pairing a side-by-side original scan and transcription pane remains **Target**.
8. **FAN-Club Social Web** — radial cluster graph of Friends, Associates, and Neighbors (witnesses, shared-event participants, overlapping-era neighbors).
9. **Detective Board *(Conflicts & Gaps Matrix)*** — triage board grouping disputed claims, possible duplicate matches, and missing critical records.
10. **Place Time-Machine** — pick any town, church, or homestead and scrub a decade slider to see every ancestor, event, and context note from that era.

---

## Multi-AI Continuity, `<2 KB` Gap Radars & The Library

<a id="bounded-2-kb-gap-radar-active-build"></a>
### Bounded `<2 KB` Gap Radar *(Live via `family_history_get_gap_radar`)*
Any connected AI—whether newly connected or returning months after a different model—needs instant situational awareness without scanning an entire tree. `family_history_get_gap_radar` (`lib/mcp/gapRadar.ts`, schema `family-history-gap-radar@1`) returns a deterministic **`<= 2,048` UTF-8 byte** structured JSON summary (measured over the final serialized JSON) for a single person (`personId`) or a top vault / selected-people priority slice (when `personId` is omitted). Living-person details are withheld (`redacted: true`):
- **Core payload:** identity, `proofLevel`, and `provenance` → compact facet states (`birth`, `death`, `parents`, `spouses`, `census`, `burial`, `places`, `sources` as `ok | missing | contested | unverified`) → missing `gaps` and open `conflicts` → `spellingVariants` → active (unexpired) `activeDeadEnds`.
- **Bounded overflow contract:** Variable-length strings are byte-bounded (`radarText`) before packing; if the serialized JSON still exceeds 2,048 UTF-8 bytes, `packGapRadar` sets `truncated: true` and deterministically trims entries (`spellingVariants` and `activeDeadEnds` on person radars; lowest-priority rows from `priorities` on overview radars) inside the 2,048-byte ceiling.

<a id="search-outcomes--expiring-retry-dates-active-build"></a>
### Search Outcomes & Retry Dates *(Live via `researchLog.negativeSearch`)*
Record unsuccessful searches honestly beside proven results—distinguishing **negative evidence** (an expected, complete record set was thoroughly searched and the person was absent) from **unsuccessful/blocked lookups** (`not_found`, `paywalled`, `unavailable`) with an optional `retryAfter` date via `family_history_save_research_work`. The log entry itself stays durable; once an optional `retryAfter` date passes, `family_history_get_gap_radar` drops the entry from `activeDeadEnds` (`lib/mcp/gapRadar.ts`) without triggering any automatic retry, letting the person or their AI decide whether to search again later.

### The Library (`/app/library`)
- **Live today:** Six anchored shelves over workspace records and curated references—**AI instructions** (owner-editable `vaultInstructions`, surfaced automatically in `family_history_get_brief`), **Research** (findings and tasks), **AI playbooks** (prompts validated against the live tool catalog with one-click copy), **Genealogical research skills** (`lib/library/skills.ts`), **Archive directory** (`lib/library/archiveDirectory.ts` by region and era), and **Resources** (place-and-era research packs and topics), alongside a link to Archive (`/app/archive`).
- **Target shelf additions *(evolves `AWF-0075`)*:** Dedicated pinned **Sources** (frequently used sources such as a family Bible or journal) and pinned **Stories** shelves with direct per-record pinning links.

### Manual + AI Intake & The 4-Generation Real-World Benchmark
- **Live today:** Expanded resumable MCP FamilySearch harvest batches (`family_history_import_tree_batch`, `family_history_get_tree_import`, up to 500 combined rows per batch) carrying rich vitals, places, alternate names, `spellingVariants`, `events`, `sources`, `citations`, verbatim `sourceContents`, `sourceFacts` (`proofLevel`, `evidenceValuation`, `whyLeading`), and `proofProvenance`; rich batched evidence saves (`family_history_save_records`); manual **GEDCOM 5.5.1 / 7.0** upload (`.ged` up to 3 MiB on `/app/imports` via `POST /api/import/gedcom`, with ANSEL/UTF-8 decoding and idempotent re-import); private media uploads; user-mediated capture imports; and owner-visible **Vault footprint** storage telemetry plus a **1,000-ancestor benchmark** projection on `/app/me`.
- **Target benchmark pass:** Run a permission-bounded **4-generation-plus-all-descendants** real-data harvest benchmark (~1,000 people with attached sources, transcriptions, and scans) using the live `/app/me` telemetry to confirm whether Family History keeps Core v1.26.0's Free `<1 GB` / Pro `50 GB` allowance or documents a Site Guide exception.

---

## Living People, Privacy and Sharing

Privacy is a quiet, strict boundary: historical research mostly uses public records about people long dead, while living people and private family material require deliberate control.

### Core Privacy Rules *(Product standard + Live enforcement status)*
- **Private by default *(Live)*:** Covers living people, unknown living status, private notes, correspondence, recent addresses, contributor details, restricted media, sensitive relationships, oral histories, and unreviewed family claims. Private does not mean hidden from the owner's own workspace.
- **Living-person and private-memory review gate:**
  - *Product rule:* Records about living people and private memories stay unreadable to connected AIs until the person has reviewed them.
  - *Live MCP enforcement today:* Connected-AI context reads withhold living-person private notes, living-person stories, and all unreviewed or AI-disallowed media and loose context, and `family_history_get_gap_radar` redacts living people (`redacted: true`); however, `family_history_get_context` (`view: "full"`) can still return structured living-person record fields (such as dates, relationships, or events) within an approved grant boundary without a per-record review flag. Closing that gap with explicit per-record living-person review gates is required hardening for new surfaces.
- **Never infer death from age *(Live)*:** Deceased status comes only from the person's explicit statement or supporting death evidence, with provenance visible.
- **Private, AI-readable, and public are separate states *(Live)*:** Something may be visible to the owner but not to the AI, or readable by the AI but never public/shared. Public historical context never makes linked family details public. A deceased label never makes linked living relatives, private notes, or sensitive relationships shareable.
- **Guarded public stories *(Live)*:** Public stories pass a living-person and privacy check plus a batch sensitive-info check, and can be unpublished by the person or their AI. Publishing one story never exposes the people, sources, notes, or tree around it.
- **Admin sees counts and metadata only *(Live)*:** Never the content of anyone's family records.
- **Marketing and examples use synthetic, clearly labelled families only *(Live)*:** Never private data, real credentials, or unresolved living-person material.
- **Identity is site-specific *(Live)*:** Signing in to or deleting a Family History account never signs a person into, deletes from, or moves data through another Assist site.
- **Data ownership & deletion *(Live JSON export; self-service account deletion pending `AWF-0086`)*:** The person owns their data, can view and correct it, and can download their workspace JSON export today. Self-service account deletion is not built yet (`AWF-0086`); `/delete-account` currently provides `support@assistwithlife.com` for deletion questions. When built, deleting a record or account must purge its attachments, derived copies, and content-bearing history.

### Sharing & Shared-Ancestor Lenses *(Live: public stories only · Target Phase 2: Shared-Ancestor Lenses)*
- **Live today:** The only sharing is guarded public-story publishing (Private, Unlisted, Public).
- **Target Phase 2 — Shared-Ancestor Lenses:** Any wider family sharing is per tree (never a whole account), uses the family access words (**Private, Unlisted, Trusted, Public**), is explicit, previewable, revocable, and attributed, and never silently broadens linked records:
  - **Living-Person Shield:** Living relatives outside a viewer's explicitly authorized scope stay completely invisible.
  - **Shared-Ancestor Lens:** Connecting with a relative anchors on an owner-approved **shared deceased ancestor**, granting visibility to that ancestor and upstream deceased ancestors only—never to non-shared branches (such as a cousin seeing your living mother or her lineage).
  - **Per-Item Privacy Control:** Individual notes, journals, photos, and claims support explicit visibility controls (`Just for me`, `Immediate family`, `Shared bloodline`).
  - **Strict Mixed-Record & Full-Layer Gate:** Every recipient view, count, reference, singleton metadata file, JSONL/JSON layer, Gap Radar, GEDCOM projection, RO-Crate descriptor, transcript, and original file byte MUST be generated solely from the recipient-authorized, reviewed dataset. Any mixed artifact (such as a deceased ancestor's census scan, transcript, citation, or relationship edge that also identifies a hidden living or `Just for me` person) MUST be omitted or redacted so no hidden identity can leak indirectly. Full archival original downloads stay strictly owner-only; any explicitly approved recipient download requires owner preview and confirmation with clear notice that delivered copies persist on the recipient's device after access is revoked.
  - **View + Drop-In Proposals:** Connected relatives may browse shared lines and contribute their own photos, memories, or corrections strictly as **Proposals** awaiting vault-owner review.

---

## Stories, Media & Export

### Stories *(Live)* & Creations Studio *(Target)*
Storytelling is a primary capability, not a decorative export. The author stays in control of voice, structure, and pacing; citations are not forced onto every sentence. The evidence layer is optional and traceable, historical context stays distinguishable from personal evidence, corrections flow through without erasing earlier versions, and every version records author and request. As research deepens, the Creations Studio *(Target)* extends this same citation-traceable model to AI-produced audio episodes, illustrated books, and short videos.

### Media *(Live paths & convergence Target)*
- **Every file belongs to a Source** (or future Creation), stored once and connected across everything it matters to. Originals are never altered; display copies, portrait crops, transcripts, and translations are derived files linked to the original.
- **New files start in private storage.** The connection that uploaded a source-linked image can read back its cleaned copy when confidence is sufficient and every attached person is known to be deceased. Original files, mixed or uncertain records, and broader AI access go through human review. Capture time and embedded GPS stay private proposals. Display copies strip EXIF/GPS.
- **Live storage paths & caps:** MCP evidence uploads write byte-exact originals to per-user private Backblaze B2 (default up to 20 MB rendered images; multipart uploads up to 512 MB for PDFs, TIFFs, HEIC, audio, and plain text, subject to operator/plan limits in `lib/media/siteDefaults.ts`). The website upload route currently stores uploads in private Convex file storage (default 25 MB cap) while converging onto the unified private B2 evidence pipeline *(Target)*.
- **Direct AI inspection without raw storage links *(Live)*:** Connected AIs receive reviewed, AI-allowed files via protected delivery or short-lived, re-verified Family History capability tokens—never raw storage-provider URLs or credentials.
- **Place media *(Live)*:** A Place's media count and list use accepted explicit Connections only. Possible mentions in titles or descriptions stay separate suggestions and never become accepted links on their own. **"Unlink from this place"** rejects accepted connections while keeping the media file intact. Paged Place People and Sources badges say **"loaded"**, while the other Place totals cover the whole place.
- **Audio and video:** Oral history and future video creations require a transcript as a derived file.

### Exportability *(Live JSON + Target OpenHeritage Vault)*
- **Live today (`/app/settings/data`):** Paginated owner JSON export covering the documented workspace export tables (`lib/vault/exportTables.ts`) with attribution and timestamps. Photos and scans appear in the export as metadata records; their original file bytes are not yet packaged inside the JSON download.
- **Target Full Portable Export:** 1-click owner download of an **[OpenHeritage Vault (OHV-1)](../product/openheritage-vault-standard.md)** preservation bag (RFC 8493 BagIt + RO-Crate 1.2 + lossless AI-native JSONL layers + raw media originals + standalone valid GEDCOM 7 GEDZip and GEDCOM 5.5.1 projections).

---

## The Queue *(Live)*

The Queue carries explicit human directives to a connected AI, following the family Queue contract in Core:

- **The directive is enough.** Attached references are grouped into three domain buckets—**who or where** (person, relationship, place, topic), **evidence** (source, claim, photo), and **work** (project, question, story, list) *(Live on Queue items; an "Add context" picker on the creation form is Target)*.
- **Lifecycle and order:** **Waiting on AI · AI working · Needs your input · Answered · Everything**, with *Needs your input* as an independent flag (never a state). Record states—harvested, audited, proposed, disputed, needs review, publishable—are never Queue states.
- **A directive never widens authority.** It cannot grant access to restricted records, permanent deletion, identity merges, or accepting disputed claims. When only the person can supply a missing detail, the item sets *Needs your input* with the smallest exact question.
- **Priority is the person's.** The AI never sets priority.
- **Requests vs. AI suggestions *(Live)*:** Requests the person asks their AI to add are ordinary Queue items marked added by your AI (`ai_on_request`). The AI's own unrequested ideas park in **AI suggestions** in the private Queue, hidden by default with a count; the person can edit first, accept, or dismiss them. Nothing runs before the person accepts. Family-history conclusions stay on their records as proposals until the person decides, never in the Queue.
- **The Queue is not the build tracker** (`docs/tracker/`) and not a research-task list; it carries a person's directives inside the product.

---

<a id="the-ai-connection-and-tools-live-contract--active-build-additions"></a>
## The AI Connection and Tools *(Live contract)*

The site's `/mcp` server exposes `family_history_*` tools over Streamable HTTP + OAuth. Tools return stable IDs and links, support replay-safe `operationId` retries, and attribute every write to the verified grant.

- **Connecting & Restrictions *(Live — AWL-0015)*:** A first connection gets every current and future tool with no end date. Each new client ID starts with the narrowest unreleased limits in the person's durable restriction record across all connections; no name or app identity matching is used. Existing client IDs keep their own grants. Either the person or AI can narrow, pause, revoke, or shorten an end date; only a revision-checked person action can Restore, Resume, widen, change an end date, or Forget. The floor is read without history scans; legacy conversion pages through all records and fails closed while incomplete. Settings lists every current connection separately. Archive and restore are reversible. AI may publish or unpublish stories after one batch sensitive-info check (`acknowledgeContactDetails` covers contact details on the first call; secrets refuse; remove only the person's own private details while keeping legitimate business contacts). Media review, rights, and living-person protections stay.
- **Hard Never-Permitted Boundary *(Live)*:** No AI can ever accept its own proposals, merge or split people, invite new people or change another person's access, permanently delete, **export the tree**, act on FamilySearch or any outside provider, or touch billing. No AI ever sees another owner's records, raw storage links, provider credentials, or raw database access. These are not grantable.
- **Tool Jobs:**
  1. **Orient *(Live)*:** Workspace overview (`family_history_get_brief`), counts, open research, Queue work, personal Library `vaultInstructions`, and bounded `<2 KB` Gap Radars (`family_history_get_gap_radar`).
  2. **Find & Read *(Live)*:** Server-side search across people (including alternate names, tags, and FamilySearch IDs), sources, places, topics, stories, research, and events; summary-first hydration with opt-in sections or full view.
  3. **Look at Evidence *(Live)*:** Inspect reviewed, AI-allowed images, scans, and audio through protected delivery.
  4. **Save & Import *(Live)*:** Resumable FamilySearch harvest batches (`family_history_import_tree_batch`, `family_history_get_tree_import` — people, relationships, events, sources, citations, verbatim contents, candidate claims), batched rich evidence/records (`family_history_save_records`, `family_history_add_source_content`), atomic result saves, and private B2 evidence uploads (`family_history_begin/finish_evidence_upload`).
  5. **Work the Queue *(Live)*:** Read, claim, checkpoint, ask the person a question, complete, add requested items, and park AI suggestions.

---

## Language & Tone

- Say **your AI** in user-facing copy; avoid "agent" in person-facing UI. Family History is the workspace, never the AI itself.
- Prefer human words (**person, family, relationship, place, building, event, source, claim, proof, question, context, story**) and **where this came from** or **research trail** over "provenance" for general readers.
- Label states honestly: **Harvested, Audited, Accepted, Proof-Ready**; **Proposed, Disputed, Rejected**; **Primary original, Derivative, Family lore, Historical context**.
- Never overclaim: never say *"the AI knows your family," "automatic genealogy," "searches every archive," "imports everything," "proves your ancestry," "writes the true story," "works with any AI,"* or *"connects all your accounts."* Name an AI client only to illustrate choice unless that client has been proven against production.
- The product is **Assist With Family History** (or **Family History** where shorter is clearer; *"Discover Their Stories"* is retired).
- Voice: calm, curious, humane, specific, and ambitiously clear—an archival **Family Folio**, never a generic SaaS dashboard or chatbot.

---

## Defaults for the Person and Their AI

Guidance reflected in `/ai`, `/ai.txt`, Library Skills, and tool descriptions (the person's own Preferences and Personal AI Instructions win wherever trust rules allow):

- **Start oriented:** Read the workspace brief, personal instructions, and the subject's `<2 KB` Gap Radar before searching.
- **Search before creating:** Reuse existing people, sources, places, and questions instead of duplicating.
- **Preserve originals first:** Save verbatim indexed fields, transcriptions, citations, and original files before extracting claims.
- **Propose and audit; never silently overwrite:** Record Proof Ladder status, separate attribution, evidence analysis, and `"why this leads"`; leave merges and acceptances to the person.
- **Record unsuccessful searches honestly:** Save where and how you searched, whether it was not found or blocked/paywalled, and a `retryAfter` date.
- **Keep context separate from personal proof:** Save place-and-era context on Places and Topics, never as personal proof.
- **Keep living people private:** Never expose unreviewed living-person records or private notes in summaries or stories.

---

## Live Platform Contracts & Pending Rollout Notes

### AWL-0015 revised decisions (2026-11-09)
Every new AI connection starts at the person's narrowest unreleased restriction floor; existing client IDs keep their own grant. Names and app identities never match connections. Only revision-checked person actions release restrictions. Settings offers Restore and Forget and lists every current connection. Your AI may publish and unpublish stories after one batch sensitive-info check: secrets refuse; one `acknowledgeContactDetails` count object covers contact details and can accompany the first call. Business contacts are expected; remove only the person's own private details. Media review, rights, and living-person protections stay.

### Collection scaling contracts — batch B implementation pending release
Stories can load additional pages; its search, facets, grouping and sorting cover loaded stories. The private merge-target lookup uses the same paged People Explorer as the website, with Load more and server-side substring search. Public stories keep their existing publication/privacy/redaction gates while reading a story-scoped graph. Operational migration details and remaining page work are in [the scale runbook](../operations/vault-counts-scale.md#batch-b-scoped-reads-and-compatibility-changes-release-pending).

Implementation note (pending release): Operations summaries cover the whole vault before filters; Operations and Story Writer use paged maintained scores after the v6 migration. Handoff export is paged with continuation. See [score scaling](../operations/person-scores-scale.md); Audit remains on its legacy path.

### Friend & Tester Pro Passes and storage caps *(Kit Synced `#200`; Admin UI Active build `#204`)*
- **Live on `main` (`#200`):** The canonical shared usage-limits and Pro Pass helpers are synced in `convex/lib/usageLimits/` (`core.ts` v2.0.1, `proGates.ts` v2.1.0, `proPasses.ts` v1.0.0), and `convex/usageLimits.ts` calls `defineProPlanConfig()` for plan defaults; live usage-limit callers do not yet pass a resolved Pro Pass.
- **Active build (Open PR `#204` — NOT Live):** The `proPasses` Convex table, the Admin UI card on `/app/api/admin/pro-passes` (linked from `/app/api/admin`), `/api/usage-limits/pro-passes`, and `ProPassClaimGate` in `/app` layout are in open PR `#204` and must not be described as live until merged.

---

## Core Philosophy Alignment

Alignment record per [Core Philosophy §17.5](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md#175-how-every-site-guide-cites-the-core):

```text
Document:      Assist With Family History — Site Guide
Canonical:     docs/planning/site-guide.md
Family Core:   Assist With Sites — Core Philosophy v1.26.0 (2026-12-09,
               scottjarvie/assistwithlife/main @ 5cc5fd3)
Aligned:       2026-12-09 — repository and public surfaces reviewed at
               origin/main 97b91d18c9bc39ce000ef2cfba58f2e2639aab09
Adopted:       Three-way assistance & "your AI" (§1); shared Queue contract with
               Needs your input flag & off-by-default AI suggestions (§4); Library
               with research, playbooks, skills, archives, resources & personal AI
               instructions (§4b); product-native Streamable HTTP + OAuth /mcp with
               AWL-0015 carried restriction floor (§5); catalog-generated /ai,
               /ai.txt & /llms.txt with honest proof posture (§6); attributed
               records, reversible archive & JSON export on /app/settings/data (§7);
               Core v1.26.0 storage allowance direction — Free 0–0.999 GB (under
               1 GB) / Pro 1–50 GB (50 GB) (§9, pending 4-generation benchmark);
               Core v1.26.0 zero "Coming" / "Coming soon" rule on all public
               surfaces (§10, verified clean across app/, components/, and lib/ via
               #205; check:public-ai-truth guards "Coming soon" across its fixed
               list of public files); support by email (§12); Family Folio light +
               dark design floor & phone shell (§13); family rail via manifest (§15);
               Local Sandbox/Live split & localhost-first lean CI (§16.2, §16.5, §16.6).
Active build / Gaps:
               - Storage allowance (§9): shared core v2.1.0 sets both
                 DEFAULT_PLAN_STORED_BYTES and the standard preset to Free 1 GB
                 and Pro 50 GB (decimal bytes). Family History uses standard
                 through defineProPlanConfig(). Effective enforcement is off
                 when no usageLimitSettings row exists.
               - Friend & Tester Pro Pass admin UI (Active build — open PR #204, NOT
                 Live): proPasses.ts v1.0.0 is synced (#200), but the proPasses table,
                 /app/api/admin/pro-passes card, /api/usage-limits/pro-passes route,
                 and ProPassClaimGate are unmerged in PR #204.
               - Media storage convergence (§9): MCP uploads store byte-exact
                 originals in private Backblaze B2 (lib/media/siteDefaults.ts defaults:
                 image 20 MiB, original/audio 512 MiB, voicenote 10 MB / 600 s);
                 browser /api/media/upload still writes to private Convex file storage
                 (web 25 MiB default) pending unified B2 convergence.
               - Self-service account deletion (§7): not built yet (AWF-0086,
                 superseding AWF-0074; needs version-exact B2 delete); /delete-account
                 and /app/settings/data state this honestly with email support.
               - Real-client MCP lifecycle proof (§5): server & catalog are deployed
                 and test-verified; real external client receipts remain open
                 (AWF-0085) and /ai states this explicitly.
               - Living-person per-record review gate on family_history_get_context
                 ("full" view) and Target phases (multi-tree workspaces, Trusted /
                 Shared-Ancestor Lenses sharing [§8], owner Proof Ladder promotion UI,
                 superseded claims & 3-axis evidence split, Evidence X-Ray side-by-side
                 scan/transcription pane, Queue "Add context" picker on creation form,
                 pinned Sources/Stories Library shelves [AWF-0075], Creations Studio,
                 OHV-1 / GEDCOM export).
Differs:       - Signed-in workspace routes live under /app/* (/app/me, /app/library,
                 /app/queue, /app/settings, /app/settings/ai, /app/settings/data,
                 /app/atlas, /app/timeline, /app/imports, /app/api/admin) instead of
                 root /me, /library, /queue, /admin (public redirects exist at
                 /settings/ai, /suggestions, and /queue/suggestions).
               - Queue groups already-attached references into three domain groups:
                 who or where, evidence, and work (§4; the creation form does not yet
                 have an "Add context" picker control).
               - Product UI and Site Guide terminology uses Claim (never "Fact"),
                 though internal schema (sourceFacts) and parts of the MCP catalog
                 (lib/mcp/catalog.ts) retain legacy "fact" wording; exposes the
                 10-view tiered Visual Atlas (/app/atlas) plus standalone /app/timeline.
               - Canonical Site Guide lives at docs/planning/site-guide.md (with
                 structured owner decisions in docs/planning/site-guide-content.json).
Evidence:      origin/main 97b91d18c9bc39ce000ef2cfba58f2e2639aab09; merged PRs #200,
               #201, #202, #203, #205; open PR #204; convex/schema.ts,
               convex/usageLimits.ts, convex/lib/usageLimits/{core,proGates,proPasses}.ts,
               lib/media/siteDefaults.ts, lib/mcp/{catalog,gapRadar,treeImport}.ts,
               components/atlas/atlasViews.ts, app/roadmap/page.tsx,
               app/delete-account/page.tsx, scripts/check-public-ai-truth.ts (0
               "Coming" / "Coming soon" matches across app/, components/, lib/).
```

---

## Related Documents

| Document | Use It For |
| --- | --- |
| [OpenHeritage Vault Standard (OHV-1)](../product/openheritage-vault-standard.md) | Draft open AI-era interchange and archival packaging spec (RFC 8493 BagIt + RO-Crate 1.2 + lossless JSONL + standalone GEDZIP/GEDCOM exports) |
| [Family Folio design system](../design/family-folio-system.md) | Visual tokens, components, and page families |
| [Ancestor data vault architecture](../product/ancestor-data-vault-philosophy-and-architecture.md) | Earlier June 2026 layered reference; this guide and OHV-1 win where newer |
| [Core Philosophy](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md) | Shared Assist family rules (Queue, MCP/OAuth, media, storage limits, navigation, launch) |
| [Tracker](../tracker/GUIDE.md) | Active build work, Cards, and Work Orders |

---

## Decisions

| Date | Decision |
| --- | --- |
| 2026-10-06 | Canonical Site Guide adopted; Projects + Questions, Claims (never "Facts"), multi-tree target model, Photos inside Sources, Topics for reusable context (scope open), sign-in approves AI. |
| 2026-11-17 | Scott: the home leads with the family motto (`Assist your AI to assist you with your family history.`). The signed-out home uses the drawn family recipe, with six parts from the live ideas list and seven record-kind chips. |
| 2026-12-08 | **Living Heritage Vault North Star adopted:** (1) 4-rung **Proof Ladder** (`Harvested → Audited → Accepted → Proof-Ready`) kept orthogonal to **Disposition** and **Provenance** (human vs. AI, exact model display hint, date) plus 3-axis evidence analysis; (2) **[OpenHeritage Vault (OHV-1)](../product/openheritage-vault-standard.md)** draft specification pairing archival BagIt/RO-Crate packaging + standalone GEDCOM 7/5.5.1 exports with AI-era proof, anchor, search-log, and bounded `<2 KB` Gap Radar layers; (3) **Tiered Visual Atlas** (Primary core views + Explorer Lab tier where experimental views earn promotion or retirement); (4) **Manual + AI Intake** benchmarked via a permission-bounded 4-generation-plus-descendants FamilySearch walk; (5) **Shared-Ancestor Lenses** *(Phase 2 Target, with strict mixed-record redaction and owner preview)* and **Stories/Audio Creations Studio** sequenced after deep research lands. |
| 2026-12-09 | **Core Philosophy v1.26.0 alignment & post-PR `#201` status sync:** Recorded §17.5 alignment against Core Philosophy **v1.26.0** (`scottjarvie/assistwithlife/main` `5cc5fd3`) — adopting zero `"Coming"` / `"Coming soon"` feature labels on public surfaces (verified live via `#205` and enforced by `check:public-ai-truth`) and Free `0–0.999 GB` / Pro `1–50 GB` storage direction (with the synced kit's `1 GB` Free code default documented honestly as an upstream sync gap pending the 4-generation benchmark). Promoted `#200` (Pro Pass kit), `#202` (Proof Ladder schema & harvest/audit intake, `spellingVariants`, `negativeSearch`, `<2 KB` Gap Radar, GEDCOM 5.5.1/7.0 import, Library AI instructions/skills/archive directory, `/app/me` vault footprint & 1,000-ancestor benchmark), and `#203` (10-view Visual Atlas on `/app/atlas` and live `/app/timeline`) to **Live**, while keeping open PR `#204` (Pro Pass Admin UI) explicitly marked **Active build** (not live). |
