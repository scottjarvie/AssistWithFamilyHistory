# Family History MCP schema payload audit

The Dec 1 production audit recorded 115,765 bytes for 23 tools. The matching
local fixture measured 115,902 bytes for the modern JSON-RPC response, including
its envelope. Its input schemas occupied 100,537 bytes and it registered no
output schemas.

| Rank | Tool (family_history_ prefix) | Tool bytes | Largest top-level input field (bytes) |
| ---: | --- | ---: | --- |
| 1 | save_records | 36,037 | evidence (9,708) |
| 2 | save_complete_result | 31,551 | evidence (9,532) |
| 3 | save_source_evidence | 10,027 | source (4,375) |
| 4 | begin_evidence_upload | 4,672 | fileModifiedTime, scanTime and inferredHistoricalEventDate (322 each) |
| 5 | save_research_work | 4,629 | finding (2,164) |
| 6 | update_queue | 3,922 | top-level oneOf (3,094) |
| 7 | save_person | 3,612 | birth and death (774 each) |
| 8 | save_story_work | 2,643 | acknowledgeContactDetails (308) |
| 9 | save_event | 2,632 | date (407) |
| 10 | save_relationship | 2,039 | facts (888) |

The two batch schemas repeat evidence, people, events and relationships. Their
largest fields after evidence are save_records.people (5,886 bytes),
save_complete_result.person (5,847), save_records.events (4,443),
save_complete_result.events (4,333), save_complete_result.research (3,992),
save_records.places (3,740), and save_records.stories (3,405).

| Local modern wire measurement | Before | After |
| --- | ---: | ---: |
| JSON-RPC response bytes | 115,902 | 82,212 |
| Tools | 23 | 23 |
| Description characters total | 10,763 | 8,744 |
| Longest description | 2,461 | 1,017 |
| Descriptions over 1,024 characters | 2 | 0 |

Identical schema fragments share local JSON Schema references when they save
space. Each tool schema is a standalone document, so reuse across tools would
require a new reference-resolution contract for clients. The remaining payload
exceeds the 60 KB target with standalone schemas and all published validation
constraints retained. The transport test checks an 83,000-byte ceiling,
annotations and names, and a fingerprint of every original input schema after
expanding references and excluding prose. Calls retain the same Zod validators,
handlers, grant filtering and results.

Legacy discovery returns HTTP 200 with JSON-RPC -32601 for server/discover.
The modern revision uses server/discover for capability negotiation and requires
resultType, ttlMs and cacheScope for tools/list. The transport test pins both
versions. See the [2025-11-25 tools spec](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
and the [2026-07-28 tools spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).
