# OpenHeritage Vault Standard (OHV-1) — Draft Specification

**Status:** Draft v0.1 (`2026-12-08`) · **Steward:** Assist With Family History  
**Goal:** Give the genealogy and heritage community an open, lossless, AI-era archive standard that works with every existing genealogy tool *today* while unlocking multi-AI research, rigorous Genealogical Proof Standard (GPS) workflows, primary-scan anchoring, and generational preservation for the next 50 years.

---

## 1. Why a New Standard Is Needed (And What We Refuse to Reinvent)

Every existing genealogy and archival standard solves a critical piece of the puzzle—and hits a hard ceiling in the AI era:

| Standard | What It Nails (Keep & Interoperate With) | Where It Hits a Ceiling in the AI Era |
| --- | --- | --- |
| **GEDCOM 7 + GEDZip (`.gdz`)** | Universal software interchange across FamilySearch, Ancestry, RootsMagic, Gramps, Legacy; clean UTF-8; standardized ZIP media container. | Tree-centric, not evidence-centric. Collapses claims onto person records; cannot cleanly express competing dates, *"why one claim leads,"* negative searches, spelling clusters, or multi-AI provenance. |
| **GEDCOM X** | Clean JSON/XML separation of Evidence vs. Conclusions, Sources, Personas, and Agents; powers FamilySearch's platform. | Limited desktop adoption; no native multi-AI audit trail, no `<2 KB` AI handoff inventories, no expiring negative-search logs, no IIIF-grade pixel/page anchors, no place/building heritage dossiers. |
| **Gramps Data Model** | Academically rigorous Source → Citation → Repository → Event relational model; strong witness/associate tracking. | Lossy when exported to GEDCOM; no AI-native provenance, no compact agent gap radars, no standardized multi-model cross-audit semantics. |
| **BCG Genealogical Proof Standard (GPS) & *Evidence Explained*** | The gold-standard methodology for source classification (original/derivative/authored), information quality (primary/secondary/lore), conflict resolution, and reasoned written proof arguments. | Human methodology, not a machine-readable interchange file format—leaving AI tools to treat unsourced guesses identically to original parish registers. |
| **IIIF (Presentation API 3.0)** | Archival gold standard for multi-page manuscripts, deep zoom, and exact image-region/canvas annotations. | Built for museums and libraries, rarely bundled inside personal family-history exports. |
| **RO-Crate + BagIt** | FAIR scholarly research packaging (`ro-crate-metadata.json` JSON-LD) with cryptographic SHA-256 fixity manifests for decades-long preservation. | Domain-agnostic container; needs genealogy and evidence semantics inside. |

### The Core Design Thesis of `OHV-1`

> **Do not force users to choose between compatibility and the future.**  
> An **OpenHeritage Vault (`.ohv.zip` / `.gdz`)** is a **polyglot archive**: one single portable ZIP bundle that is **simultaneously** a valid **GEDCOM 7 GEDZip** (opens directly in legacy genealogy software), a valid **RO-Crate** with SHA-256 fixity (archival preservation), **and** a rich **AI-native OpenHeritage Vault** containing every raw scan, exact region/page anchor, competing claim, Proof Ladder record, multi-AI audit trail, negative search log, place/building dossier, and `<2 KB` Gap Radar.

---

## 2. The Polyglot Bundle Layout

Every `OHV-1` export uses this deterministic directory layout:

```text
family-vault-2026-12-08.gdz  (valid GEDZIP + valid RO-Crate + valid OHV-1)
├── gedcom.ged                       # Valid GEDCOM 7.0 projection (opens in FamilySearch/Ancestry/Gramps/RootsMagic)
├── ro-crate-metadata.json           # JSON-LD scholarly provenance, rights & creator graph (RO-Crate 1.1+)
├── manifest-sha256.txt              # BagIt-compatible cryptographic fixity for every raw file
├── media/                           # Immutable raw originals (referenced by both gedcom.ged and openheritage/)
│   ├── sha256-<hash>.jpg            # Census scans, heirloom photos, headstones, letters
│   ├── sha256-<hash>.pdf            # County history books, scanned journals, probate packets
│   └── sha256-<hash>.m4a            # Oral-history audio, AI-produced family episodes
└── openheritage/                    # The AI-native lossless Heritage Vault layer (NDJSON + JSON)
    ├── vault.json                   # Spec version ("ohv@1"), tree metadata, home person, export timestamp
    ├── people.jsonl                 # Canonical persons, alternate names, spelling clusters, external IDs
    ├── relationships.jsonl          # Typed Person↔Person edges + lineage + proof state
    ├── events.jsonl                 # Multi-role dated/approximate/range events
    ├── places.jsonl                 # Hierarchical, time-scoped places, buildings, ships, churches, cemeteries
    ├── topics.jsonl                 # Reusable era/event/community/migration context
    ├── sources.jsonl                # Sources, repositories, rightsClass, archival URIs, external IDs
    ├── source-contents.jsonl        # Append-only verbatim indexed fields, transcriptions, translations, AI readings
    ├── personas.jsonl               # Record personas exactly as written before identity resolution
    ├── claims.jsonl                 # Generalized Claims + Proof Ladder + Separate Provenance + Evidence Valuation + "The WHY"
    ├── anchors.iiif.json            # Exact page/byte/pixel-region anchors tying claims & personas to raw media
    ├── connections.jsonl            # Typed graph links (depicts, lived_at, witness, contradicts, possibly_same_as)
    ├── negative-searches.jsonl      # Expiring dead-end search logs (where searched, query, result, retryAfter)
    ├── research.jsonl               # Projects, Questions, plans, research reports, written GPS proof summaries
    ├── creations.jsonl              # Stories, podcasts, illustrated books, videos + frozen citation manifests
    ├── instructions.json            # Owner preferences, custom AI instructions, active Library skill refs
    └── gap-radars/                  # Pre-computed <=2,048-byte per-subject AI Gap Radars
        ├── vault-index.json         # <=2 KB top-level vault map & priority gaps
        └── <personKey>.json         # <=2 KB surgical gap radar for instant zero-waste AI handoff
```

---

## 3. The Six AI-Era Primitives Missing From Legacy Formats

### 3.1 The 4-Rung Proof Ladder + Separate Orthogonal Provenance

`OHV-1` cleanly decouples **how strongly something is established** from **who performed each step**:

```json
{
  "claimId": "clm_01J...",
  "subject": { "kind": "person", "id": "per_KWCJ-RN4" },
  "predicate": "birth.date",
  "value": { "original": "14 Mar 1842", "formal": "+1842-03-14", "approximate": false },
  "originalText": "March 14, 1842 — baptized March 19, John son of Thomas & Agnes Jarvie",
  "proofLevel": "audited",
  "evidenceValuation": "primary_original",
  "whyLeading": "1842 leads over the 1840 headstone and 1843 family lore because the parish baptism was recorded within five days of birth by the officiating minister.",
  "conflictsWith": ["clm_01H_headstone_1840"],
  "provenance": [
    {
      "rung": "harvested",
      "actorKind": "ai",
      "actorId": "grant_codex_01",
      "model": "gpt-6.2-sol",
      "recordedAt": "2026-12-08T18:10:00Z",
      "method": "mcp_harvest"
    },
    {
      "rung": "audited",
      "actorKind": "ai",
      "actorId": "grant_claude_02",
      "model": "claude-opus-5-5",
      "recordedAt": "2026-12-08T19:04:00Z",
      "method": "cross_model_image_audit",
      "note": "Verified handwritten date on parish register folio 42 image against indexed transcript."
    }
  ]
}
```

- **`proofLevel` enum:** `"harvested" | "audited" | "accepted" | "proof_ready"`.
- **`evidenceValuation` enum (aligned with *Evidence Explained* / BCG GPS):**
  - `"primary_original"` — original record created near the event by a first-hand witness/official.
  - `"primary_derivative"` — index, transcript, or abstract derived from a primary record.
  - `"secondary"` — record created later or by an informant without direct first-hand knowledge.
  - `"authored"` — compiled genealogy, county history, or published biography.
  - `"family_lore"` — oral history, family memory, or unsourced tradition.
- **Orthogonal Provenance:** Every transition records `actorKind` (`"human" | "ai"`), verified `actorId`, optional client/model display hint (`model`), ISO timestamp (`recordedAt`), `method`, and short `note`.

### 3.2 Exact Media Anchors (Page, Byte & Image-Region Coordinates)

Instead of vaguely citing `"1900 US Census"` or `"History of Cache County (412 pages)"`, `OHV-1` adopts **IIIF-compatible region and passage anchors**:
- **Image / Scan Region:** `{ mediaSha256, page: 1, xywh: [120, 840, 2100, 95] }` — highlights exact Line 14 on a census image or a specific face in a wedding photo.
- **Book / Journal Text Anchor:** `{ mediaSha256, pageLabel: "147", byteStart: 184210, byteEnd: 184690, quoteSha256 }` — jumps directly to the exact passage inside a multi-hundred-page PDF or diary.

### 3.3 Spelling Clusters & Identity Disambiguation

Real historical records routinely spell one ancestor's name five ways (*Jarvie / Garvie / Jarvey / Jervie / Jarvis*). `OHV-1` models `spellingVariants[]` explicitly with phonetic/handwriting notes and record citations so every future AI automatically searches every proven variant without polluting the canonical display name.

### 3.4 Expiring Negative-Search Logs

Under the BCG Genealogical Proof Standard, **negative evidence** ("we searched the 1880 Utah census under all 4 spelling variants and did not find the household") is essential research—and stops the next AI from burning tokens repeating dead ends. Every entry carries:
- `searchedTarget` (repository/collection/URL)
- `queryUsed` (names, date range, locality, variants tried)
- `resultKind` (`"not_found" | "paywalled" | "unavailable"`)
- `checkedAt` + **`retryAfter`** (e.g., 180–730 days, or an upstream digitization event) so a 2026 dead end automatically becomes re-searchable in 2028!

### 3.5 Guaranteed `<= 2,048`-Byte AI Gap Radars

Borrowing directly from the Assist Research Vault v2 invariant: any subject (person, place, building, or research question) can emit a deterministic **`<= 2,048` UTF-8 byte** JSON Gap Radar (`family-history-gap-radar@1`) summarizing Proof Ladder status, facet states (`ok | missing | contested | unverified`), top gaps, open conflicts, spelling variants, and unexpired dead ends. Any newly connected AI reads one tiny JSON payload and immediately knows where to dig—never scanning 1,000 profiles blindly.

### 3.6 Living-Person Privacy & Shared-Ancestor Lens Metadata

Privacy boundaries travel cleanly in the vault model:
- `living` + `livingStatusUnknown` never degrade to "deceased" by age heuristic.
- Per-item `visibilityScope`: `"owner_only" | "immediate_family" | "shared_bloodline" | "public_story"`.
- Exports strip `owner_only` and unauthorized living-person records deterministically when generating a relative's Shared-Ancestor Lens bundle, while giving the owner a 100% complete lossless export of their own vault.

---

## 4. Progressive Disclosure: AI-Scale Depth, Human-First UX

`OHV-1` is built for a fundamental truth of the AI era: **an AI can write and parse thousands of detailed records, citations, transcriptions, and cross-checks—while a human wants the most important truth immediately visible.**

Applications implementing `OHV-1` should therefore project two coordinated views over the exact same data:
1. **Human-First Surface:** Lead with the accepted/leading conclusion, Proof Ladder badge, top primary scan, open conflicts requiring judgment, and clean visual exploration (Pedigree, Fan Chart, Descendancy, Family Group Sheet, Timeline, Map).
2. **Deep Research & AI Surface:** Full append-only transcriptions, competing claims, multi-AI audit history, pixel/page anchors, negative search logs, FAN-club associates, and `<2 KB` Gap Radars one click (or one tool call) away.

---

## 5. Compatibility & Roadmap

| Phase | Milestone |
| --- | --- |
| **Phase 1 *(Active Build)*** | Native Proof Ladder + orthogonal provenance, spelling clusters, `"the WHY"` reasoning, expiring negative searches, `<2 KB` Gap Radar MCP tool, rich resumable FamilySearch/GEDCOM intake, and live 4-generation benchmark telemetry. |
| **Phase 2** | 1-click polyglot `OHV-1` + `GEDCOM 7 / GEDZip` lossless exporter (with raw B2 scans & SHA-256 fixity manifests) + Shared-Ancestor Lens export filtering. |
| **Phase 3** | Open-source TypeScript + Python `ohv-1` validator/converter CLI (GEDCOM 7 ↔ GEDCOM X ↔ Gramps ↔ `OHV-1`), IIIF region annotation viewer, and community RFC with professional genealogists. |
