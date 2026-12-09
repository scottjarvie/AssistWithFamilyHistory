# Assist With Family History — Site Guide

The canonical product North Star and operating guide for **Assist With Family History**. Written for the people and AIs who build, audit, and evolve the site. Git keeps history; the [tracker](../tracker/GUIDE.md) holds active work. Shared rules every Assist site follows (support, storage limits, URL map, launch and update rules, navigation, delivery) live in the family [Core Philosophy](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md); visual language lives in the [Family Folio design system](../design/family-folio-system.md); the open AI-era interchange format lives in the [OpenHeritage Vault Standard](../product/openheritage-vault-standard.md); settled owner rulings live in [`site-guide-content.json`](site-guide-content.json).

---

## The North Star: The Multi-AI Living Heritage Vault

**Assist your AI to assist you with your family history.**

We are entering the era where people point their own AI—and whole swarms of specialized AIs—at archives, censuses, church registers, newspapers, shoebox photos, and local histories to uncover generations of real family history in a weekend. Chat threads scroll away and die. Traditional genealogy sites were built in the 1990s around *one tree, one box, one "official" answer*—terrible for conflicting records, spelling variants, faded scans, place and building histories, private family lore, or handing work cleanly from one AI to another.

**Assist With Family History is the permanent, visual, multi-AI Living Heritage Vault.**

It is the place you point **any** AI you choose—one AI to harvest records and scans, a second independent AI to cross-audit handwriting, dates, and family legends, a third to research the 1880s valley, farmhouse, and church, and a fourth to craft stories, audio episodes, illustrated books, or documentaries once the research is rich—all grounded in raw primary evidence that stays yours forever.

### Four Defining Principles

1. **AI-scale depth; human-first clarity.** AIs can gather, cross-reference, and write mountains of evidence, citations, alternate readings, and historical context—and we should store all of it generously. Yet when a human opens a person, place, or family line, **what matters most leads first**: current best understanding, key evidence, open conflicts, and clear visual hierarchy, with deeper layers one click away.
2. **Store raw forever so 2030 AIs out-read 2026 AIs.** Keep the original scan, photograph, journal page, book PDF, audio recording, and verbatim transcription untouched in per-user private storage—linked once across every person, household, street, and town it touches. Never summarize an original away; future models will decipher faded handwriting and cross-correlate clues today's models miss.
3. **Separate *how proven something is* from *who did the work*.** Every claim climbs an honest 4-rung **Proof Ladder** (`Harvested → Audited → Accepted → Proof-Ready`), while **Provenance** sits cleanly beside it—recording whether a human or an AI performed each step, which model/client did it, on what date, and the evidentiary weight of the source.
4. **Zero lock-in, bold open standards.** Speak fluent **GEDCOM 7 / GEDZip** so legacy genealogy apps open your tree effortlessly, while pioneering the open **[OpenHeritage Vault (OHV-1)](../product/openheritage-vault-standard.md)** standard for everything legacy formats forgot: exact page/region anchors, competing claims, multi-AI audit trails, expiring dead-end search logs, place/building dossiers, and `<2 KB` AI Gap Radars.

### What Family History Is *Not*

- **Not a single-answer tree website.** FamilySearch stays the shared global tree; this is your private, evidence-first Living Heritage Vault beside it.
- **Not an autonomous scraper or credential vault.** Your AI works in *your* environment under *your* direction. The site never holds FamilySearch, Ancestry, archive, or AI passwords, cookies, or sessions, and never crawls or acts in the outside world on its own.
- **Not a flat folder of files.** Every scan, photo, journal, book, and recording knows every person, place, building, event, claim, and creation connected to it.
- **Complete without an AI.** Everything an AI can import, organize, inspect, or edit can also be added, imported, reviewed, and curated directly by hand.

---

## The Person, Their AI Swarm, and the Site

- **The person** sets priorities, directs research, decides identity merges, approves sharing/publishing, owns their vault, and chooses which AI(s) connect.
- **Their AI swarm** hunts records in archives and FamilySearch, downloads scans and photos, transcribes handwriting, audits another AI's claims, researches towns and buildings, tracks dead ends, and creates stories and media—playing to each model's strengths across weeks, months, or years.
- **The site** preserves raw evidence byte-for-byte, models the full people/place/building/context graph, hands any connecting AI a `<2 KB` Gap Radar and Library Playbook so zero tokens are wasted, visualizes the vault through classic and experimental views, enforces strict privacy and proof boundaries, and guarantees portable export.

**Boundary rule:** The site governs only its own boundary—which tools and records a connected AI may read or save here. A broad conversation never authorizes one private read or write inside Family History, and a refused tool call never polices the user's outside conversation.

---

## Trust Rules & The 4-Rung Proof Ladder

Genealogy carries real emotional and factual weight for living families. These rules hold everywhere—for every user, every import, and every AI:

### The 4-Rung Proof Ladder *(Orthogonal to Provenance)*

Inspired by the **Board for Certification of Genealogists (BCG)** and the 5-part **Genealogical Proof Standard (GPS)** (*reasonably exhaustive research, complete citations, thorough analysis & correlation, conflict resolution, and a soundly reasoned written conclusion*), without forcing approval paralysis during a 1,000-person harvest:

| Rung | Meaning | What the User Sees |
| --- | --- | --- |
| **1. Harvested** | Captured from an import, FamilySearch walk, archive search, or upload—visible immediately so exploration is instant, never masquerading as proven fact. | Clearly badged **Harvested** (unverified). |
| **2. Audited** | Independently cross-checked against original evidence (by a human or a second AI): transcription compared to image, spelling variants grouped, conflicts surfaced, and *"why this leads"* drafted. | Badged **Audited**, with any open conflicts highlighted in amber. |
| **3. Accepted** | Explicitly confirmed by the vault owner (individually or via clean zero-conflict batch approval). Conflicts, identity merges, and living-person status always require explicit owner confirmation. | Badged **Accepted**—leads the canonical profile while keeping competing claims visible beside it. |
| **4. Proof-Ready** | Meets all 5 Genealogical Proof Standard checks: original primary evidence cited, exhaustive search log including negative searches, zero unresolved conflicts, and a written proof summary. | Badged **Proof-Ready** (gold archival standard). |

### Separate Provenance & Evidence Valuation

Never bake `"AI"` into the proof rung name. Store provenance cleanly beside every record and transition:
- **Actor & Method:** `human` vs. `ai` (server-derived authority via verified session or OAuth grant), plus display attribution (**client/model name**, **exact date**, and **method**: manual entry, GEDCOM/FamilySearch import, MCP harvest, cross-audit).
- **Evidence Valuation:** Distinguish **Primary Original** (e.g., original parish register scan), **Primary Derivative** (typed index/transcript), **Secondary** (death certificate naming birth year), **Authored** (county history book), and **Family Lore** (oral history/memory).
- **Reasoning ("The WHY"):** Every leading conclusion explains *why* it currently wins over competing claims (e.g., *"1842 leads over 1840 headstone because the parish baptism was recorded within days of birth"*).

### Non-Negotiable Guardrails

1. **Evidence first.** Important claims without a supporting source are visibly marked unsourced.
2. **Proposals are not silent overwrites.** An AI may *harvest*, *propose*, or *audit* claims, relationships, and possible matches; only the person accepts conclusions or merges/splits identities.
3. **Never silently merge people.** Possible duplicate identities stay linked as *Possible match* until the person decides *same person*, *different people*, or *not sure yet*.
4. **Keep kinds of knowing apart.** Never flatten a primary record, verbatim quote, transcription, inference, historical context, family lore, AI synthesis, and unresolved conflict into one undifferentiated "fact."
5. **Context is setting, not personal proof.** *"Cork suffered famine in 1847"* enriches a Place or Topic; it never becomes proof about an individual without evidence.
6. **Corrections keep the trail.** Superseding a claim, transcription, or file appends to history rather than erasing prior readings.
7. **Living people are private by default** (never infer death from age alone).
8. **Sharing and publishing are explicit acts**, never side effects of import, AI connection, or suggestion.
9. **Honest limits.** The product never claims genealogical certainty, legal rights, archival completeness, or finished research.

---

## Trees: Separate Workspaces

A person can keep **several trees**, each its own clean workspace switched like a profile—for their own family, a spouse's lines, a relative's tree, or a genealogist's client work.

- **Inside a tree:** People, Relationships, Events, Claims, Sources and their files, Places, Projects, Questions, Stories/Creations, Notes, Research Logs, Negative Searches, and Lists. Nothing leaks across trees.
- **Across all trees (account level):** Library Skills & Curated Archive Directory, Personal Preferences & AI Instructions, Topics (reusable historical context), AI Connections, and the Queue (each Queue item names its tree).
- **Connected AIs** operate in the active tree by default and switch only when explicitly directed.

---

## Building Blocks: The Living Heritage Graph

A family tree is one view of the vault, never its ceiling. The vault connects people, raw evidence, places, buildings, communities, eras, research loops, and finished creations:

### Core Blocks

| Block | What It Holds |
| --- | --- |
| **Person** | Living or deceased individual: primary name, alternate names over time, **spelling-variant clusters** (*Jarvie / Garvie / Jarvey* with handwriting notes), sex, living status, life summary, external IDs (FamilySearch PID, Find a Grave, WikiTree), Proof Ladder state, and provenance. Can be an ancestor, relative, witness, neighbor, or unresolved persona. |
| **Source & Raw Files** | Any original artifact: census scan, vital certificate, church register, photograph, handwritten journal, letter, county history book, newspaper clipping, headstone, map, audio oral history, or video. Preserved byte-exact once in per-user private storage and linked across every person, household, event, place, and creation it touches—with **exact page, line, and image-region anchors** and append-only verbatim transcriptions, indexed fields, translations, and multi-AI readings. |
| **Claim** | One structured, source-backed statement about a Person, Relationship, Event, Place, or Building: exact original wording, normalized value, Proof Ladder rung, separate provenance (actor, model, date), evidence valuation, confidence, competing claims, and plain-English **"why it leads."** The product says **Claim**, never flattening uncertainty into "Fact." |
| **Place & Building** | Hierarchical, time-aware locations: countries, counties, parishes, towns, streets, **homesteads, farms, churches, temples, schools, mines, workplaces, ships, and cemeteries**. Tracks former names, border shifts, coordinates, reusable era context, linked books/photos, and modern heritage/visiting details. |
| **Topic** | Reusable historical context connecting many lives—a war, migration corridor, famine, religious movement, trade, epidemic, or ship—explicitly marked as historical context with time/place scope and sources. |
| **Project & Question** | Goal-driven research scopes (*Trace the 4-generation jarvie line*, *Break the 1840 Scotland brick wall*) containing open Questions, plans, research logs, **expiring negative-search logs** (where searched, query used, why empty/paywalled, `retryAfter` date), and reasoned written conclusions. |
| **Story & Creations** | Written biographies, migration narratives, life sketches—and as research matures, **multimedia creations** produced from the vault: audio podcast episodes, illustrated family books, and short documentaries, each storing a frozen citation trail back to the exact primary scans behind it. |

### Clear Authorship & Supporting Structures

- **Note** *(human-authored)* vs. **Research** *(AI-authored findings, audits, and negative searches)* vs. **Story / Creations** *(co-authored, every version attributed)*.
- **Record Persona** — a person *exactly as one record writes them* (`"Jno. Smyth, Head, 42, b. Ireland"`), kept distinct from the canonical Person until linked.
- **Relationship** — direct Person↔Person links (`Couple`, `ParentChild` with biological/adoptive/step/foster/guardianship lineage, `Godparent`, `Guardian`, `Witness`, `Neighbor`, `Associate`) with dates, proof state, and citations.
- **Event** — dated/approximate/range occurrences (vital, census, migration, military, land, probate, church, residence, occupation) with multi-person roles (`primary`, `witness`, `officiant`, `family`, `neighbor`).
- **Connection** — typed graph links (`depicts`, `mentions`, `lived_at`, `worked_at`, `buried_at`, `supports`, `contradicts`, `possibly_same_as`) with optional face/region boxes on scans and photos.
- **Lists, Preferences & Library** — custom research lists (*Brick walls · Graves to photograph · Missing 1880 census*), personal Preferences, and the active Library Playbook.

---

## Multi-View Visual Atlas *(With Clear Visual Hierarchy)*

People do not experience family history through a single spreadsheet. The site embraces a **rich, playful multi-view Visual Atlas** organized in two clear tiers so proven views lead and bold experimental views can thrive, earn promotion, or be retired cleanly:

### Primary Views *(Front-and-Center Hierarchy)*
1. **Interactive Pedigree / Landscape Tree** — smooth pan/zoom ancestor exploration with quick recenter and Proof Ladder / source depth indicators.
2. **Dynamic Color-Coded Fan Chart** — multi-generation radial fan chart with instant color lenses (*Generation*, *Birth Region/Country*, *Source Count*, *Proof Ladder Rung*, *Missing Evidence Heatmap*).
3. **Descendancy Explorer** — anchor on any ancestor (such as a 4th-generation great-great-grandparent) and cascade down through every spouse, child, and cousin branch.
4. **Classic Family Group Sheet** — clean archival folio sheet for parents, marriage details, every child in birth order, events, and citations.
5. **Comparative Multi-Person Timeline** — stack an ancestor, household, or branch chronologically alongside overlapping historical context eras, automatically spotlighting multi-year source droughts.
6. **Migration & Place Atlas Map** — geographic map plotting life events, homesteads, and migration arcs over time.

### Explorer Lab Views *(Secondary Tier — Built to Experiment, Promote, or Retire)*
7. **Census & Evidence X-Ray** — split-pane view pairing scanned documents/transcriptions with every linked household member, address, and competing AI reading.
8. **FAN-Club Social Web** — visual cluster graph of Friends, Associates, and Neighbors (witnesses, shared-event participants, overlapping-era neighbors) for breaking brick walls.
9. **Detective Board *(Conflicts & Gaps Matrix)*** — triage board grouping disputed dates, possible duplicate matches, and missing critical records across the active line.
10. **Place Time-Machine** — pick any town, church, or homestead and scrub a decade slider to see every ancestor, event, scan, and local history note from that era.

---

## Multi-AI Swarm Readiness, `<2 KB` Gap Radars & The Library

Any connected AI—whether it is arriving for the first time or picking up six months after a different model—should achieve instant situational awareness without burning tokens re-reading 1,000 profiles:

- **`<2 KB` Gap Radar:** A guaranteed `<= 2,048`-byte structured summary for any person or vault priority slice reporting Proof Ladder status, facet completeness (`birth`, `death`, `parents`, `spouses`, `census`, `burial`, `places`, `sources`), open conflicts, known spelling variants, and active (unexpired) dead-end searches.
- **Expiring Negative-Search Logs:** Recording *what was searched and NOT found* prevents the next AI from repeating wasted searches—while an explicit `retryAfter` date ensures a 2026 paywall or undigitized register gets re-checked automatically in 2028.
- **The Real Library (`/app/library`):** Four living shelves instead of static copy-paste notes:
  1. **Personal AI Instructions** — the owner's standing rules (citation rigor, priority lines, storytelling tone, privacy preferences), automatically surfaced to connected AIs.
  2. **Research Skills & Playbooks** — reusable workflows any AI can run (*Harvest 4 Generations + All Descendants from FamilySearch*, *BCG Genealogical Proof Standard Audit*, *1800s Handwriting & Spelling-Variant Detective*, *Place & Building Historian*, *Family Myth Fact-Checker*).
  3. **Curated Archive & Site Directory** — region- and era-organized starting directories beyond FamilySearch (newspapers, parish registers, land/probate indexes, passenger lists, local historical societies) that help AIs hunt broadly and go even further.
  4. **Research & Context Archive** — saved findings, research tasks, place/era dossiers, and topics.

### Manual + AI Intake & The 4-Generation Real-World Benchmark

The vault supports **both** rich manual imports (GEDCOM 5.5.1 / 7.0 uploads, direct scan/photo/book uploads, browser capture) **and** high-throughput AI harvests where a user lets their AI (such as Codex or Grokbot in their own browser session) walk FamilySearch or archives to pull **every person, every relationship, every vital/event detail, every source, every verbatim transcription, and every original scan/photo**.

Our flagship real-world benchmark is a **4-generation-plus-all-descendants harvest** (~1,000 people with attached sources, census images, photos, and local context), paired with live storage-and-cost telemetry so Free vs. Pro tiers reflect real-world per-user database and Backblaze B2 economics rather than guesses.

---

## Living People, Privacy & Shared-Ancestor Lenses

Privacy is a quiet, rock-solid foundation—protecting living families while making generational sharing effortless:

### Default Protections *(Enforced Everywhere Today)*
- **Private by default** covers living people, unknown living status, private notes, correspondence, unreviewed media, sensitive relationships, oral histories, and unreviewed family claims.
- **Never infer death from age.** Deceased status requires explicit owner statement or documented death evidence.
- **Private, AI-readable, and shareable are independent states.** Unreviewed media and living-person private notes remain unreadable to connected AIs until reviewed.
- **Guarded Public Stories** pass living-person and sensitive-info checks before publication and never expose the surrounding tree, raw scans, or private notes.
- **Admin sees counts and metadata only**—never anyone's private family content.

### Shared-Ancestor Lenses *(Target Family Sharing Architecture)*
To solve the real-world *"my cousin should see our shared grandparents, never my living mom or private hunches"* challenge cleanly:
- **Living-Person Shield:** Living relatives outside a viewer's own explicitly authorized inner circle are completely invisible (never even revealing existence).
- **Shared-Ancestor Lens:** Connecting with a relative anchors on a **shared deceased ancestor** (e.g., paternal grandparents). The relative automatically sees those shared ancestors and everyone *upstream*—plus linked non-private census scans, homestead dossiers, stories, and creations—while unrelated branches (like your mother's side) remain completely hidden.
- **Three-Level Per-Item Control:** Any note, journal, photo, or claim can be marked **"Just for me"** (strictly owner-only even on a shared ancestor), **"Immediate family"**, or **"Shared bloodline."**
- **View + Drop-In Proposals:** Connected relatives can explore shared lines and contribute their own photos, memories, or corrections as **Proposals** that the vault owner reviews and accepts—never overwriting the owner's research.

*(Implementation note: today's live sharing surface is guarded public-story publishing; Shared-Ancestor Lenses ship in Phase 2 after the 1,000-person benchmark validates the vault model and storage economics.)*

---

## Media, Originals & Creative Studio

Family history is deeply visual and documentary. Every file belongs to a Source (or Creation), is stored byte-exact in per-user private Backblaze B2 object storage, and is never mutated:

- **One private upload path** for humans and connected AIs, with multipart uploads up to 512 MB for scanned books, multi-page PDFs, TIFFs, and oral-history audio (expanding to video and finished book bundles as the Creations Studio comes online).
- **Metadata hygiene:** Display renditions strip EXIF/GPS; embedded camera capture time and GPS arrive only as reversible private proposals.
- **Direct AI visual reading without raw storage links:** Connected AIs read reviewed, AI-allowed scans and audio through short-lived, re-verified capability delivery—never receiving raw bucket credentials or shareable storage URLs.
- **Place media uses accepted explicit Connections only**—mentions in titles never become accepted place links automatically.
- **Creations Studio *(Horizon after Deep Research)*:** Once a line has strong primary evidence, AIs craft written narratives, multi-voice audio episodes, illustrated books, and short documentaries—stored back in the vault with frozen citation manifests linking every output to the exact sources behind it.

---

## Exportability & Zero Lock-In

Everything in a user's workspace belongs to the user:
- **Today:** Complete paginated owner JSON export of all structured records and provenance, plus honest account-deletion roadmap.
- **Target Full Portable Export:** 1-click download of a **polyglot [OpenHeritage Vault (OHV-1)](../product/openheritage-vault-standard.md) bundle**—simultaneously a valid **GEDCOM 7 / GEDZip** archive (for FamilySearch, Ancestry, Gramps, RootsMagic), a valid **RO-Crate** with SHA-256 fixity, and a lossless AI-native vault including every original scan, photo, journal, book, proof trail, and creation.

---

## The Queue

The Queue carries explicit human directives to a connected AI, following the Assist family Queue contract:

- **The directive is enough.** Optional context links attach **who or where** (person, relationship, place, topic), **evidence** (source, claim, photo), or **work** (project, question, story, list).
- **Lifecycle and order:** **Waiting on AI · AI working · Needs your input · Answered · Everything**, with *Needs your input* as an independent flag. Record states—harvested, audited, proposed, disputed, needs review, publishable—are never Queue states.
- **A directive never widens authority.** Priority belongs strictly to the person. AI-originated work ideas park quietly in **AI suggestions** (hidden by default with a count) and never run until the person accepts.

---

## The AI Connection and Tools

The site's `/mcp` server (Streamable HTTP + OAuth) exposes `family_history_*` tools. Every tool is replay-safe, owner-scoped, boundary-checked, and attributed:

- **Connecting & Restrictions (AWL-0015):** A first connection gets every current and future tool with no end date. Each new client ID starts at the person's narrowest unreleased restriction floor across connections (no app-name matching). Either the person or AI can narrow, pause, revoke, or shorten expiry; only a revision-checked person action can restore, resume, widen, or forget. Archive and restore are reversible. Story publishing runs batch sensitive-info checks (secrets refuse; contact details accept one batch acknowledgement).
- **Hard Never-Permitted Boundary:** No AI can ever accept its own proposals, merge or split identities, invite relatives or alter sharing access, permanently delete records or files, bulk-export the whole vault, act on external providers, or touch billing. No AI ever sees another owner's records, raw storage URLs, provider credentials, or raw database access.
- **Core AI Tool Jobs:**
  1. **Orient** — active tree overview, counts, personal Library instructions, open Queue work, and `<2 KB` Gap Radars.
  2. **Find & Read** — server-side filtered, paginated search across people (including alternate names and FamilySearch IDs), sources, places, topics, events, stories, and research; summary-first hydration with opt-in full detail.
  3. **Inspect Evidence** — read reviewed, AI-allowed scans, images, transcriptions, and audio directly.
  4. **Harvest & Save** — high-throughput resumable tree/source/event batch imports, atomic or per-item rich record saves (preserving verbatim `sourceContents`, `recordPersonas`, Proof Ladder states, spelling variants, negative searches, and connections), and replay-safe private media uploads.
  5. **Work the Queue** — claim, checkpoint, ask the smallest exact question, complete, or suggest follow-up work.

---

## Voice, Language & Truthfulness

- Say **your AI** in user-facing copy (avoid robotic "agent" jargon). Family History is the workspace, not the AI.
- Lead with human words: **person, family, relationship, place, building, event, source, claim, proof, question, context, story**.
- Label states honestly: **Harvested, Audited, Accepted, Proof-Ready** beside clear attribution (*Human* or *AI · Model · Date*) and evidence type (*Primary original, Derivative, Family lore, Historical context*).
- Never overclaim: never say *"automatic genealogy," "searches every archive," "proves your ancestry,"* or *"connects all your accounts."*
- Visual character: a calm, luminous archival **Family Folio**—warm parchment and crisp ink, generous hierarchy, zero generic SaaS slop.

---

## Live Platform Contracts & Pending Rollout Notes

### AWL-0015 revised decisions (2026-11-09)
Every new AI connection starts at the person's narrowest unreleased restriction floor; existing client IDs keep their own grant. Names and app identities never match connections. Only revision-checked person actions release restrictions. Settings offers Restore and Forget and lists every current connection. Your AI may publish and unpublish stories after one batch sensitive-info check: secrets refuse; one `acknowledgeContactDetails` count object covers contact details and can accompany the first call. Business contacts are expected; remove only the person's own private details. Media review, rights, and living-person protections stay.

### Collection scaling contracts — batch B implementation pending release
Stories can load additional pages; its search, facets, grouping and sorting cover loaded stories. The private merge-target lookup uses the same paged People Explorer as the website, with Load more and server-side substring search. Public stories keep their existing publication/privacy/redaction gates while reading a story-scoped graph. Operational migration details and remaining page work are in [the scale runbook](../operations/vault-counts-scale.md#batch-b-scoped-reads-and-compatibility-changes-release-pending).

Implementation note (pending release): Operations summaries cover the whole vault before filters; Operations and Story Writer use paged maintained scores after the v6 migration. Handoff export is paged with continuation. See [score scaling](../operations/person-scores-scale.md); Audit remains on its legacy path.

---

## Related Documents

| Document | Purpose |
| --- | --- |
| [OpenHeritage Vault Standard (OHV-1)](../product/openheritage-vault-standard.md) | Open AI-native genealogy & heritage interchange format (polyglot GEDCOM 7 / GEDZip + RO-Crate + AI evidence/proof layers) |
| [Family Folio design system](../design/family-folio-system.md) | Visual tokens, page families, and component architecture |
| [Ancestor data vault architecture](../product/ancestor-data-vault-philosophy-and-architecture.md) | Earlier layered data model reference (June 2026); this guide and OHV-1 supersede where newer |
| [Core Philosophy](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md) | Shared Assist family rules (Queue, MCP/OAuth, media, storage limits, navigation, launch) |
| [Tracker](../tracker/GUIDE.md) | Active build work, Cards, and Work Orders |

---

## Owner Decisions Log

| Date | Decision |
| --- | --- |
| 2026-10-06 | Canonical Site Guide adopted; Projects + Questions, Claims (never "Facts"), multi-tree model, Photos inside Sources, Topics for reusable context, sign-in approves AI. |
| 2026-11-17 | Home leads with the family motto (`Assist your AI to assist you with your family history.`), drawn family recipe with six parts and seven record-kind chips. |
| 2026-12-08 | **Living Heritage Vault North Star locked:** (1) 4-rung **Proof Ladder** (`Harvested → Audited → Accepted → Proof-Ready`) with separate orthogonal provenance (**Human vs. AI, exact model, date**) and evidence valuation; (2) **OpenHeritage Vault (OHV-1)** open standard pairing lossless GEDCOM 7/GEDZip compatibility with modern AI-era evidence, audit, anchor, negative-search, and `<2 KB` Gap Radar layers; (3) **Multi-View Visual Atlas** with clear visual hierarchy (Primary core views + Explorer Lab views that can thrive, earn promotion, or retire); (4) **Manual + AI Full Harvest** benchmarked on **4 generations up + all descendants** (~1,000 people with every source and scan); (5) **Shared-Ancestor Lenses** (View + Drop-In Proposals, living-person shield, per-item privacy) and **Stories/Audio Creations Studio** sequenced after deep research lands. |
