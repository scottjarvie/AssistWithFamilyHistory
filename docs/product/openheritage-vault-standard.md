# OpenHeritage Vault Standard (OHV-1) — Draft Specification

**Status:** Draft v0.2 (`2026-12-08`) · **Steward:** Assist With Family History  
**Scope:** An open, archival-grade, AI-era packaging and data specification for personal family history vaults. Designed to pair **clean interoperability** with legacy genealogy software and **strict privacy/fixity guarantees** with the evidence, proof, provenance, anchoring, and bounded AI-handoff primitives that legacy formats cannot express.

> **Honesty notice:** `OHV-1` is an active draft specification, not yet a shipped export button or ratified industry standard. Compatibility claims against third-party importers will only be advertised once proven against real round-trip test fixtures in our Compatibility Matrix below.

---

## 1. Standards Comparison: Keep What Works, Invent Only What Is Missing

| Standard | Strengths We Reuse Directly | Where It Stops Short in the AI Era |
| --- | --- | --- |
| **GEDCOM 5.5.1 & GEDCOM 7 / GEDZip (`.gdz`)** | Broadest genealogy interchange ecosystem. GEDCOM 7 enforces UTF-8, clean URIs, and ZIP media bundling (`.gdz` with `gedcom.ged` + `FILE`-referenced media); GEDCOM 5.5.1 remains required by major importers such as FamilySearch Genealogies. | Tree-centric, not evidence-centric. Collapses claims onto person records; cannot cleanly carry competing dates, *"why one claim leads,"* 3-axis evidence analysis, search-outcome logs, spelling clusters, or multi-AI provenance. |
| **GEDCOM X** | Clean JSON/XML separation of Evidence vs. Conclusions, Sources, Personas, and Agents. | Narrow desktop tool support; no multi-AI audit trail, no bounded `<2 KB` AI Gap Radars, no expiring search-outcome logs, no standardized region/passage selectors, no place/building heritage dossiers. |
| **Gramps Data Model** | Rigorous relational Source → Citation → Repository → Event model and strong associate/witness support. | Export to GEDCOM loses structural nuance; no native multi-AI provenance or bounded agent-handoff inventories. |
| **BCG Genealogical Proof Standard (GPS) & *Evidence Explained*** | Industry benchmark for source classification (original / derivative / authored), information quality (primary / secondary / undetermined / lore), evidence role (direct / indirect / negative), conflict resolution, and written proof arguments. | Methodology rather than a machine-readable interchange bundle—so AI tools routinely blur unsourced indexes with primary scans. |
| **IIIF Presentation API 3.0** | Museum/library standard for multi-page canvases, deep zoom, and spatial image annotations. | Designed for institutional web servers; personal archives need offline-first content-addressed selectors that can also project cleanly to IIIF 3.0. |
| **RO-Crate 1.2 + BagIt (RFC 8493)** | FAIR scholarly JSON-LD metadata (`ro-crate-metadata.json`) paired with standardized cryptographic fixity (`bagit.txt` + `data/` payload + `manifest-sha256.txt`). | Domain-agnostic archival shell; needs genealogy, evidence, and privacy semantics inside. |

### The `OHV-1` Architecture Decision: Clean BagIt + RO-Crate Shell + Standalone GEDCOM Projections

Rather than smuggling unreferenced sidecars inside a `.gdz` file (which breaks strict GEDZIP `FILE`-reference expectations) or misusing BagIt layout rules, an **OpenHeritage Vault (`.ohv.zip` or directory)** is a **strictly conforming RFC 8493 BagIt bag** containing:
1. A pinned **RO-Crate 1.2** root dataset inside `data/` (`data/ro-crate-metadata.json`),
2. The lossless **OHV-1** UTF-8 JSON / JSON Lines (`application/jsonl`) vault graph in `data/openheritage/`,
3. Content-addressed raw media originals in `data/media/`, AND
4. **Separately valid, standalone interchange exports** in `data/exports/`—including a strictly valid **GEDCOM 7.0 GEDZip** (`family-tree-gedcom7.gdz`) and a strictly valid **GEDCOM 5.5.1** file (`family-tree-gedcom551.ged`)—so legacy software receives an exact, unpolluted file while archivists and AI tools keep 100% lossless fidelity.

---

## 2. Conforming Package Layout (RFC 8493 BagIt + RO-Crate 1.2)

```text
family-vault-2026-12-08.ohv/           # Valid RFC 8493 BagIt bag (can be zipped as .ohv.zip)
├── bagit.txt                          # BagIt-Version: 1.0 / Tag-File-Character-Encoding: UTF-8
├── bag-info.txt                       # Bagging-Date, Source-Organization, Payload-Oxum, OHV-Export-Scope
├── manifest-sha256.txt                # SHA-256 of EVERY file under data/ and ONLY files under data/
├── tagmanifest-sha256.txt             # SHA-256 of bagit.txt, bag-info.txt, manifest-sha256.txt
└── data/                              # BagIt payload root & RO-Crate 1.2 root dataset
    ├── ro-crate-metadata.json         # Valid RO-Crate 1.2 JSON-LD descriptor (pinned spec)
    ├── media/                         # Immutable raw originals, content-addressed by SHA-256
    │   ├── sha256-<hex>.jpg           # Census scans, photos, headstones, letters
    │   ├── sha256-<hex>.pdf           # Scanned books, journals, probate packets
    │   └── sha256-<hex>.m4a           # Oral-history audio, story recordings
    ├── exports/                       # Standalone, strictly valid legacy interchange projections
    │   ├── family-tree-gedcom7.gdz    # Standalone valid GEDCOM 7.0 GEDZip (gedcom.ged + FILE-linked media)
    │   └── family-tree-gedcom551.ged  # Standalone valid GEDCOM 5.5.1 text export (UTF-8)
    └── openheritage/                  # Lossless AI-native OHV-1 vault layers (UTF-8 JSON & JSONL)
        ├── vault.json                 # Schema ("ohv@1"), exportScope, treeId, homePersonId, exportedAt
        ├── people.jsonl               # Canonical persons, alternateNames, spellingVariants, externalIds
        ├── relationships.jsonl        # Direct Person↔Person edges + lineage + disposition + proof
        ├── events.jsonl               # Multi-role dated/approximate/range events
        ├── places.jsonl               # Hierarchical time-scoped places, buildings, churches, ships, cemeteries
        ├── topics.jsonl               # Reusable historical context topics
        ├── sources.jsonl              # Sources, repositories, rightsClass, archival URIs, externalIds
        ├── source-contents.jsonl      # Append-only verbatim indexed fields, transcriptions, translations, AI readings
        ├── personas.jsonl             # Record personas exactly as written before identity resolution
        ├── claims.jsonl               # Generalized claims: proofLevel, disposition, 3-axis evidence, whyLeading, provenance
        ├── anchors.jsonl              # OHV-1 media & normalized-text selectors (with deterministic IIIF 3.0 mapping)
        ├── connections.jsonl          # Typed graph links (depicts, witness, lived_at, contradicts, possibly_same_as)
        ├── notes.jsonl                # Owner-authored Notes (stripped on restricted recipient exports)
        ├── lists.jsonl                # Curated Lists (brick walls, graves to photograph, etc.)
        ├── search-log.jsonl           # Search outcomes (negative evidence vs. not_found / paywalled / unavailable + retryAfter)
        ├── research.jsonl             # Projects, Questions, plans, research findings, written GPS proof arguments
        ├── review-history.jsonl       # Append-only record/claim/identity/rights review decisions
        ├── creations.jsonl            # Stories & multimedia creations + frozen citation manifests
        ├── instructions.json          # Owner preferences, custom AI instructions, active Library skill refs
        └── gap-radars/                # Deterministic <=2,048 UTF-8 byte per-subject AI Gap Radars
            ├── vault-index.json
            └── <personId>.json
```

### Minimal Valid RO-Crate 1.2 Descriptor (`data/ro-crate-metadata.json`)

```json
{
  "@context": "https://w3id.org/ro/crate/1.2/context",
  "@graph": [
    {
      "@id": "ro-crate-metadata.json",
      "@type": "CreativeWork",
      "conformsTo": { "@id": "https://w3id.org/ro/crate/1.2" },
      "about": { "@id": "./" }
    },
    {
      "@id": "./",
      "@type": "Dataset",
      "name": "Example Family Heritage Vault",
      "datePublished": "2026-12-08T00:00:00Z",
      "license": "https://creativecommons.org/licenses/by-nc/4.0/",
      "hasPart": [
        { "@id": "openheritage/vault.json" },
        { "@id": "exports/family-tree-gedcom7.gdz" }
      ]
    },
    {
      "@id": "openheritage/vault.json",
      "@type": "File",
      "encodingFormat": "application/json",
      "conformsTo": { "@id": "https://assistwithfamilyhistory.com/specs/ohv-1" }
    }
  ]
}
```

---

## 3. Core AI-Era Data Contracts

### 3.1 Separate Proof Level, Disposition, 3-Axis Evidence Analysis & Provenance

`OHV-1` keeps four orthogonal dimensions cleanly separated on every claim in `claims.jsonl`:

1. **`proofLevel`:** `"harvested" | "audited" | "accepted" | "proof_ready"`
   - Promotion to `"accepted"` or `"proof_ready"` requires explicit vault-owner confirmation (`actorKind: "human"`).
   - `"proof_ready"` requires a linked written proof argument (`proofArgumentId`) addressing all five BCG GPS elements (reasonably exhaustive research, complete citations, analysis & correlation, conflict resolution, reasoned written conclusion).
2. **`disposition`:** `"proposed" | "accepted" | "disputed" | "rejected" | "superseded"`
   - Allows an audited claim to be explicitly `"disputed"` or `"rejected"`, and an older accepted claim to be `"superseded"` without erasing history (`supersededByClaimId`).
3. **Three-Axis Evidence Analysis *(Evidence Explained / BCG)*:**
   - `sourceType`: `"original" | "derivative" | "authored" | "unknown"`
   - `informationQuality`: `"primary" | "secondary" | "undetermined" | "family_lore"`
   - `evidenceRole`: `"direct" | "indirect" | "negative"`
4. **`provenance[]` *(Append-only transition log)*:**
   - `{ rung, disposition, actorKind: "human" | "ai" | "system", actorId, model?: string, method, recordedAt, note? }`
   - `model` is explicitly an unverified client display hint alongside verified `actorId`.

```json
{
  "schema": "ohv-claim@1",
  "id": "clm_01J9X...",
  "subject": { "kind": "person", "id": "per_KWCJ-RN4" },
  "predicate": "birth.date",
  "value": { "original": "14 Mar 1842", "formal": "+1842-03-14", "approximate": false },
  "originalText": "March 14, 1842 — baptized March 19, John son of Thomas & Agnes Jarvie",
  "sourceId": "src_01J9W...",
  "anchorIds": ["anc_01J9W_line14"],
  "proofLevel": "audited",
  "disposition": "proposed",
  "evidenceAnalysis": {
    "sourceType": "original",
    "informationQuality": "primary",
    "evidenceRole": "direct"
  },
  "whyLeading": "Parish baptism was recorded within five days of birth by the officiating minister, outranking the 1840 headstone carved 61 years later.",
  "conflictsWith": ["clm_01H_headstone_1840"],
  "provenance": [
    {
      "rung": "harvested",
      "disposition": "proposed",
      "actorKind": "ai",
      "actorId": "grant_codex_01",
      "model": "gpt-6.2-sol",
      "method": "mcp_harvest",
      "recordedAt": "2026-12-08T18:10:00Z"
    },
    {
      "rung": "audited",
      "disposition": "proposed",
      "actorKind": "ai",
      "actorId": "grant_claude_02",
      "model": "claude-opus-5-5",
      "method": "cross_model_image_audit",
      "recordedAt": "2026-12-08T19:04:00Z",
      "note": "Verified handwritten entry on parish folio 42 image against transcription."
    }
  ]
}
```

### 3.2 OHV-1 Media & Normalized-Text Selectors (`anchors.jsonl`)

Instead of relying on unstable PDF byte offsets or vague page citations, `OHV-1` defines two deterministic offline selectors plus a deterministic mapping to IIIF Presentation API 3.0 when served over HTTP:

- **Image Region Selector (`image_region@1`):** Binds to an immutable image file by `mediaSha256`, declares full pixel dimensions (`canvasWidth`, `canvasHeight`), optional `pageIndex` (for multi-page TIFFs/rasterized PDFs), and pixel bounding box `xywh: [x, y, w, h]` in top-left pixel coordinates. Maps 1:1 to an IIIF 3.0 `Canvas` (`width`/`height`) and `#xywh=x,y,w,h` spatial fragment.
- **Normalized Text Passage Selector (`text_passage@1`):** Binds strictly to a stored, hashed, NFKC-normalized UTF-8 transcription or extract (`sourceContentId`, `normalizedTextSha256`, `byteStart`, `byteEnd`, `quoteSha256`, optional `pageLabel`)—never to raw binary PDF byte offsets!

### 3.3 Search Outcomes vs. Negative Evidence (`search-log.jsonl`)

`OHV-1` never confuses a paywall or missing collection with negative genealogical evidence:
- **`outcomeKind`:** `"found" | "not_found" | "paywalled" | "unavailable" | "partial"`
- **`negativeEvidenceEligible` (boolean):** `true` *only* when a complete, expected record set was thoroughly searched under documented spelling variants and the person was absent where they should have appeared.
- **`retryAfter` (ISO date):** Required on `"not_found"`, `"paywalled"`, and `"unavailable"` entries so agents skip redundant searches today and automatically revisit when new indexes or digitization land.

### 3.4 Guaranteed `<= 2,048` UTF-8 Byte AI Gap Radars (`gap-radars/*.json`)

Every Gap Radar (`family-history-gap-radar@1`) enforces a hard `2,048`-byte ceiling measured via UTF-8 byte length (`TextEncoder`):
1. **Priority order kept first:** `schema`, `subject`, `proofLevel`, `facets`, `gaps[]`, `conflicts[]`, `spellingVariants[]`, `activeDeadEnds[]`.
2. **Deterministic shedding:** If serialized UTF-8 bytes exceed `2,048`, optional arrays trim from lowest priority upward (`activeDeadEnds` → `spellingVariants` → `conflicts` → facet notes).
3. **Explicit overflow contract:** Whenever any item is shed, the payload MUST set `overflow: { truncated: true, omitted: { ...counts }, hydrateHint: "Call family_history_get_context for full sections." }` so no AI mistakes a trimmed radar for an empty list.

### 3.5 Privacy, Mixed-Record Redaction & Recipient-Scoped Exports

Privacy enforcement is mandatory across **every** layer of an export—never only the JSONL layer:
- **Owner Archive (`exportScope: "owner_full"`):** Strictly owner-initiated, never grantable to an AI; contains the complete vault, notes, living people, and raw media.
- **Recipient-Scoped Share/Export (`exportScope: "shared_lens"` — Target Phase 2):**
  1. Recipient-specific authorization, review, and rights checks MUST execute **before** generating `gedcom7.gdz`, `gedcom551.ged`, `ro-crate-metadata.json`, `openheritage/*.jsonl`, `gap-radars/`, or copying any byte into `data/media/`.
  2. **Mixed-record rule:** If a deceased ancestor's census scan, transcript, citation, relationship edge, or Gap Radar also identifies a hidden living person or an `"owner_only"` record, that artifact MUST be omitted or explicitly redacted—never leaked through an indirect link.
  3. Recipient downloads require explicit owner preview and confirmation, with clear notice that delivered copies persist on the recipient's device after access is revoked. Full raw archival downloads remain owner-only by default.

---

## 4. Conformance, Round-Trip Verification & Importer Compatibility Matrix

Before `OHV-1` claims lossless round-trip or third-party importer support, each target MUST pass a checked-in synthetic conformance fixture (proving byte-identical BagIt fixity, JSONL schema validation, zero dropped records across `people`, `relationships`, `events`, `places`, `topics`, `sources`, `source-contents`, `personas`, `claims`, `anchors`, `connections`, `notes`, `lists`, `search-log`, `research`, `review-history`, `creations`, and `instructions`):

| Destination / Tool | Target Projection | Supported Spec Version | Verification Status |
| --- | --- | --- | --- |
| **Assist With Family History** | Full `OHV-1` BagIt + RO-Crate 1.2 | `ohv@1` | Draft spec (Phase 2 exporter planned) |
| **FamilySearch Genealogies** | `exports/family-tree-gedcom551.ged` | GEDCOM 5.5.1 *(FamilySearch documents support through 5.5.1)* | Planned — untested |
| **Gramps / RootsMagic / GEDCOM 7 Tools** | `exports/family-tree-gedcom7.gdz` | GEDCOM 7.0 GEDZip | Planned — untested |
| **RO-Crate / BagIt Validators** | Bag root + `data/ro-crate-metadata.json` | RFC 8493 + RO-Crate 1.2 | Planned — untested |

---

## 5. Rollout Sequence

1. **Phase 1 *(Active Build)*:** Native Proof Ladder (`harvested | audited | accepted | proof_ready`), orthogonal Disposition & Provenance, 3-axis evidence analysis, spelling variants, `"whyLeading"`, expiring search-outcome logs, bounded `<= 2,048`-byte Gap Radar MCP tool, and rich resumable intake.
2. **Phase 2:** 1-click owner `OHV-1` BagIt + RO-Crate 1.2 exporter generating standalone valid `gedcom7.gdz` and `gedcom551.ged` projections, backed by automated round-trip conformance tests and recipient-scoped redaction tests.
3. **Phase 3:** Open-source TypeScript + Python `ohv-1` CLI validator and converter (`GEDCOM 5.5.1 / 7 ↔ GEDCOM X ↔ Gramps ↔ OHV-1`) + community RFC with certified genealogists and digital archivists.
