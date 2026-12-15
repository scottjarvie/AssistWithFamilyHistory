import { b2ObjectValidator } from "./lib/storageManagement";
import { blobStorageFields, personStorageFields } from "./lib/personStorageFields";
import { evidenceStorageInput, externalOriginalValidator } from "./lib/evidenceStorageFields";
import {
  evidenceValuationValidator, negativeSearchValidator, proofAuditEntryValidator, proofFields,
  spellingVariantValidator,
} from "../lib/vault/proofLadder";
import { placeReferenceData } from "./lib/placeReferenceUpstreams";
import { personHistoryFields } from "../lib/vault/personHistory";
import { scoreRowFields } from "./personScoreModel";
import { peopleExplorerPayload, storyListFacts } from "../lib/vault/peopleExplorerValidator";
import { defineSchema, defineTable } from "convex/server";
import { usageLimitTables } from "./usageLimitsSchema";
import { proPassFields, proPassReceiptsTable } from "./lib/usageLimits/proPassConvex";
import { v } from "convex/values";
import {
  captureCoverageValidator,
  eventDateValidator,
  eventEndDateValidator,
  factValidator,
  placeRefValidator,
  relationshipFactValidator,
  sourceFactFields,
  sourceOriginalAvailabilityValidator,
  confidenceFields,
  acceptanceTarget,
  sourceTypeValidator, personNameFields, alternatePersonNameValidator, duplicateCandidatePidsValidator,
} from "./lib/validators";

/**
 * Assist With Family History - Convex Schema
 * 
 * This schema follows the GEDCOM X data model adapted for Convex's document-oriented storage.
 * 
 * Key Design Decisions:
 * - Uses GEDCOM X's relationship model (Person↔Person) instead of Gramps' Family entity
 * - Embeds common facts (birth, death) on Person for fast reads
 * - Maintains Source/Citation separation for genealogical rigor
 * - Tracks FamilySearch sync state per person
 * - Distinguishes evidence (raw from records) from conclusions (researcher's interpretation)
 * - Hierarchical places with temporal support
 * - AI-first extensions for storytelling and research
 */

/**
 * Server-derived "who first put this here". Same shape as the inline copies on
 * persons, relationships and researchLog; the newer original-record tables use
 * this shared constant.
 */
const creationProvenanceValidator = v.object({
  actorKind: v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai"), v.literal("system")),
  actorId: v.string(),
  method: v.union(v.literal("manual_first_start"), v.literal("import"), v.literal("mcp"), v.literal("legacy")),
  evidenceStatus: v.union(v.literal("unsourced"), v.literal("source_linked")),
  operationId: v.string(),
  recordedAt: v.number(),
});

/** A reference to any record in the vault, used by Connections. */
const recordRefValidator = v.object({
  kind: v.union(
    v.literal("person"),
    v.literal("relationship"),
    v.literal("event"),
    v.literal("place"),
    v.literal("source"),
    v.literal("source_content"),
    v.literal("persona"),
    v.literal("citation"),
    v.literal("claim"),
    v.literal("media"),
    v.literal("topic"),
    v.literal("story"),
    v.literal("research_finding"),
  ),
  id: v.string(),
});

/** Camera/GPS proposal and the person's decision for one exact original. */
const mediaMetadataProposalValidator = v.object({
  temporal: v.object({
    cameraCaptureTime: v.optional(v.string()),
    scanTime: v.optional(v.string()),
    fileModifiedTime: v.optional(v.string()),
    uploadTime: v.string(),
    inferredHistoricalEventDate: v.optional(v.string()),
  }),
  location: v.optional(v.object({
    latitude: v.number(),
    longitude: v.number(),
    source: v.literal("embedded_gps"),
    status: v.literal("proposed"),
    association: v.union(v.literal("person_media"), v.literal("event"), v.literal("place")),
    precision: v.literal("exact_private"),
    disclosurePrecision: v.union(v.literal("withheld"), v.literal("locality"), v.literal("region")),
  })),
  extractedFromOriginalSha256: v.string(),
  extractedAt: v.string(),
  reversible: v.literal(true),
  decision: v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined")),
  acceptedAt: v.optional(v.string()),
  declinedAt: v.optional(v.string()),
});

export default defineSchema({
  ...usageLimitTables,
  // Complimentary friend and tester Pro passes (no billing). Additive table from
  // the shared kit; see convex/proPasses.ts. The two site indexes read only
  // live (unrevoked, not yet ended) passes for an account or unbound email.
  proPasses: defineTable(proPassFields)
    .index("by_email", ["email"])
    .index("by_userId", ["userId"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_grantedAt", ["grantedAt"])
    .index("by_email_open", ["email", "revokedAt", "expiresAt"])
    .index("by_userId_revokedAt_expiresAt", ["userId", "revokedAt", "expiresAt"])
    .index("by_email_userId_revokedAt_expiresAt", ["email", "userId", "revokedAt", "expiresAt"])
    // Account deletion scrubs a deleted admin's id from the passes they gave.
    .index("by_grantedBy", ["grantedBy"])
    // While a revoke cut-off is active: only passes given or renewed after it count.
    .index("by_userId_revokedAt_grantedAt", ["userId", "revokedAt", "grantedAt"])
    .index("by_userId_revokedAt_lastExtendedAt", ["userId", "revokedAt", "lastExtendedAt"]),
  proPassReceipts: proPassReceiptsTable.index("by_passId", ["passId"]),
  // Each email-only pass bound to an account because Clerk showed that account
  // held its address (never an admin's explicit account id): which account,
  // which address (hash), when, and which of the account's passes the binding
  // replaced. A later signed Clerk event showing the account had already given
  // the address up, or that another account held it, undoes the binding.
  // A "renew" record is an email-only grant that added time to a pass the
  // account already had: undoing it takes that time back and gives it to the
  // address's real owner as an invitation. After the account is deleted a
  // record of a live pass names "deleted-account", keeps no email, and keeps
  // when that account proved the address, so a late event can still move the
  // pass to the real owner.
  proPassEmailBindings: defineTable({
    passId: v.string(),
    userId: v.string(),
    emailHash: v.string(),
    boundAt: v.number(),
    replaced: v.array(v.string()),
    kind: v.optional(v.union(v.literal("bind"), v.literal("renew"))),
    email: v.optional(v.string()),
    durationDays: v.optional(v.number()),
    beforeExpiresAt: v.optional(v.number()),
    beforeRevokedAt: v.optional(v.union(v.number(), v.null())),
    beforeRevokedReason: v.optional(v.union(v.string(), v.null())),
    afterExpiresAt: v.optional(v.number()),
    // A renewal also keeps the pass's note and length before it and the note the
    // email grant set (omitted: it kept the note), so undoing it restores the
    // account's own note and gives the grant's note to the real owner.
    beforeNote: v.optional(v.union(v.string(), v.null())),
    beforeDurationDays: v.optional(v.number()),
    note: v.optional(v.union(v.string(), v.null())),
    operationHash: v.optional(v.string()),
    proofVerifiedAt: v.optional(v.number()),
  })
    .index("by_passId", ["passId"])
    .index("by_userId", ["userId"])
    .index("by_userId_emailHash", ["userId", "emailHash"])
    .index("by_emailHash_boundAt", ["emailHash", "boundAt"]),
  // Which account holds a verified email, from signed Clerk account events: a
  // SHA-256 hash of the normalized email, never the email. An email-only pass
  // is bound only to the account that holds its address now. On deletion the
  // account id becomes "deleted-account" and the proof is marked given up.
  proPassEmailOwners: defineTable({
    emailHash: v.string(),
    userId: v.string(),
    // Clerk's time for the newest snapshot that listed the address.
    verifiedAt: v.number(),
    // Clerk's time for the first later snapshot that no longer listed it.
    removedAt: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_removedAt", ["userId", "removedAt"])
    .index("by_emailHash_userId", ["emailHash", "userId"])
    .index("by_emailHash_verifiedAt", ["emailHash", "verifiedAt"]),
  // Clerk's time for the newest signed snapshot applied per account (a hash of
  // the account id), so an older snapshot delivered later is never applied.
  proPassClerkSnapshots: defineTable({
    userIdHash: v.string(),
    at: v.number(),
  }).index("by_userIdHash", ["userIdHash"]),
  // While a revoke is still ending an account's other live passes in batches:
  // no pass that started at or before `revokedThrough` counts for that account.
  proPassRevokeCutoffs: defineTable({
    userIdHash: v.string(),
    revokedThrough: v.number(),
  }).index("by_userIdHash", ["userIdHash"]),
  // Clerk accounts that were deleted, as a SHA-256 hash of the account id (never
  // the id), so no pass is given again to, re-activated for, or claimed by an
  // account that no longer exists, even on a still-valid sign-in token.
  proPassDeletedAccounts: defineTable({
    userIdHash: v.string(),
    deletedAt: v.number(),
  }).index("by_userIdHash", ["userIdHash"]),
  // Admin operation ids from erased passes, as SHA-256 hashes, so replaying an
  // erased grant can never recreate its email and note.
  proPassRetiredOperations: defineTable({
    operationHash: v.string(),
    retiredAt: v.number(),
  }).index("by_operationHash", ["operationHash"]),
  // Every grant's operation id (as a SHA-256 hash) and the pass it made, so a
  // replay is recognised however old it is, and is retired when the pass is erased.
  proPassGrantOperations: defineTable({
    operationHash: v.string(),
    passId: v.string(),
    at: v.number(),
    // SHA-256 of the request (a grant's recipient, length and note, or a row
    // action and its arguments), so a reused operation id with a different
    // request is refused instead of reported as done.
    requestHash: v.optional(v.string()),
    // What the operation did (create, extend, regrant or revoke), returned on a retry.
    action: v.optional(v.string()),
  })
    .index("by_operationHash", ["operationHash"])
    .index("by_passId", ["passId"]),
  // Short-lived bearer capabilities for exact originals. Authority is read
  // again from the grant and media rows whenever the link is used.
  mcpEvidenceOriginalLinks: defineTable({
    tokenHash: v.string(),
    grantId: v.id("mcpGrants"),
    owner: v.string(),
    issuer: v.string(),
    clientId: v.string(),
    mediaId: v.id("media"),
    fileVersion: v.string(),
    expiresAt: v.number(),
  }).index("by_hash", ["tokenHash"]).index("by_expiry", ["expiresAt"]),
  // Deployment-only HMAC key for scoped evidence continuations.
  mcpEvidenceCursorKeys: defineTable({ key: v.bytes() }),
  /**
   * PERSONS
   * Core entity representing an individual (alive or deceased)
   * GEDCOM X: Person extends Subject extends Conclusion
   */
  /** The order of a list somebody is paging through. Ids and counts only; deletes itself (`listOrders.ts`). */
  listOrders: defineTable({ vaultOwnerId: v.string(), key: v.string(), at: v.number(), rows: v.string() }).index("by_key", ["key", "at"]),
  searchBuildState: defineTable({ table: v.string(), cursor: v.union(v.string(), v.null()), complete: v.boolean() }).index("by_table", ["table"]),

  vaultCounts: defineTable({vaultOwnerId: v.string(), table: v.string(), counts: v.record(v.string(), v.number()), revision: v.optional(v.number())})
    .index("by_owner_table", ["vaultOwnerId", "table"]),
  vaultCounterShards: defineTable({vaultOwnerId: v.string(), table: v.string(), shard: v.number(), counts: v.record(v.string(), v.number()), revision: v.number()})
    .index("by_owner_table_shard", ["vaultOwnerId", "table", "shard"]),
  placeCounterShards: defineTable({vaultOwnerId:v.string(),placeId:v.id("places"),shard:v.number(),counts:v.record(v.string(),v.number())}).index("by_place_shard",["vaultOwnerId","placeId","shard"]),
  placeMediaMembers: defineTable({vaultOwnerId:v.string(),placeId:v.id("places"),mediaId:v.id("media"),refs:v.number(),active:v.boolean(),orderKey:v.string()}).index("by_place_media",["vaultOwnerId","placeId","mediaId"]).index("by_place_active",["vaultOwnerId","placeId","active"]).index("by_place_order",["vaultOwnerId","placeId","active","orderKey"]).index("by_media",["mediaId"]),
  placeMediaConnectionEdges: defineTable({connectionId:v.string(),vaultOwnerId:v.string(),placeId:v.id("places"),mediaId:v.id("media")}).index("by_connection",["connectionId"]).index("by_pair",["vaultOwnerId","placeId","mediaId"]),
  vaultCountMembers: defineTable({recordId: v.string(), table: v.string(), owner: v.string(), keys: v.array(v.string()), shard: v.optional(v.number()), places:v.optional(v.array(v.object({owner:v.string(),placeId:v.id("places"),kind:v.union(v.literal("events"),v.literal("citations"),v.literal("context"),v.literal("research")),year:v.optional(v.number())})))})
    .index("by_record", ["recordId"]),

  personScoreRows: defineTable(scoreRowFields)
    .index("by_audit_sources", ["vaultOwnerId", "rowType", "auditWithoutSources"])
    .index("by_audit_context", ["vaultOwnerId", "rowType", "auditWithoutContext"])
    .index("by_audit_stories", ["vaultOwnerId", "rowType", "auditWithoutStories"])
    .index("by_record", ["recordId"])
    .index("by_readiness", ["vaultOwnerId", "rowType", "readinessOrder"])
    .index("by_workflow_readiness", ["vaultOwnerId", "rowType", "storyWorkflow", "readinessOrder"])
    .index("by_stale", ["vaultOwnerId", "oldestReview"])
    .index("by_missing_identity_review", ["vaultOwnerId", "missing.identity_review", "missingCriticalOrder"])
    .index("by_missing_biography", ["vaultOwnerId", "missing.biography", "missingCriticalOrder"])
    .index("by_missing_timeline", ["vaultOwnerId", "missing.timeline", "missingCriticalOrder"])
    .index("by_missing_relationships", ["vaultOwnerId", "missing.relationships", "missingCriticalOrder"])
    .index("by_missing_birth_record", ["vaultOwnerId", "missing.birth_record", "missingCriticalOrder"])
    .index("by_missing_marriage_record", ["vaultOwnerId", "missing.marriage_record", "missingCriticalOrder"])
    .index("by_missing_death_record", ["vaultOwnerId", "missing.death_record", "missingCriticalOrder"])
    .index("by_missing_census", ["vaultOwnerId", "missing.census", "missingCriticalOrder"])
    .index("by_missing_immigration", ["vaultOwnerId", "missing.immigration", "missingCriticalOrder"])
    .index("by_missing_military", ["vaultOwnerId", "missing.military", "missingCriticalOrder"])
    .index("by_missing_probate_land_newspaper", ["vaultOwnerId", "missing.probate_land_newspaper", "missingCriticalOrder"])
    .index("by_missing_church_records", ["vaultOwnerId", "missing.church_records", "missingCriticalOrder"])
    .index("by_missing_memories", ["vaultOwnerId", "missing.memories", "missingCriticalOrder"])
    .index("by_missing_place_context", ["vaultOwnerId", "missing.place_context", "missingCriticalOrder"])
    .index("by_type_priority",["vaultOwnerId","rowType","missingCriticalOrder"])
    .index("by_workflow_priority",["vaultOwnerId","storyWorkflow","missingCriticalOrder"])
    .index("by_story_priority",["vaultOwnerId","hasStory","missingCriticalOrder"])

    .index("by_missingCritical", ["vaultOwnerId", "missingCriticalOrder"])
    .index("by_completion", ["vaultOwnerId", "completionOrder"])
    .index("by_lastTouched", ["vaultOwnerId", "lastTouchedOrder"])
    .index("by_sourceCount", ["vaultOwnerId", "sourceCountOrder"])
    .index("by_storyReadiness", ["vaultOwnerId", "storyReadinessOrder"])
    .index("by_newestImport", ["vaultOwnerId", "newestImportOrder"])
    ,
  personScoreReviews: defineTable({recordId:v.string(),vaultOwnerId:v.string(),reviewedAt:v.number()})
    .index("by_record",["recordId"]).index("by_owner_review",["vaultOwnerId","reviewedAt"]),

  peopleExplorerRows: defineTable({personId: v.id("persons"), vaultOwnerId: v.string(), researchStatus: v.string(), orderKey: v.string(), text: v.string(), payload: peopleExplorerPayload,
    // The list counter bucket this row is counted under; absent until it is counted.
    listBucket: v.optional(v.string())})
    .index("by_person", ["personId"]).index("by_owner_order", ["vaultOwnerId", "orderKey"]).index("by_owner_status_order", ["vaultOwnerId", "researchStatus", "orderKey"]),

  /** Exact per-owner list totals by filter value. Machinery, not records: never exported. */
  listCounterShards: defineTable({vaultOwnerId: v.string(), list: v.literal("people"), shard: v.number(), counts: v.record(v.string(), v.number())})
    .index("by_owner_list_shard", ["vaultOwnerId", "list", "shard"]),
  /** Small sortable and filterable facts for each active story, without its text.
   * `facts` is absent while the person's scores are being recalculated. */
  storyListRows: defineTable({
    storyId: v.id("stories"), vaultOwnerId: v.string(), personId: v.optional(v.id("persons")),
    title: v.string(), kind: v.string(), status: v.union(v.literal("draft"), v.literal("review"), v.literal("published")),
    updatedAt: v.number(), storyCreated: v.number(), facts: v.optional(storyListFacts),
  }).index("by_story", ["storyId"]).index("by_person", ["personId"]).index("by_owner_updated", ["vaultOwnerId", "updatedAt", "storyCreated"]),

  /** People whose projection refresh is scheduled, running or failed. Their list rows may be missing or old. */
  peopleExplorerPending: defineTable({personId: v.id("persons"), vaultOwnerId: v.string()})
    .index("by_person", ["personId"]).index("by_owner", ["vaultOwnerId"]),
  peopleExplorerFailures: defineTable({personId: v.id("persons"), reason: v.string(), failedAt: v.number(), retryAttempt: v.optional(v.number()), retryPending: v.optional(v.boolean())}).index("by_person", ["personId"]),

  peopleExplorerDependencyFailures: defineTable({
    key: v.string(),
    job: v.object({kind: v.union(v.literal("owner"), v.literal("personKey"), v.literal("event"), v.literal("citation"), v.literal("source"), v.literal("place"),v.literal("provisional"),v.literal("provisionalRow"),v.literal("batch")), provisionals:v.optional(v.boolean()), id: v.string(), owner: v.optional(v.string()), stage: v.optional(v.number()), cursor: v.optional(v.union(v.string(), v.null()))}),
    state: v.union(v.literal("pending"), v.literal("failed")), reason: v.string(), recordedAt: v.number(),
  }).index("by_key", ["key"]).index("by_job_owner", ["job.owner"]),

  contextItemPeople: defineTable({personId: v.id("persons"), contextItemId: v.id("contextItems")}).index("by_person", ["personId"]).index("by_item", ["contextItemId"]),
  personStorageRows: defineTable({
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    ...personStorageFields,
    updatedAt: v.number(),
  })
    .index("by_person", ["personId"])
    .index("by_owner_allocated", ["vaultOwnerId", "allocatedBytes"])
    .index("by_owner_files", ["vaultOwnerId", "fileCount"])
    .index("by_allocated", ["allocatedBytes"]),
  personStorageTotals: defineTable({
    vaultOwnerId: v.string(),
    peopleWithMedia: v.number(),
    physical: v.object(blobStorageFields),
    ...personStorageFields,
  }).index("by_owner_id", ["vaultOwnerId"]),
  personStorageBlobs: defineTable({
    vaultOwnerId: v.string(),
    identity: v.string(),
    ...blobStorageFields,
    objectPart: v.optional(v.literal(true)),
    people: v.number(),
    media: v.number(),
  }).index("by_owner_identity", ["vaultOwnerId", "identity"]),
  personStorageMedia: defineTable({
    mediaId: v.id("media"),
    blobId: v.id("personStorageBlobs"),
    part: v.optional(v.string()),
    shared: v.boolean(),
    personIds: v.array(v.id("persons")),
  }).index("by_media", ["mediaId"]),
  personStorageLinks: defineTable({
    blobId: v.id("personStorageBlobs"),
    personId: v.id("persons"),
    files: v.number(),
    sharedFiles: v.number(),
    applied: v.optional(v.object(personStorageFields)),
  }).index("by_blob_person", ["blobId", "personId"]),
  mediaPeople: defineTable({personId: v.id("persons"), mediaId: v.id("media")}).index("by_person", ["personId"]).index("by_media", ["mediaId"]),

  personHistory: defineTable({
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    sequence: v.number(),
    at: v.number(),
    operation: v.union(v.literal("create"), v.literal("edit")),
    source: v.union(v.literal("website"), v.literal("mcp")),
    grantId: v.optional(v.id("mcpGrants")),
    fields: v.array(v.union(...(Object.keys(personHistoryFields) as (keyof typeof personHistoryFields)[]).map(key => v.literal(key)))),
  })
    .index("by_owner", ["vaultOwnerId", "personId", "sequence"])
    .index("by_person_sequence", ["personId", "sequence"]),

  persons: defineTable({
    ...proofFields,
    nameGivenKey: v.optional(v.string()),
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    browseOrderTime: v.optional(v.number()),
    vaultOwnerId: v.optional(v.string()),
    // FamilySearch Integration
    fsId: v.optional(v.string()),              // FamilySearch Person ID (e.g., "KWCJ-RN4")
    qualityScore: v.optional(v.string()),      // FamilySearch quality score
    
    // Name structure (primary name)
    name: v.object({
      ...personNameFields,
      suffix: v.optional(v.string()),
      prefix: v.optional(v.string()),
      nickname: v.optional(v.string()),
    }),
    
    // Alternate names (married names, nicknames, spelling variations)
    alternateNames: v.optional(v.array(alternatePersonNameValidator)),

    // Basic attributes
    sex: v.union(v.literal("male"), v.literal("female"), v.literal("unknown")),
    living: v.boolean(),
    // Keep unknown people behind the existing living-person privacy gates.
    livingStatusUnknown: v.optional(v.literal(true)),
    treeImportNameHash: v.optional(v.string()),
    gedcomImportKey: v.optional(v.string()),
    deceasedEvidenceNote: v.optional(v.string()),
    spellingVariants: v.optional(v.array(spellingVariantValidator)),
    duplicateCandidatePids: v.optional(duplicateCandidatePidsValidator),
    
    // Embedded common facts for fast reads (GEDCOM X: Facts)
    // These are duplicated in the events table for complex queries
    birth: v.optional(factValidator),
    death: v.optional(factValidator),
    
    // Research tracking
    researchStatus: v.union(
      v.literal("not_started"),
      v.literal("basic"),
      v.literal("in_progress"),
      v.literal("thorough"),
      v.literal("complete")
    ),
    researchPriority: v.optional(v.number()),   // 1-10
    captureCoverage: v.optional(captureCoverageValidator),
    
    // Notes and tags
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),

    // How this record first entered the private workspace. Older records do
    // not have this field; new manual-start records keep a visible, durable
    // distinction between a person's statement and sourced evidence.
    creationProvenance: v.optional(
      v.object({
        actorKind: v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai"), v.literal("system")),
        actorId: v.string(),
        method: v.union(v.literal("manual_first_start"), v.literal("import"), v.literal("mcp"), v.literal("legacy")),
        evidenceStatus: v.union(v.literal("unsourced"), v.literal("source_linked")),
        operationId: v.string(),
        recordedAt: v.number(),
        websiteActorVerified: v.optional(v.boolean()),
      })
    ),
    creationRole: v.optional(v.union(v.literal("starting_person"), v.literal("related_person"))),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner_birth_place", ["vaultOwnerId", "archivedAt", "birth.place.placeId"])
    .index("by_owner_death_place", ["vaultOwnerId", "archivedAt", "death.place.placeId"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_active_browse", ["vaultOwnerId", "archivedAt", "browseOrderTime"])
    .index("by_owner_active_priority", ["vaultOwnerId", "archivedAt", "researchPriority"])
    .index("by_owner_living_priority", ["vaultOwnerId", "archivedAt", "living", "researchPriority"])
    .index("by_owner_updated", ["vaultOwnerId", "archivedAt", "updatedAt"])
    .index("by_owner_status_updated", ["vaultOwnerId", "archivedAt", "researchStatus", "updatedAt"])
    .index("by_owner_name", ["vaultOwnerId", "name.surname", "nameGivenKey", "birth.date.year"])
    .index("by_owner_gedcom_key", ["vaultOwnerId", "gedcomImportKey"])
    .index("by_owner_fsId", ["vaultOwnerId", "fsId"])
    .index("by_owner_creation_operation", ["vaultOwnerId", "creationProvenance.operationId"])
    .index("by_fsId", ["fsId"])
    .index("by_surname", ["name.surname"])
    .index("by_research_status", ["researchStatus"])
    .index("by_living", ["living"])
    .index("by_birth_place", ["vaultOwnerId", "birth.place.placeId"])
    .index("by_death_place", ["vaultOwnerId", "death.place.placeId"]),

  /**
   * RELATIONSHIPS
   * Direct Person↔Person relationships (replaces the Family entity)
   * GEDCOM X: Relationship (type: Couple, ParentChild, etc.)
   * 
   * This is cleaner for:
   * - Remarriages (multiple Couple relationships)
   * - Step-families (ParentChild relationships with different types)
   * - Complex family situations (adoptions, guardianships)
   * - Unknown parents (can have one-sided relationships)
   */
  relationships: defineTable({
    ...confidenceFields,
    humanEditedAt: v.optional(v.number()),
    privateEvidenceReview: v.optional(v.literal(true)),
    ...proofFields,
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    type: v.union(
      v.literal("Couple"),                      // Marriage, partnership
      v.literal("ParentChild"),                 // Biological, adopted, step, foster, etc.
      v.literal("Godparent"),
      v.literal("Guardian"),
      v.literal("Other")
    ),
    
    // Relationship type details (for ParentChild)
    childRelationType: v.optional(
      v.union(
        v.literal("Biological"),
        v.literal("Adopted"),
        v.literal("Step"),
        v.literal("Foster"),
        v.literal("Guardianship"),
        v.literal("Unknown")
      )
    ),
    reviewStatus: v.optional(
      v.union(
        v.literal("proposed"),
        v.literal("accepted"),
        v.literal("ai_accepted"),
        v.literal("rejected")
      )
    ),
    
    // Direct person references
    person1: v.id("persons"),                   // Parent or Spouse1
    person2: v.id("persons"),                   // Child or Spouse2
    
    // Relationship facts (e.g., marriage date/place for Couple relationships)
    facts: v.optional(v.array(relationshipFactValidator)),
    
    // FamilySearch integration
    familySearchId: v.optional(v.string()),
    treeImportConflictAlternative: v.optional(v.literal(true)),
    treeImportParentSlot: v.optional(v.union(v.literal("parent1"), v.literal("parent2"))),
    importKey: v.optional(v.string()),

    creationProvenance: v.optional(
      v.object({
        actorKind: v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai"), v.literal("system")),
        actorId: v.string(),
        method: v.union(v.literal("manual_first_start"), v.literal("import"), v.literal("mcp"), v.literal("legacy")),
        evidenceStatus: v.union(v.literal("unsourced"), v.literal("source_linked")),
        operationId: v.string(),
        recordedAt: v.number(),
      })
    ),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_person1", ["person1"])
    .index("by_person2", ["person2"])
    // Bounded relative reads: an exact endpoint pair, and each end by review state.
    .index("by_pair_review", ["person1", "person2", "reviewStatus"])
    .index("by_person1_review", ["person1", "reviewStatus"])
    .index("by_person2_review", ["person2", "reviewStatus"])
    .index("by_type", ["type"])
    .index("by_type_person1", ["type", "person1"])     // Find all relationships of a type for person1
    .index("by_type_person2", ["type", "person2"])    // Find all relationships of a type for person2
    .index("by_owner_import_key", ["vaultOwnerId", "importKey"])
    .index("by_import_key", ["importKey"])
    .index("by_familySearchId", ["familySearchId"])
    .index("by_owner_fs_id", ["vaultOwnerId", "familySearchId"])
    .index("by_owner_type_pair", ["vaultOwnerId", "type", "person1", "person2"]),

  /**
   * EVENTS
   * Standalone events (baptism, burial, census, occupation, etc.)
   * Not embedded on Person for:
   * - Multiple people at same event (witness, officiant)
   * - Complex date ranges
   * - Events that might not have a person yet
   */
  events: defineTable({
    ...proofFields,
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    type: v.union(
      v.literal("birth"),
      v.literal("death"),
      v.literal("burial"),
      v.literal("baptism"),
      v.literal("christening"),
      v.literal("marriage"),
      v.literal("divorce"),
      v.literal("immigration"),
      v.literal("emigration"),
      v.literal("residence"),
      v.literal("occupation"),
      v.literal("military"),
      v.literal("census"),
      v.literal("naturalization"),
      v.literal("probate"),
      v.literal("land_record"),
      v.literal("adoption"),
      v.literal("engagement"),
      v.literal("confirmation"),
      v.literal("ordination"),
      v.literal("religious_ordinance"),
      v.literal("religious_membership"),
      v.literal("education"),
      v.literal("graduation"),
      v.literal("retirement"),
      v.literal("funeral"),
      v.literal("cremation"),
      v.literal("custom")
    ),
    customType: v.optional(v.string()),
    
    // Date information
    date: v.optional(eventDateValidator),
    endDate: v.optional(eventEndDateValidator),
    
    // Location and details
    place: v.optional(placeRefValidator),
    description: v.optional(v.string()),
    notes: v.optional(v.string()),
    importKey: v.optional(v.string()),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner_place", ["vaultOwnerId", "archivedAt", "place.placeId"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_type", ["type"])
    .index("by_place", ["place.placeId"])
    .index("by_owner_import_key", ["vaultOwnerId", "importKey"])
    .index("by_import_key", ["importKey"]),

  /**
   * PERSON EVENTS
   * Links persons to events with roles
   * GEDCOM X: EventRole
   */
  personEvents: defineTable({
    pageOrderKey:v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    personId: v.id("persons"),
    eventId: v.id("events"),
    role: v.union(
      v.literal("primary"),                     // The person this event is about
      v.literal("witness"),                     // Witnessed the event
      v.literal("officiant"),                   // Performed the ceremony
      v.literal("family"),                      // Family member present
      v.literal("other")
    ),
    
    // Metadata
    createdAt: v.number(),
  })
    .index("by_owner_event_person", ["vaultOwnerId", "eventId", "personId"])
    .index("by_owner_event_order",["vaultOwnerId","eventId","pageOrderKey"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_person", ["personId"])
    .index("by_event", ["eventId"])
    .index("by_person_and_event", ["personId", "eventId"]),

  /**
   * PLACES
   * Hierarchical place descriptions
   * GEDCOM X: PlaceDescription with temporal support
   */
  placeReferenceCache: defineTable({
    key: v.string(),
    data: placeReferenceData,
    payloadSha256: v.string(),
    slot: v.number(),
    retrievedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_slot", ["slot"])
    .index("by_key", ["key"])
    .index("by_expiration", ["expiresAt"]),

  places: defineTable({
    auditWithoutContext: v.optional(v.boolean()),
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    name: v.string(),
    fullName: v.string(),                       // Full hierarchical name
    type: v.union(
      v.literal("country"),
      v.literal("state"),
      v.literal("county"),
      v.literal("city"),
      v.literal("town"),
      v.literal("village"),
      v.literal("parish"),
      v.literal("address"),
      v.literal("region"),
      v.literal("province"),
      v.literal("district"),
      v.literal("township"),
      v.literal("neighborhood"),
      v.literal("street"),
      v.literal("building"),
      v.literal("house"),
      v.literal("farm"),
      v.literal("church"),
      v.literal("temple"),
      v.literal("cemetery"),
      v.literal("school"),
      v.literal("hospital"),
      v.literal("workplace"),
      v.literal("ship"),
      v.literal("other")
    ),
    
    // Hierarchical structure
    parentId: v.optional(v.id("places")),       // jurisdiction hierarchy
    
    // Geographic coordinates
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    
    // Temporal description (places change names over time)
    temporalDescription: v.optional(
      v.object({
        startYear: v.optional(v.number()),
        endYear: v.optional(v.number()),
        formerNames: v.optional(v.array(v.string())),
      })
    ),
    
    // Names the place has gone by, each with when and in what language.
    alternateNames: v.optional(v.array(v.object({
      name: v.string(),
      startYear: v.optional(v.number()),
      endYear: v.optional(v.number()),
      language: v.optional(v.string()),
      note: v.optional(v.string()),
    }))),
    description: v.optional(v.string()),
    importKey: v.optional(v.string()),
    creationProvenance: v.optional(creationProvenanceValidator),

    // Additional info
    notes: v.optional(v.string()),
    
    // FamilySearch integration
    familySearchId: v.optional(v.string()),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_audit_context", ["vaultOwnerId", "archivedAt", "auditWithoutContext"])
    .index("by_owner_active", ["vaultOwnerId", "archivedAt"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_name", ["name"])
    .index("by_parent", ["parentId"])
    .index("by_type", ["type"])
    .index("by_fsId", ["familySearchId"]),

  /**
   * SOURCES
   * Top-level source descriptions
   * GEDCOM X: SourceDescription
   * 
   * Follows Gramps' proven pattern: Source is the container (book, census, etc.),
   * Citation is the specific reference (page 42, line 3).
   */
  sources: defineTable({
    ...proofFields,
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    title: v.string(),
    type: sourceTypeValidator,
    
    // Source details
    normalizedUrl: v.optional(v.string()),
    arkKey: v.optional(v.string()),
    repository: v.optional(v.string()),
    url: v.optional(v.string()),
    fsId: v.optional(v.string()),
    importKey: v.optional(v.string()),
    author: v.optional(v.string()),
    publicationDate: v.optional(v.string()),
    
    // Coverage (what time/place does this source cover?)
    coverage: v.optional(
      v.object({
        temporal: v.optional(
          v.object({
            startYear: v.optional(v.number()),
            endYear: v.optional(v.number()),
          })
        ),
        spatial: v.optional(v.id("places")),
      })
    ),
    
    // The original record, as the record itself states it. These are never a
    // summary: the date and place exactly as written, the citation exactly as
    // the repository gives it, and the identifiers that find the same record
    // elsewhere. Text bodies (transcriptions, indexed fields, translations,
    // AI readings) live in sourceContents, each attributed to who made it.
    recordDate: v.optional(v.string()),
    recordPlace: v.optional(placeRefValidator),
    language: v.optional(v.string()),
    citationText: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    originalAvailability: v.optional(sourceOriginalAvailabilityValidator),
    externalIds: v.optional(v.array(v.object({
      system: v.string(),
      id: v.string(),
      url: v.optional(v.string()),
    }))),
    creationProvenance: v.optional(creationProvenanceValidator),

    // Notes
    notes: v.optional(v.string()),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner_normalized_url", ["vaultOwnerId", "normalizedUrl"])
    .index("by_owner_ark", ["vaultOwnerId", "arkKey"])
    .index("by_owner_url_title", ["vaultOwnerId", "url", "title"])
    .index("by_owner_fsId", ["vaultOwnerId", "fsId"])
    .index("by_owner_import_key", ["vaultOwnerId", "importKey"])
    .index("by_audit_active", ["vaultOwnerId", "archivedAt"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_type", ["type"])
    .index("by_fsId", ["fsId"])
    .index("by_repository", ["repository"])
    .index("by_import_key", ["importKey"]),

  /**
   * CITATIONS
   * Specific references within sources
   * Links to persons, relationships, events, places
   * 
   * Evidence vs Conclusion Model:
   * - isEvidence: true = raw data extracted from a source (persona)
   * - isEvidence: false = researcher's conclusion combining multiple sources
   */
  sourceMetadataHistory: defineTable({
    vaultOwnerId: v.string(),
    sourceId: v.id("sources"),
    title: v.string(),
    notes: v.optional(v.string()),
    previousUpdatedAt: v.number(),
    changedAt: v.number(),
    operationId: v.optional(v.string()),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_source", ["vaultOwnerId", "sourceId"]),

  citations: defineTable({
    ...confidenceFields,
    vaultOwnerId: v.optional(v.string()),
    sourceId: v.id("sources"),
    
    // Evidence vs Conclusion (GEDCOM X distinction)
    isEvidence: v.boolean(),                    // true = raw from record, false = researcher's conclusion
    
    // Citation details
    importKey: v.optional(v.string()),
    page: v.optional(v.string()),               // "Page 42, Line 3"
    confidence: v.union(
      v.literal("very_high"),                   // 4 - Direct, original record
      v.literal("high"),                        // 3 - Derivative, solid evidence
      v.literal("medium"),                      // 2 - Circumstantial but reasonable
      v.literal("low"),                         // 1 - Weak or conflicting
      v.literal("very_low")                     // 0 - Highly questionable
    ),
    
    // Text extraction
    extractedText: v.optional(v.string()),      // Verbatim from source
    editedText: v.optional(v.string()),         // Cleaned up or interpreted
    
    // Access info
    url: v.optional(v.string()),
    accessDate: v.optional(v.string()),
    
    // Notes and conflicts
    notes: v.optional(v.string()),
    conflictsWith: v.optional(v.array(v.id("citations"))),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_source", ["sourceId"])
    .index("by_confidence", ["confidence"])
    .index("by_import_key", ["importKey"]),

  /**
   * CITATION LINKS
   * Links citations to the entities they support
   * (persons, relationships, events, places)
   */
  citationLinks: defineTable({
    pageOrderKey:v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    citationId: v.id("citations"),
    targetType: v.union(
      v.literal("person"),
      v.literal("relationship"),
      v.literal("event"),
      v.literal("place")
    ),
    targetId: v.string(),                       // ID of the linked record
    field: v.optional(v.string()),              // What specific field this supports
    
    // Metadata
    createdAt: v.number(),
  })
    .index("by_owner_target", ["vaultOwnerId", "targetType", "targetId"])
    .index("by_owner_target_order",["vaultOwnerId","targetType","targetId","pageOrderKey"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_citation", ["citationId"])
    .index("by_target", ["targetType", "targetId"])
    .index("by_citation_and_target", ["citationId", "targetType", "targetId"]),

  /**
   * SOURCE FACTS
   * Citation-backed facts extracted from indexed source fields.
   *
   * These are candidates for review and traceability. They do not silently
   * overwrite canonical person fields.
   */
  sourceFacts: defineTable({
    ...proofFields,
    humanEditedAt: v.optional(v.number()),
    vaultOwnerId: v.optional(v.string()),
    ...sourceFactFields,
    status: v.union(sourceFactFields.status, v.literal("ai_accepted")),
    evidenceValuation: v.optional(evidenceValuationValidator),
    whyLeading: v.optional(v.string()),
    auditTrail: v.optional(v.array(proofAuditEntryValidator)),
    // Claim detail: the exact words in the source this claim rests on, whether
    // the informant likely had first-hand knowledge, and which person in the
    // record (persona) it was read from.
    originalText: v.optional(v.string()),
    informationKind: v.optional(v.union(
      v.literal("primary"),
      v.literal("secondary"),
      v.literal("family_lore"),
      v.literal("undetermined"),
    )),
    personaId: v.optional(v.id("recordPersonas")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_person", ["vaultOwnerId", "personId"])
    .index("by_owner_person_fact_type", ["vaultOwnerId", "personId", "factType"])
    .index("by_person", ["personId"])
    .index("by_source", ["sourceId"])
    .index("by_citation", ["citationId"])
    .index("by_import_key", ["importKey"])
    .index("by_status", ["status"]),

  /**
   * SOURCE CONTENTS
   * The original data inside a source, kept verbatim and append-only.
   *
   * One source can hold many contents: the indexed fields as the indexer
   * typed them, a full transcription, a translation, OCR text, and any number
   * of AI readings. Each says what kind it is and who made it, so any later AI
   * can go back to the original wording and make its own assessment instead of
   * inheriting someone else's summary. A correction is a new row that points
   * at the one it corrects; the earlier row stays.
   */
  sourceContents: defineTable({
    vaultOwnerId: v.string(),
    sourceId: v.id("sources"),
    kind: v.union(
      v.literal("indexed_fields"),
      v.literal("indexed_text"),
      v.literal("transcription"),
      v.literal("extract"),
      v.literal("full_text"),
      v.literal("translation"),
      v.literal("abstract"),
      v.literal("ai_reading"),
    ),
    title: v.optional(v.string()),
    text: v.optional(v.string()),
    fields: v.optional(v.array(v.object({
      label: v.string(),
      value: v.string(),
      personaKey: v.optional(v.string()),
    }))),
    language: v.optional(v.string()),
    location: v.optional(v.string()),
    madeBy: v.object({
      kind: v.union(
        v.literal("record_creator"),
        v.literal("indexer"),
        v.literal("person"),
        v.literal("chosen_ai"),
        v.literal("other"),
      ),
      name: v.optional(v.string()),
    }),
    method: v.optional(v.string()),
    fromMediaId: v.optional(v.id("media")),
    supersedesId: v.optional(v.id("sourceContents")),
    importKey: v.optional(v.string()),
    creationProvenance: v.optional(creationProvenanceValidator),
    createdAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_source_import_key", ["sourceId", "importKey"])
    .index("by_source", ["sourceId"]),

  /**
   * RECORD PERSONAS
   * A person exactly as one record names them: "Jno. Smyth, Head, 42, b.
   * Ireland". Kept separate from the researched Person so a record is never
   * rewritten to fit a conclusion. The link to a Person is a proposal until the
   * person accepts it.
   */
  recordPersonas: defineTable({
    vaultOwnerId: v.string(),
    sourceId: v.id("sources"),
    personaKey: v.string(),
    nameAsWritten: v.string(),
    role: v.optional(v.string()),
    sexAsWritten: v.optional(v.string()),
    fields: v.array(v.object({ label: v.string(), value: v.string() })),
    personId: v.optional(v.id("persons")),
    linkState: v.optional(v.union(v.literal("proposed"), v.literal("accepted"), v.literal("rejected"))),
    linkReason: v.optional(v.string()),
    importKey: v.optional(v.string()),
    creationProvenance: v.optional(creationProvenanceValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_source", ["sourceId"])
    .index("by_source_key", ["sourceId", "personaKey"])
    .index("by_person", ["personId"]),

  /**
   * TOPICS
   * Subjects that connect many lives: a religion, a ceremony or custom, an
   * occupation, a migration, a war, a community, a ship. Always historical
   * context, never evidence about a particular person; Connections attach
   * people, places and sources to them.
   */
  topics: defineTable({
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.string(),
    name: v.string(),
    kind: v.union(
      v.literal("religion"),
      v.literal("ceremony"),
      v.literal("custom"),
      v.literal("occupation"),
      v.literal("migration"),
      v.literal("war"),
      v.literal("event"),
      v.literal("community"),
      v.literal("institution"),
      v.literal("ship"),
      v.literal("law"),
      v.literal("other"),
    ),
    description: v.optional(v.string()),
    alternateNames: v.optional(v.array(v.string())),
    startYear: v.optional(v.number()),
    endYear: v.optional(v.number()),
    placeIds: v.optional(v.array(v.id("places"))),
    sourceRefs: v.optional(v.array(v.string())),
    importKey: v.optional(v.string()),
    creationProvenance: v.optional(creationProvenanceValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_kind", ["vaultOwnerId", "kind"]),

  /**
   * CONNECTIONS
   * Any typed link between two records that has no home of its own: a photo
   * depicts a person, a building sits in a town, a person practised a
   * religion, a source mentions a place. AI-made connections start proposed.
   */
  connections: defineTable({
    vaultOwnerId: v.string(),
    from: recordRefValidator,
    to: recordRefValidator,
    relation: v.union(
      v.literal("about"),
      v.literal("mentions"),
      v.literal("depicts"),
      v.literal("taken_at"),
      v.literal("located_in"),
      v.literal("member_of"),
      v.literal("practiced"),
      v.literal("participated_in"),
      v.literal("worked_at"),
      v.literal("lived_at"),
      v.literal("buried_at"),
      v.literal("supports"),
      v.literal("contradicts"),
      v.literal("possibly_same_as"),
      v.literal("spelling_variant"),
      v.literal("related"),
    ),
    reason: v.optional(v.string()),
    state: v.union(v.literal("proposed"), v.literal("accepted"), v.literal("rejected")),
    acceptedBy:v.optional(v.string()),
    acceptedAt:v.optional(v.number()),
    rejectedBy:v.optional(v.string()),
    rejectedAt:v.optional(v.number()),
    importKey: v.optional(v.string()),
    creationProvenance: v.optional(creationProvenanceValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_from", ["from.kind", "from.id"])
    .index("by_to", ["to.kind", "to.id"])
    // Grant-scoped reads: one end, then the other end's kind and id.
    .index("by_from_to", ["from.kind", "from.id", "to.kind", "to.id"])
    .index("by_to_from", ["to.kind", "to.id", "from.kind", "from.id"]),

  /**
   * MEDIA
   * Photos, documents, scans, videos, audio
   */
  media: defineTable({
    ...confidenceFields,
    archivedAt:v.optional(v.number()),
    vaultOwnerId: v.optional(v.string()),
    type: v.union(
      v.literal("photo"),
      v.literal("document"),
      v.literal("scan"),
      v.literal("video"),
      v.literal("audio"),
      v.literal("other")
    ),
    
    transcript: v.optional(v.string()),
    // Basic info
    title: v.string(),
    description: v.optional(v.string()),
    
    // File location
    //
    // `storageId` is the only one of these that is actually bytes the vault
    // holds. `filePath` is a legacy local-mirror hint and `url` is a remote
    // reference (usually a FamilySearch memory) that only the person's own
    // signed-in browser can load — no server, and therefore no AI, can read it.
    // Uploaded files land in Convex file storage, which is private: nothing but
    // owner-checked server code can read a stored object, so a protected
    // delivery can hand an AI the actual scan without ever handing out a link.
    storageId: v.optional(v.id("_storage")),
    storageSha256: v.optional(v.string()),
    storageAudioDurationSeconds: v.optional(v.union(v.number(), v.null())),
    trimmedOriginal: v.optional(v.object({
      sha256: v.string(), sizeBytes: v.number(), contentType: v.string(), trimmedAt: v.number(),
    })),
    filePath: v.optional(v.string()),
    url: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
    // New B2 evidence rows pin exact provider versions. `storageId` above is
    // retained only for pre-migration Convex objects; no new B2 path silently
    // falls back to it.
    mediaState: v.optional(v.union(
      v.literal("authorized"),
      v.literal("uploaded"),
      v.literal("ready"),
      v.literal("failed"),
      v.literal("deleting"),
      v.literal("deleted"),
    )),
    renditionState: v.optional(v.union(
      v.literal("pending"),
      v.literal("ready"),
      v.literal("failed"),
    )),
    uploadSessionRef: v.optional(v.string()),
    uploadTransport: v.optional(v.string()),
    uploadClient: v.optional(v.string()),
    sharedBlobOfMediaId: v.optional(v.id("media")),
    externalOriginal: v.optional(externalOriginalValidator),
    sharedPoolBlobId: v.optional(v.id("sharedPoolBlobs")),
    b2Original: v.optional(b2ObjectValidator),
    b2Renditions: v.optional(v.object({
      tiny: b2ObjectValidator, medium: b2ObjectValidator, large: v.optional(b2ObjectValidator),
    })),
    /**
     * B2 files this item served before the person replaced its bytes. Kept as
     * history so a replacement never silently loses an original; delivery
     * follows only the active file (storageId, or b2Original/b2Renditions).
     */
    replacedB2Files: v.optional(v.array(v.object({
      replacedAt: v.number(),
      original: v.optional(b2ObjectValidator),
      renditions: v.optional(v.object({ tiny: b2ObjectValidator, medium: b2ObjectValidator, large: v.optional(b2ObjectValidator) })),
      metadataProposal: v.optional(mediaMetadataProposalValidator),
    }))),
    metadataProposal: v.optional(mediaMetadataProposalValidator),
    recordedVia: v.optional(v.object({
      actorKind: v.union(v.literal("person"), v.literal("chosen_ai"), v.literal("migration")),
      clientName: v.optional(v.string()),
      grantId: v.optional(v.id("mcpGrants")),
    })),
    
    // Date
    date: v.optional(
      v.object({
        year: v.optional(v.number()),
        month: v.optional(v.number()),
        day: v.optional(v.number()),
      })
    ),
    
    // Links
    personIds: v.array(v.id("persons")),
    sourceId: v.optional(v.id("sources")),
    importKey: v.optional(v.string()),
    
    // FamilySearch integration
    familySearchUrl: v.optional(v.string()),

    // Privacy and publishing review
    privacyLevel: v.optional(
      v.union(
        v.literal("private"),
        v.literal("family_review"),
        v.literal("publish_candidate"),
        v.literal("public_source")
      )
    ),
    reviewStatus: v.optional(
      v.union(
        v.literal("unreviewed"),
        v.literal("reviewed"),
        v.literal("ai_accepted"),
        v.literal("redacted"),
        v.literal("rejected")
      )
    ),
    rightsStatus: v.optional(
      v.union(
        v.literal("unknown"),
        v.literal("owned"),
        v.literal("permitted"),
        v.literal("public_domain"),
        v.literal("restricted")
      )
    ),
    aiUseAllowed: v.optional(v.boolean()),
    privacyReviewNote: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_title",{searchField:"title",filterFields:["vaultOwnerId","archivedAt"]})
    .searchIndex("search_description",{searchField:"description",filterFields:["vaultOwnerId","archivedAt"]})
    .index("by_owner_external_hash", ["vaultOwnerId", "externalOriginal.sha256", "archivedAt", "mediaState"])
    .index("by_owner_original_hash", ["vaultOwnerId", "b2Original.sha256", "archivedAt", "mediaState"])
    .index("by_original_hash_global", ["b2Original.sha256", "archivedAt", "mediaState", "b2Original.sizeBytes", "b2Original.contentType", "vaultOwnerId"])
    .index("by_external_hash_global", ["externalOriginal.sha256", "archivedAt", "mediaState", "externalOriginal.sizeBytes", "externalOriginal.contentType", "externalOriginal.checksumSource", "vaultOwnerId"])
    .index("by_owner_b2_original", ["vaultOwnerId", "archivedAt", "b2Original.sizeBytes"])
    .index("by_owner_convex_original", ["vaultOwnerId", "archivedAt", "storageId"])
    .index("by_owner_size", ["vaultOwnerId", "archivedAt", "sizeBytes"])
    .index("by_owner_active", ["vaultOwnerId", "archivedAt", "createdAt"])
    .index("by_owner_storage_sha256", ["vaultOwnerId", "storageSha256", "archivedAt"])
    .index("by_owner_rendition_transformation", ["vaultOwnerId", "archivedAt", "b2Renditions.medium.transformation"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_type", ["type"])
    .index("by_source", ["sourceId"])
    .index("by_import_key", ["importKey"])
    .index("by_storage", ["storageId"])
    .index("by_familySearchUrl", ["familySearchUrl"]),

  /**
   * Durable, replay-safe authorization for one exact evidence object.
   * The row contains no bearer URL and no provider credential. Its opaque key
   * and token hash let the same-origin relay re-resolve every authority fact.
   */
  sharedPoolBlobs: defineTable({
    sha256: v.string(),
    sizeBytes: v.number(),
    contentType: v.string(),
    b2Original: v.optional(b2ObjectValidator),
    b2Renditions: v.optional(v.object({ tiny: b2ObjectValidator, medium: b2ObjectValidator })),
    refCount: v.number(),
    ownerCount: v.number(),
    originalOwnerCount: v.number(),
    tinyOwnerCount: v.number(),
    mediumOwnerCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_content_identity", ["sha256", "sizeBytes", "contentType"])
    .index("by_updated", ["updatedAt"]),

  sharedPoolOwners: defineTable({
    poolBlobId: v.id("sharedPoolBlobs"),
    vaultOwnerId: v.string(),
    refCount: v.number(),
    original: v.number(),
    tiny: v.number(),
    medium: v.number(),
  }).index("by_blob_owner", ["poolBlobId", "vaultOwnerId"]),

  poolVersionSweeps: defineTable({
    sha256: v.string(),
    owner: v.string(),
    cutoff: v.number(),
    retryAt: v.number(),
  }).index("by_retry_at", ["retryAt"]),

  mediaObjectRefs: defineTable({
    vaultOwnerId: v.optional(v.string()),
    mediaId: v.id("media"),
    identity: v.string(),
    bucketName: v.string(),
    objectKey: v.string(),
    versionId: v.string(),
    retained: v.boolean(),
    sharedPoolBlobId: v.optional(v.id("sharedPoolBlobs")),
    slot: v.optional(v.union(v.literal("original"), v.literal("tiny"), v.literal("medium"), v.literal("large"))),
  })
    .index("by_media", ["mediaId"])
    .index("by_owner_identity", ["vaultOwnerId", "identity", "retained"])
    .index("by_object_version", ["bucketName", "objectKey", "versionId"]),

  mediaUploadSessions: defineTable({
    ...evidenceStorageInput,
    resolvedStorageMode: v.optional(v.union(v.literal("vault_original"), v.literal("external_original"))),
    registeredExternal: v.optional(v.literal(true)),
    reusedAttachment: v.optional(v.literal(true)),
    stagedOriginalVersionId: v.optional(v.string()),
    storedReceipt: v.optional(v.object({
      mode: v.union(v.literal("vault_original"), v.literal("external_original")),
      originalBytes: v.number(), viewingCopyBytes: v.number(), totalBytes: v.number(),
      externalOriginalBytes: v.optional(v.number()),
    })),
    ...confidenceFields,
    orphanedBytes:v.optional(v.number()),
    vaultOwnerId: v.string(),
    ref: v.string(),
    sourceKind: v.union(v.literal("person"), v.literal("chosen_ai"), v.literal("migration")),
    state: v.union(
      v.literal("authorized"),
      v.literal("uploaded"),
      v.literal("ready"),
      v.literal("failed"),
      v.literal("expired"),
    ),
    grantId: v.optional(v.id("mcpGrants")),
    clientId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    fileName: v.string(),
    personIds: v.array(v.id("persons")),
    targetMediaId: v.optional(v.id("media")),
    sourceId: v.optional(v.id("sources")),
    audioKind: v.optional(v.union(v.literal("audio"),v.literal("voicenote"))),
    declaredContentType: v.string(),
    declaredSizeBytes: v.number(),
    expectedSha256: v.string(),
    objectKey: v.string(),
    relayTokenHash: v.string(),
    putState: v.optional(v.union(v.literal("awaiting"), v.literal("delegated"), v.literal("in_progress"), v.literal("failed"), v.literal("succeeded"))),
    putUncertain: v.optional(v.boolean()),
    bytesReceived: v.optional(v.number()),
    providerWriteStarted: v.optional(v.boolean()),
    uploadTransport: v.optional(v.string()),
    uploadClient: v.optional(v.string()),
    batchRef: v.optional(v.string()),
    closedReason: v.optional(v.union(v.literal("canceled"), v.literal("superseded"))),
    activeParts: v.optional(v.array(v.number())),
    /** Set when the original goes up in parts (over 20 MiB). */
    multipartUploadId: v.optional(v.string()),
    partSizeBytes: v.optional(v.number()),
    /** Parts the relay stored, with the provider's receipt for each. */
    parts: v.optional(v.array(v.object({
      partNumber: v.number(),
      etag: v.string(),
      sizeBytes: v.number(),
      sha256: v.string(),
    }))),
    fileModifiedTime: v.optional(v.string()),
    scanTime: v.optional(v.string()),
    inferredHistoricalEventDate: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    finalizedAt: v.optional(v.number()),
    sourceContentId: v.optional(v.id("sourceContents")),
    textTruncated: v.optional(v.literal(true)),
    failedAt: v.optional(v.number()),
    failureCode: v.optional(v.string()),
    mediaId: v.optional(v.id("media")),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_ref", ["vaultOwnerId", "ref"])
    .index("by_owner_operation", ["vaultOwnerId", "operationId"])
    .index("by_grant_state", ["grantId", "state", "createdAt"])
    .index("by_ref", ["ref"]),

  mcpEvidenceUploadBatches: defineTable({
    owner: v.string(), grantId: v.id("mcpGrants"), ref: v.string(),
    requestHash: v.string(), expected: v.number(), closedAt: v.optional(v.number()),
  }).index("by_owner_ref", ["owner", "ref"]),

  mcpEvidencePullOperations: defineTable({
    owner: v.string(), grantId: v.id("mcpGrants"), operationId: v.string(), requestHash: v.string(),
  }).index("by_owner_operation", ["owner", "operationId"]),

  mediaObjectDeletions: defineTable({
    vaultOwnerId: v.string(),
    identity: v.string(),
    object: b2ObjectValidator,
    receipt: v.optional(v.id("mediaDeduplicationReceipts")),
    unbilled: v.optional(v.literal(true)),
  })
    .index("by_identity", ["identity"])
    .index("by_owner", ["vaultOwnerId"]),

  mediaDeduplicationReceipts: defineTable({
    uploadTransport: v.optional(v.string()),
    uploadClient: v.optional(v.string()),
    batchRef: v.optional(v.string()),
    expectedOriginalSha256: v.optional(v.string()),
    evidenceSourceId: v.optional(v.id("sources")),
    kind: v.optional(v.union(v.literal("website_upload"), v.literal("cleanup"))),
    savedBytes: v.optional(v.number()),
    sharedBlob: v.optional(v.literal(true)),
    vaultOwnerId: v.string(),
    grantId: v.optional(v.id("mcpGrants")),
    operationId: v.string(),
    requestHash: v.string(),
    mediaId: v.id("media"),
    linkedPersonIds: v.array(v.id("persons")),
  })
    .index("by_owner", ["vaultOwnerId"])
    // Preserve the original 2-field index: production's least-privilege Convex deploy key
    // lacks deployment:data:view and fails _system/cli/tableSize if any existing index is removed.
    .index("by_owner_operation", ["vaultOwnerId", "operationId"])
    .index("by_owner_operation_kind", ["vaultOwnerId", "operationId", "kind"]),

  /**
   * CONTEXT ITEMS
   * Loose, review-first context: notes, snippets, documents, cemetery/building
   * details, research clues, and generated summaries.
   */
  contextItems: defineTable({
    vaultOwnerId: v.optional(v.string()),
    title: v.string(),
    itemType: v.union(
      v.literal("note"),
      v.literal("document_ref"),
      v.literal("research_snippet"),
      v.literal("memory_note"),
      v.literal("place_context"),
      v.literal("building_context"),
      v.literal("generated_summary"),
      v.literal("other")
    ),
    evidenceRole: v.union(
      v.literal("raw_material"),
      v.literal("researcher_conclusion"),
      v.literal("generated_summary"),
      v.literal("lead_or_hint"),
      v.literal("background_context")
    ),
    content: v.string(),
    sourceLabel: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    provenanceNote: v.optional(v.string()),
    primaryPersonId: v.optional(v.id("persons")),
    personIds: v.array(v.id("persons")),
    placeIds: v.optional(v.array(v.id("places"))),
    eventIds: v.optional(v.array(v.id("events"))),
    storyIds: v.optional(v.array(v.id("stories"))),
    sourceIds: v.optional(v.array(v.id("sources"))),
    privacyLevel: v.union(
      v.literal("private"),
      v.literal("family_review"),
      v.literal("publish_candidate"),
      v.literal("public_source")
    ),
    reviewStatus: v.union(
      v.literal("unreviewed"),
      v.literal("reviewed"),
      v.literal("disputed"),
      v.literal("redacted"),
      v.literal("rejected")
    ),
    aiUseAllowed: v.boolean(),
    reviewNote: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    reviewedAt: v.optional(v.number()),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_primary_person", ["primaryPersonId"]),

  /**
   * IMPORT RUNS
   * Canonical record of capture imports and merge outcomes
   */
  importRuns: defineTable({
    browseOrderTime: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    vaultOwnerId: v.optional(v.string()),
    personId: v.optional(v.id("persons")),
    personFsId: v.string(),
    personName: v.string(),
    captureId: v.string(),
    captureVersion: v.string(),
    pageTypes: v.array(
      v.union(v.literal("sources"), v.literal("memories"), v.literal("person"))
    ),
    sourceUrls: v.array(v.string()),
    capturedAt: v.number(),
    importedAt: v.number(),
    compatibilityMode: v.boolean(),
    mergeStatus: v.union(
      v.literal("created"),
      v.literal("merged"),
      v.literal("updated"),
      v.literal("partial")
    ),
    counts: v.object({
      sources: v.number(),
      citations: v.number(),
      memories: v.number(),
      relationships: v.number(),
      places: v.number(),
      events: v.number(),
      warnings: v.number(),
    }),
    warnings: v.array(v.string()),
    artifactPaths: v.object({
      capturePackagePath: v.optional(v.string()),
      evidencePackPath: v.optional(v.string()),
      rawDocumentPath: v.optional(v.string()),
      contextualizedPath: v.optional(v.string()),
    }),
    metadata: v.optional(
      v.object({
        extractorVersion: v.optional(v.string()),
        mode: v.optional(v.union(v.literal("standard"), v.literal("admin"))),
        pageTitle: v.optional(v.string()),
      })
    ),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_active_browse", ["vaultOwnerId", "archivedAt", "browseOrderTime"])
    .index("by_person", ["personId"])
    .index("by_person_fsId", ["personFsId"])
    .index("by_owner_person_fsId", ["vaultOwnerId", "personFsId"])
    .index("by_imported_at", ["importedAt"])
    .index("by_owner_imported_at", ["vaultOwnerId", "importedAt"])
    .index("by_owner_person_imported_at", ["vaultOwnerId", "personId", "importedAt"])
    .index("by_owner_fs_imported_at", ["vaultOwnerId", "personFsId", "importedAt"])
    .index("by_capture_id", ["captureId"]),

  /**
   * FAMILYSEARCH SYNC
   * Tracks sync state per person
   * 
   * Enables:
   * - Knowing when each person was last synced
   * - Tracking what changed since last sync
   * - Avoiding redundant API calls
   * - Conflict detection (local changes vs remote)
   */
  familySearchSync: defineTable({
    vaultOwnerId: v.optional(v.string()),
    personId: v.id("persons"),
    fsPersonId: v.string(),                     // FamilySearch Person ID
    
    // Sync metadata
    lastSynced: v.number(),                     // Unix timestamp
    syncStatus: v.union(
      v.literal("never_synced"),
      v.literal("synced"),
      v.literal("conflict"),                    // Local changes + remote changes
      v.literal("error")
    ),
    
    // Change tracking
    changeHistory: v.optional(
      v.array(
        v.object({
          timestamp: v.number(),
          changeType: v.string(),               // "name_change", "fact_added", etc.
          source: v.union(v.literal("local"), v.literal("familysearch")),
          description: v.string(),
        })
      )
    ),
    
    // Error tracking
    lastError: v.optional(v.string()),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_person", ["personId"]),

  /**
   * RESEARCH TASKS
   * AI-suggested or user-created research tasks
   */
  researchTasks: defineTable({
    researchCursorKey:v.optional(v.string()),
    researchOrderTime: v.optional(v.number()),
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    auditOpen: v.optional(v.boolean()),
    personId: v.optional(v.id("persons")),
    type: v.union(
      v.literal("source_extraction"),
      v.literal("record_search"),
      v.literal("conflict_resolution"),
      v.literal("story_writing"),
      v.literal("context_research"),
      v.literal("verification"),
      v.literal("other")
    ),
    
    // Task details
    title: v.string(),
    description: v.optional(v.string()),
    status: v.union(
      v.literal("todo"),
      v.literal("in_progress"),
      v.literal("blocked"),
      v.literal("done")
    ),
    priority: v.union(
      v.literal("high"),
      v.literal("medium"),
      v.literal("low")
    ),
    
    // AI suggestions
    aiSuggested: v.boolean(),
    suggestedSources: v.optional(v.array(v.string())),
    
    // Assignment
    assignedTo: v.optional(v.string()),
    
    // Notes
    notes: v.optional(v.string()),
    
    // Metadata
    createdAt: v.number(),
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner_active_cursor",["vaultOwnerId","archivedAt","researchCursorKey"])
    .index("by_owner_active_status_cursor",["vaultOwnerId","archivedAt","status","researchCursorKey"])
    .index("by_audit_open", ["vaultOwnerId", "archivedAt", "auditOpen"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_active_order", ["vaultOwnerId", "archivedAt", "researchOrderTime"])
    .index("by_owner_active_status_order", ["vaultOwnerId", "archivedAt", "status", "researchOrderTime"])
    .index("by_person", ["personId"])
    .index("by_status", ["status"]),

  /**
   * RESEARCH LOG
   * Tracks research activities across entity types
   */
  researchLog: defineTable({
    negativeSearch: v.optional(negativeSearchValidator),
    researchCursorKey:v.optional(v.string()),
    researchOrderTime: v.optional(v.number()),
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    entityType: v.union(
      v.literal("person"),
      v.literal("place"),
      v.literal("building"),
      v.literal("relationship"),
      v.literal("event"),
      v.literal("source"),
      v.literal("citation"),
      v.literal("story"),
      v.literal("historicalContext"),
      v.literal("other")
    ),
    entityId: v.optional(
      v.union(
        v.id("persons"),
        v.id("places"),
        v.id("relationships"),
        v.id("events"),
        v.id("sources"),
        v.id("citations"),
        v.id("stories"),
        v.id("historicalContext"),
        v.string() // external or non-Convex IDs (buildings, other)
      )
    ),
    activityType: v.union(
      v.literal("tier1_bulk_import"),
      v.literal("tier2_sources"),
      v.literal("tier2_memories"),
      v.literal("tier2_notes"),
      v.literal("tier2_relationships"),
      v.literal("tier2_places"),
      v.literal("tier3_deep_research"),
      v.literal("tier3_narrative"),
      v.literal("tier3_browser_extras"),
      v.literal("context_research"),
      v.literal("location_deep_research"),
      v.literal("building_research"),
      v.literal("photos_collected"),
      v.literal("other")
    ),
    status: v.union(
      v.literal("todo"),
      v.literal("in_progress"),
      v.literal("done"),
      v.literal("blocked")
    ),
    summary: v.string(),
    details: v.optional(v.string()),
    outputRefs: v.optional(v.array(v.string())),

    /**
     * SELF-REPORTED, NOT PROVENANCE. Free text the writing client chose to send
     * about itself ("gpt-5", "some-model-v2", or nothing at all). It is
     * optional, unverifiable, and trivially wrong — a client can name any model
     * it likes, or omit it. Treat it as a display hint only.
     *
     * The authoritative answer to "who wrote this" is `creationProvenance`
     * below, which the server derives and the client cannot influence. Never
     * make a trust, access, or audit decision from `model`.
     */
    model: v.optional(v.string()),

    /**
     * Server-derived origin. Same shape as `persons` and `relationships`, so one
     * field answers "who first put this here" across the vault. Absent on rows
     * written before this existed.
     */
    creationProvenance: v.optional(
      v.object({
        actorKind: v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai"), v.literal("system")),
        actorId: v.string(),
        method: v.union(v.literal("manual_first_start"), v.literal("import"), v.literal("mcp"), v.literal("legacy")),
        evidenceStatus: v.union(v.literal("unsourced"), v.literal("source_linked")),
        operationId: v.string(),
        recordedAt: v.number(),
      })
    ),

    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner_negative_target", ["vaultOwnerId", "archivedAt", "entityType", "entityId", "negativeSearch.resultKind"])
    .index("by_owner_entity_order", ["vaultOwnerId", "archivedAt", "entityType", "entityId", "researchOrderTime"])
    .index("by_owner_active_cursor",["vaultOwnerId","archivedAt","researchCursorKey"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_active_order", ["vaultOwnerId", "archivedAt", "researchOrderTime"])
    .index("by_entity", ["entityType", "entityId"])
    .index("by_activity", ["activityType"])
    .index("by_status", ["status"])
    .index("by_entity_activity", ["entityType", "entityId", "activityType"]),

  /**
   * PRODUCT QUEUE
   *
   * A directive-first continuity record for a person and their chosen AI.
   * This is intentionally distinct from researchTasks and from the derived
   * research-operations view. `state` is the complete product state set;
   * failure, retry, cancellation, and handoff expiry are conditions within
   * the three lifecycle states plus the independent input flag. The old needs_you literal is retained only for read-time compatibility.
   */
  queueCounters: defineTable({
    vaultOwnerId:v.string(), openSuggestions:v.number(), needsInput:v.number(), totalRecords:v.number(), waiting:v.number(), working:v.number(), answered:v.number(), ready:v.boolean(), updatedAt:v.number(),
    backfillCursor:v.optional(v.union(v.string(),v.null())),
    lastBackfillCursor:v.optional(v.union(v.string(),v.null())),
    // Exact item counts for every combination of list filters, see queueList.ts.
    buckets:v.optional(v.record(v.string(),v.number())), bucketsReady:v.optional(v.boolean()),
    lastBackfillResult:v.optional(v.object({scanned:v.number(),changed:v.number(),suggestions:v.number(),needsInput:v.number(),isDone:v.boolean(),continueCursor:v.string()})),
  }).index("by_owner",["vaultOwnerId"]),
  /**
   * Queue 2.0 pulse projection and the one Queue watch lease per owner.
   * Machinery, not records: never exported. `p` counts waiting requests without
   * an input flag and `n` counts flagged requests, per the shared kit. Every
   * Queue write folds its own transition in the same transaction; `ready: false`
   * means the totals must be rebuilt before any pulse is served.
   */
  queuePulseCounters: defineTable({
    vaultOwnerId: v.string(),
    seq: v.number(),
    p: v.number(),
    n: v.number(),
    changedAtSec: v.number(),
    ready: v.boolean(),
    backfill: v.optional(v.object({ seq: v.number(), cursor: v.string(), p: v.number(), n: v.number() })),
    /** Set while one scheduled rebuild step is outstanding, so at most one is queued. */
    backfillScheduledAt: v.optional(v.number()),
    backfillSteps: v.optional(v.number()),
    watch: v.optional(v.object({
      status: v.union(v.literal("active"), v.literal("stopped")),
      generation: v.number(),
      opKey: v.string(),
      handle: v.string(),
      minutes: v.union(v.literal(15), v.literal(30)),
      expiresAtMs: v.number(),
    })),
    /** The one AI connection this watch was started for, at the revision it had then. */
    watchGrantId: v.optional(v.id("mcpGrants")),
    watchClientId: v.optional(v.string()),
    watchIssuer: v.optional(v.string()),
    watchGrantRevision: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_owner", ["vaultOwnerId"]),
  evidenceDecisions: defineTable({
    vaultOwnerId: v.string(),
    kind: v.union(v.literal("claim"), v.literal("relationship"), v.literal("media"),
      v.literal("duplicate"), v.literal("living_person"), v.literal("publishing")),
    targetId: acceptanceTarget,
    reason: v.string(),
    competingIds: v.array(v.union(v.id("sourceFacts"), v.id("relationships"))),
    proposedChange: v.optional(v.string()),
    state: v.union(v.literal("open"), v.literal("auto_accepted"), v.literal("resolved")),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_state", ["vaultOwnerId", "state", "updatedAt"])
    .index("by_owner_target", ["vaultOwnerId", "targetId"]),

  evidenceDecisionEvents: defineTable({
    vaultOwnerId: v.string(),
    decisionId: v.id("evidenceDecisions"),
    targetId: acceptanceTarget,
    action: v.union(v.literal("auto_accepted"), v.literal("undone"), v.literal("resolved"), v.literal("dismissed")),
    reason: v.string(),
    ...confidenceFields,
    evidenceIds: v.array(v.union(v.id("citations"), v.id("sources"))),
    competingIds: v.array(v.union(v.id("sourceFacts"), v.id("relationships"))),
    recordUpdatedAt: v.optional(v.number()),
    operationId: v.optional(v.string()),
    clientId: v.optional(v.string()),
    grantId: v.optional(v.id("mcpGrants")),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_decision", ["decisionId"])
    .index("by_owner_action", ["vaultOwnerId", "action"]),

  /** When each open handoff lapses. Small on purpose: lapsed work is counted without reading the items. */
  queueDeadlines: defineTable({ queueItemId: v.id("queueItems"), vaultOwnerId: v.string(), at: v.number() })
    .index("by_item", ["queueItemId"]).index("by_owner", ["vaultOwnerId", "at"]),

  queueItems: defineTable({
    counterIncluded:v.optional(v.boolean()),
    listBucket:v.optional(v.string()),
    wasDismissed:v.optional(v.boolean()),
    suggestionIdeaKey:v.optional(v.string()),
    addedBy: v.optional(v.union(v.literal("person"), v.literal("ai_on_request"), v.literal("ai_suggestion"))),
    suggestionStatus: v.optional(v.union(v.literal("open"), v.literal("accepted"), v.literal("dismissed"), v.literal("withdrawn"))),
    suggestionReason: v.optional(v.string()),
    suggestionOptions: v.optional(v.array(v.string())),
    suggestionEvidence: v.optional(v.array(v.string())),
    raisedByCredentialId: v.optional(v.string()),
    aiName: v.optional(v.string()),
    fromRecord: v.optional(v.object({kind: v.string(), refId: v.string()})),
    needsInput: v.optional(v.object({question:v.string(), raisedAt:v.number(), actorId:v.string()})),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.string()),
    dismissReason: v.optional(v.string()),
    personActedAt: v.optional(v.number()),

    vaultOwnerId: v.string(),
    directive: v.string(),
    summary: v.string(),
    requestedOutcome: v.optional(v.string()),
    state: v.union(
      v.literal("needs_you"),
      v.literal("working"),
      v.literal("waiting_for_your_ai"),
      v.literal("done"),
    ),
    condition: v.union(
      v.literal("ready"),
      v.literal("active"),
      v.literal("awaiting_user"),
      v.literal("retry_scheduled"),
      v.literal("failed"),
      v.literal("disconnected"),
      v.literal("expired"),
      v.literal("canceled"),
      v.literal("completed"),
    ),
    priority: v.union(v.literal("high"), v.literal("normal"), v.literal("low")),
    priorityReason: v.optional(v.string()),
    context: v.array(
      v.union(
        v.object({ kind: v.literal("person"), refId: v.id("persons") }),
        v.object({ kind: v.literal("relationship"), refId: v.id("relationships") }),
        v.object({ kind: v.literal("place"), refId: v.id("places") }),
        v.object({ kind: v.literal("event"), refId: v.id("events") }),
        v.object({ kind: v.literal("source"), refId: v.id("sources") }),
        v.object({ kind: v.literal("citation"), refId: v.id("citations") }),
        v.object({ kind: v.literal("media"), refId: v.id("media") }),
        v.object({ kind: v.literal("context_item"), refId: v.id("contextItems") }),
        v.object({ kind: v.literal("research_task"), refId: v.id("researchTasks") }),
        v.object({ kind: v.literal("research_check"), refId: v.id("researchChecks") }),
        v.object({ kind: v.literal("story"), refId: v.id("stories") }),
        v.object({ kind: v.literal("import_run"), refId: v.id("importRuns") }),
        v.object({ kind: v.literal("provisional_relative"), refId: v.id("provisionalRelatives") }),
      ),
    ),
    authority: v.object({
      actorKind: v.union(
        v.literal("user"),
        v.literal("chosen_ai"),
        v.literal("first_party_ai"),
        v.literal("system"),
      ),
      actorId: v.string(),
      operations: v.array(
        v.union(
          v.literal("queue:read"),
          v.literal("queue:claim"),
          v.literal("queue:update"),
          v.literal("queue:complete"),
        ),
      ),
      scopeNote: v.string(),
    }),
    leftForActorKind: v.union(v.literal("user"), v.literal("chosen_ai")),
    leftForActorId: v.optional(v.string()),
    activeActorKind: v.optional(
      v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai"), v.literal("system")),
    ),
    activeActorId: v.optional(v.string()),
    activeCredentialId:v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    handoffExpiresAt: v.optional(v.number()),
    requiredAction: v.optional(v.string()),
    nextStep: v.optional(v.string()),
    resultSummary: v.optional(v.string()),
    resultRefs: v.optional(v.array(v.string())),
    failureCode: v.optional(v.string()),
    failureSummary: v.optional(v.string()),
    retryCount: v.number(),
    maxRetries: v.number(),
    nextRetryAt: v.optional(v.number()),
    canceledReason: v.optional(v.string()),
    submittedAt: v.number(),
    pickedUpAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    canceledAt: v.optional(v.number()),
    createdByActorKind: v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai")),
    createdByActorId: v.string(),
    lastUserResponse: v.optional(v.string()),
    lastReopenReason: v.optional(v.string()),
    version: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_updated", ["vaultOwnerId", "updatedAt"])
    .index("by_owner_bucket_updated", ["vaultOwnerId", "listBucket", "updatedAt"])
    .index("by_owner_idea", ["vaultOwnerId", "suggestionIdeaKey", "wasDismissed"])
    .index("by_owner_state_updated", ["vaultOwnerId", "state", "updatedAt"])
    .index("by_owner_priority_updated", ["vaultOwnerId", "priority", "updatedAt"]),

  /** Append-only, owner-visible Queue history. Content-bearing rows share the
   * Queue item's deletion/export lifecycle; they are not permanent telemetry. */
  queueActivity: defineTable({
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    eventType: v.union(
      v.literal("reviewed"),
      v.literal("created"),
      v.literal("claimed"),
      v.literal("checkpointed"),
      v.literal("needs_you"),
      v.literal("resumed"),
      v.literal("released"),
      v.literal("failed"),
      v.literal("retry_scheduled"),
      v.literal("completed"),
      v.literal("canceled"),
      v.literal("expired"),
      v.literal("reopened"),
    ),
    fromState: v.optional(v.string()),
    toState: v.string(),
    actorKind: v.union(
      v.literal("user"),
      v.literal("chosen_ai"),
      v.literal("first_party_ai"),
      v.literal("system"),
    ),
    actorId: v.string(),
    summary: v.string(),
    detail: v.optional(v.string()),
    commandId: v.string(),
    itemVersion: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_item_created", ["queueItemId", "createdAt"])
    .index("by_owner_actor_created", ["vaultOwnerId", "actorId", "createdAt"]),

  /** Idempotency receipts for Queue commands. The request key is unique only
   * inside one owner boundary and never grants authority by itself. */
  queueCommandReceipts: defineTable({
    vaultOwnerId: v.string(),
    idempotencyKey: v.string(),
    command: v.string(),
    queueItemId: v.id("queueItems"),
    actorKind: v.union(
      v.literal("user"),
      v.literal("chosen_ai"),
      v.literal("first_party_ai"),
      v.literal("system"),
    ),
    actorId: v.string(),
    resultVersion: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_key", ["vaultOwnerId", "idempotencyKey"])
    .index("by_item", ["queueItemId"]),

  /**
   * DOCUMENTS
   * Person-level documents (Person Sheet + CST)
   */
  documents: defineTable({
    vaultOwnerId: v.optional(v.string()),
    personId: v.string(),
    importRunId: v.optional(v.id("importRuns")),
    type: v.union(v.literal("PS"), v.literal("CST")),
    title: v.string(),
    contentMarkdown: v.string(),
    contentText: v.string(),
    artifactPath: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_personId", ["personId"])
    .index("by_owner_personId", ["vaultOwnerId", "personId"])
    .index("by_personId_type", ["personId", "type"]),

  /**
   * STORIES
   * AI-generated or user-written narratives
   * Our unique differentiator!
   */
  stories: defineTable({
    searchText: v.optional(v.string()),
    archivedAt: v.optional(v.number()), archivedBy: v.optional(v.string()),
    vaultOwnerId: v.optional(v.string()),
    personId: v.optional(v.id("persons")),
    relationshipId: v.optional(v.id("relationships")),
    type: v.union(
      v.literal("biography"),
      v.literal("day_in_life"),
      v.literal("historical_context"),
      v.literal("migration_story"),
      v.literal("family_narrative"),
      v.literal("anecdote"),
      v.literal("timeline"),
      v.literal("letter"),
      v.literal("interview"),
      v.literal("research_summary"),
      v.literal("custom")
    ),
    
    // Content
    title: v.string(),
    content: v.string(),                        // Markdown or rich text
    citationIds: v.array(v.id("citations")),    // Which sources support this story
    sourceFactIds: v.optional(v.array(v.string())), // Which specific facts were used
    contextPackIds: v.optional(v.array(v.id("historicalContext"))),
    
    // Status
    status: v.union(
      v.literal("draft"),
      v.literal("review"),
      v.literal("published")
    ),
    generatedBy: v.union(
      v.literal("ai"),
      v.literal("human"),
      v.literal("ai_edited")
    ),
    
    // AI metadata
    promptUsed: v.optional(v.string()),
    modelUsed: v.optional(v.string()),
    
    // Publishing
    publishedToHive: v.optional(v.string()),    // Hive permlink if published
    publicSlug: v.optional(v.string()),
    publicIndexing: v.optional(v.union(v.literal("noindex"), v.literal("index"))),
    assignedReviewer: v.optional(v.string()),
    secondReviewRequired: v.optional(v.boolean()),
    secondReviewer: v.optional(v.string()),
    secondReviewedAt: v.optional(v.number()),
    secondReviewContentHash: v.optional(v.string()),
    reviewRequestedAt: v.optional(v.number()),
    reviewedAt: v.optional(v.number()),
    lastPublishPreviewAt: v.optional(v.number()),
    lastPublishedAt: v.optional(v.number()),
    unpublishReason: v.optional(v.string()),
    
    // Organization
    tags: v.optional(v.array(v.string())),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["vaultOwnerId", "archivedAt"] })
    .index("by_owner_updated", ["vaultOwnerId", "archivedAt", "updatedAt"])
    .index("by_audit_status", ["vaultOwnerId", "archivedAt", "status"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_person", ["personId"])
    .index("by_relationship", ["relationshipId"])
    .index("by_status", ["status"])
    .index("by_owner_person_status", ["vaultOwnerId", "personId", "status", "archivedAt"])
    .index("by_public_slug", ["publicSlug"])
    .index("by_public_indexing", ["status", "publicIndexing", "archivedAt"])
    .index("by_type", ["type"]),

  storyReviewEvents: defineTable({
    vaultOwnerId: v.optional(v.string()),
    storyId: v.id("stories"),
    personId: v.optional(v.id("persons")),
    eventType: v.union(
      v.literal("publish_preview"),
      v.literal("status_change"),
      v.literal("publish_confirmation"),
      v.literal("assignment"),
      v.literal("draft_edit")
    ),
    fromStatus: v.optional(
      v.union(v.literal("draft"), v.literal("review"), v.literal("published"))
    ),
    toStatus: v.optional(
      v.union(v.literal("draft"), v.literal("review"), v.literal("published"))
    ),
    actorRole: v.union(
      v.literal("first_party_owner"),
      v.literal("story_writer"),
      v.literal("reviewer"),
      v.literal("trusted_publisher"),
      v.literal("unknown")
    ),
    actorName: v.optional(v.string()),
    assignedTo: v.optional(v.string()),
    reviewerName: v.optional(v.string()),
    humanReviewNote: v.optional(v.string()),
    readinessSnapshot: v.optional(v.any()),
    blockerCount: v.optional(v.number()),
    warningCount: v.optional(v.number()),
    readinessScore: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_story", ["storyId"])
    .index("by_story_created", ["storyId", "createdAt"]),

  provisionalRelatives: defineTable({
    vaultOwnerId: v.optional(v.string()),
    anchorPersonId: v.id("persons"),
    anchorPersonFsId: v.optional(v.string()),
    displayName: v.string(),
    relationshipHint: v.optional(v.string()),
    dedupeKey: v.string(),
    familySearchId: v.optional(v.string()),
    possibleBirthYear: v.optional(v.number()),
    possibleDeathYear: v.optional(v.number()),
    possiblePlaces: v.optional(v.array(v.string())),
    sourceKeys: v.array(v.string()),
    sourceTitles: v.optional(v.array(v.string())),
    evidenceCount: v.number(),
    mergeState: v.union(
      v.literal("provisional"),
      v.literal("promoted"),
      v.literal("merged"),
      v.literal("dismissed")
    ),
    canonicalPersonId: v.optional(v.id("persons")),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_updated", ["vaultOwnerId", "updatedAt"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_anchor_updated", ["vaultOwnerId", "anchorPersonId", "updatedAt"])
    .index("by_anchor", ["anchorPersonId"])
    .index("by_dedupe_key", ["dedupeKey"])
    .index("by_merge_state", ["mergeState"]),

  researchChecks: defineTable({
    vaultOwnerId: v.optional(v.string()),
    personId: v.id("persons"),
    personFsId: v.optional(v.string()),
    checkKey: v.string(),
    status: v.union(
      v.literal("missing"),
      v.literal("in_progress"),
      v.literal("complete"),
      v.literal("not_applicable"),
      v.literal("needs_review")
    ),
    applicability: v.union(
      v.literal("required"),
      v.literal("recommended"),
      v.literal("not_applicable"),
      v.literal("unknown")
    ),
    completionSource: v.union(
      v.literal("inferred"),
      v.literal("user"),
      v.literal("ai_agent"),
      v.literal("import")
    ),
    confidence: v.number(),
    summary: v.optional(v.string()),
    notes: v.optional(v.string()),
    linkedSourceIds: v.optional(v.array(v.id("sources"))),
    linkedPlaceIds: v.optional(v.array(v.id("places"))),
    linkedPersonIds: v.optional(v.array(v.id("persons"))),
    lastReviewedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_person", ["personId"])
    .index("by_person_check", ["personId", "checkKey"])
    .index("by_status", ["status"]),

  /**
   * HISTORICAL CONTEXT
   * Reusable historical context snippets
   * (e.g., "Daily life in 1920s New York", "The Great Migration")
   */
  historicalContext: defineTable({
    archivedAt:v.optional(v.number()),
    browseOrderTime:v.optional(v.number()),
    vaultOwnerId: v.optional(v.string()),
    placeId: v.optional(v.id("places")),
    timePeriod: v.object({
      startYear: v.number(),
      endYear: v.number(),
    }),
    topic: v.union(
      v.literal("daily_life"),
      v.literal("economy"),
      v.literal("religion"),
      v.literal("politics"),
      v.literal("migration"),
      v.literal("health"),
      v.literal("technology"),
      v.literal("culture"),
      v.literal("war"),
      v.literal("disaster"),
      v.literal("other")
    ),
    
    // Content
    title: v.string(),
    content: v.string(),                        // Markdown
    sources: v.array(v.string()),               // URLs or references

    // Research-pack metadata and AI/story gates
    packType: v.optional(
      v.union(
        v.literal("locality_era_brief"),
        v.literal("region_era"),
        v.literal("occupation_era"),
        v.literal("religion_community"),
        v.literal("migration_corridor"),
        v.literal("building_institution"),
        v.literal("local_event"),
        v.literal("cemetery_burial")
      )
    ),
    templateVersion: v.optional(v.string()),
    privacyLevel: v.optional(
      v.union(
        v.literal("private"),
        v.literal("family_review"),
        v.literal("publish_candidate"),
        v.literal("public_source")
      )
    ),
    reviewStatus: v.optional(
      v.union(
        v.literal("unreviewed"),
        v.literal("reviewed"),
        v.literal("disputed"),
        v.literal("redacted"),
        v.literal("rejected")
      )
    ),
    aiUseAllowed: v.optional(v.boolean()),
    categoryBlocks: v.optional(
      v.array(
        v.object({
          category: v.union(
            v.literal("scope"),
            v.literal("place_summary"),
            v.literal("daily_life"),
            v.literal("institutions"),
            v.literal("migration_work_religion"),
            v.literal("evidence_limits"),
            v.literal("story_synthesis")
          ),
          summary: v.string(),
          sourcedClaims: v.array(
            v.object({
              text: v.string(),
              sourceRefs: v.array(v.string()),
              confidence: v.union(v.literal("high"), v.literal("medium"), v.literal("low")),
            })
          ),
          synthesisNotes: v.optional(v.string()),
        })
      )
    ),
    
    // Metadata
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_audit_recent", ["vaultOwnerId", "archivedAt", "browseOrderTime"])
    .index("by_owner_place_order", ["vaultOwnerId", "archivedAt", "placeId", "browseOrderTime"])
    .index("by_owner", ["vaultOwnerId"])
    .index("by_place", ["placeId"]),

  /**
   * RATE LIMITS (GEN-89-RL)
   *
   * Ephemeral per-vaultOwner request counters used to throttle expensive
   * external-AI calls (OpenRouter spend protection). This is a fixed-window
   * counter: each row holds the number of requests an owner made for a given
   * `action` within the window that begins at `windowStart` (epoch ms).
   *
   * IMPORTANT: these are NOT user vault content — they are throwaway counters.
   * Deliberately NOT part of OWNED_TABLES (convex/vaultMigration.ts) and the
   * owner index is intentionally named "by_owner_window" (NOT "by_owner") so the
   * owned-tables-parity check does not couple these counters to the vault
   * migration set.
   */
  rateLimits: defineTable({
    vaultOwnerId: v.string(),
    action: v.string(),               // logical bucket, e.g. "process"
    windowStart: v.number(),          // epoch ms at the start of the fixed window
    count: v.number(),                // requests recorded in this window
    updatedAt: v.number(),
  })
    // NOTE: not "by_owner" on purpose — see comment above.
    .index("by_owner_window", ["vaultOwnerId", "action", "windowStart"]),

  /**
   * API KEYS (agent platform)
   *
   * Owner-scoped credentials that let an external AI agent act AS one vault
   * owner without a Clerk browser session. The raw secret is shown ONCE at mint;
   * only its SHA-256 hash is stored. `keyId` is the public, loggable prefix.
   * Scopes (resource:action, see lib/auth/scopes.ts) decide what the key may
   * attempt; the existing domain gates still decide what succeeds.
   */
  apiKeys: defineTable({
    vaultOwnerId: v.string(),
    keyId: v.string(),                 // public prefix, e.g. "dts_live_<hex>"
    hashedSecret: v.string(),          // SHA-256(secret) hex; raw secret never stored
    label: v.string(),
    scopes: v.array(v.string()),
    tier: v.union(v.literal("trial"), v.literal("standard"), v.literal("trusted")),
    status: v.union(v.literal("active"), v.literal("revoked"), v.literal("suspended")),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    createdByUserId: v.optional(v.string()),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_keyId", ["keyId"]),

  /**
   * AGENT ACTIVITY (agent platform)
   *
   * Append-only per-call audit/feed for agent (and key-authenticated) requests.
   * Backs the future /usage endpoint and the human "watch what my agent is
   * doing" view. `detail` is short and masked — never raw vault content.
   */
  agentActivity: defineTable({
    vaultOwnerId: v.string(),
    requestId: v.string(),
    keyId: v.optional(v.string()),
    principalKind: v.union(v.literal("user"), v.literal("api_key"), v.literal("mcp")),
    route: v.string(),
    method: v.string(),
    scope: v.optional(v.string()),
    outcome: v.union(
      v.literal("ok"),
      v.literal("denied"),
      v.literal("rate_limited"),
      v.literal("error"),
    ),
    statusCode: v.number(),
    createdAt: v.number(),
    detail: v.optional(v.string()),
    reportedModel: v.optional(v.string()),
    // Which approved connection did this, so the connection centre can show a
    // person "what this AI has been doing" without a second activity table.
    grantId: v.optional(v.id("mcpGrants")),
    clientId: v.optional(v.string()),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_request", ["vaultOwnerId", "requestId"])
    .index("by_owner_grant", ["vaultOwnerId", "grantId"]),

  /**
   * MCP PRODUCT GRANTS
   *
   * The durable answer to "what did this person allow this AI to do?", which
   * OAuth identity alone cannot answer. Every `/mcp` request resolves one of
   * these; absent, pending, expired, denied, or revoked all fail closed.
   *
   * The owner is always server-derived from the verified OAuth subject. A
   * client never supplies an owner, a vault, or a grant selector.
   */
  mcpCarriedRestrictions: defineTable({
    vaultOwnerId: v.string(), ready: v.boolean(), revision: v.number(), policyVersion: v.optional(v.number()),
    entries: v.array(v.object({
      issuer: v.string(), sourceGrantId: v.id("mcpGrants"), sourceRevision: v.number(), lineageGrantId: v.id("mcpGrants"),
      withheld: v.array(v.string()), pausedAt: v.optional(v.number()), revoked: v.boolean(), pending: v.boolean(), endsAt: v.optional(v.number()),
      boundary: v.object({ kind: v.union(v.literal("whole_workspace"), v.literal("selected_people"), v.literal("queue_only")), personIds: v.optional(v.array(v.string())), queueItemIds: v.optional(v.array(v.string())) }),
    })),
    names: v.array(v.object({ issuer: v.string(), name: v.string(), grantId: v.id("mcpGrants") })),
    bootstrapPhase: v.optional(v.union(v.literal("scan"), v.literal("index"))),
    bootstrapCursor: v.optional(v.union(v.string(), v.null())), bootstrapClients: v.optional(v.string()), bootstrapIndex: v.optional(v.number()),
  }).index("by_owner", ["vaultOwnerId"]),
  mcpGrantHistory: defineTable({
    vaultOwnerId: v.string(), grantId: v.id("mcpGrants"),
    actor: v.union(v.literal("person"), v.literal("ai"), v.literal("system")),
    before: v.string(), after: v.string(), sentence: v.string(), at: v.number(),
    opId: v.string(), request: v.string(), revision: v.number(),
  }).index("by_owner", ["vaultOwnerId"]).index("by_grant", ["grantId"])
    .index("by_grant_op", ["grantId", "opId"]),
  mcpClientAliases: defineTable({
    vaultOwnerId: v.string(), issuer: v.string(), clientId: v.string(), grantId: v.id("mcpGrants"),
  }).index("by_owner", ["vaultOwnerId"]).index("by_owner_client_issuer", ["vaultOwnerId", "clientId", "issuer"]).index("by_grant", ["grantId"]),
  mcpGrants: defineTable({
    vaultOwnerId: v.string(),
    /** Verified from the access token, never from a request body. */
    clientId: v.string(),
    issuer: v.string(),
    /** What the person named this connection. */
    label: v.string(),
    /** What the client called itself. A label for the person, never authority. */
    observedClientName: v.optional(v.string()),
    clientProvenance: v.union(v.literal("cimd"), v.literal("dcr"), v.literal("manual")),
    clientMetadataUrl: v.optional(v.string()),
    /** Always a subset of the scope ceiling in lib/mcp/catalog.ts. */
    scopes: v.array(v.string()),
    scopeChoice: v.optional(v.union(v.literal("full"), v.literal("chosen"))),
    withheldScopes: v.optional(v.array(v.string())),
    startedAtFloor: v.optional(v.boolean()),
    ownAccess: v.optional(v.object({
      withheldScopes: v.array(v.string()),
      boundary: v.object({ kind: v.union(v.literal("whole_workspace"), v.literal("selected_people"), v.literal("queue_only")), personIds: v.optional(v.array(v.string())), queueItemIds: v.optional(v.array(v.string())) }),
      status: v.union(v.literal("active"), v.literal("revoked"), v.literal("denied")),
      pausedAt: v.optional(v.number()), expiresAt: v.optional(v.number()), revokedAt: v.optional(v.number()),
    })),
    inheritedRestrictions: v.optional(v.array(v.object({ sourceGrantId: v.id("mcpGrants"), sourceRevision: v.number() }))),
    authorityGrantId: v.optional(v.id("mcpGrants")),
    linkedByName: v.optional(v.boolean()),
    revision: v.optional(v.number()), pausedAt: v.optional(v.number()),
    limitedBy: v.optional(v.union(v.literal("person"), v.literal("ai"))),
    limitedAt: v.optional(v.number()),
    expiryChoice: v.optional(v.union(v.literal("none"), v.literal("chosen"))),
    boundary: v.object({
      kind: v.union(
        v.literal("whole_workspace"),
        v.literal("selected_people"),
        v.literal("queue_only"),
      ),
      personIds: v.optional(v.array(v.string())),
      queueItemIds: v.optional(v.array(v.string())),
    }),
    status: v.union(
      v.literal("pending"),
      v.literal("active"),
      v.literal("revoked"),
      v.literal("expired"),
      v.literal("denied"),
    ),
    requestedAt: v.number(),
    consentedAt: v.optional(v.number()),
    issuedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
    /** Owner list visibility only; never removes the durable refusal or limits. */
    hiddenAt: v.optional(v.number()),
    useCount: v.number(),
    lastToolName: v.optional(v.string()),
    /**
     * JSON string of exactly what the person was shown when they approved:
     * scope labels, boundary, expiry, and the never-lists. Kept verbatim so a
     * later catalog edit cannot rewrite history.
     */
    consentSnapshot: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_status", ["vaultOwnerId", "status"])
    .index("by_owner_client", ["vaultOwnerId", "clientId"])
    .index("by_owner_client_issuer", ["vaultOwnerId", "clientId", "issuer"]),

  /**
   * VALIDATED MCP CLIENT REGISTRATIONS
   *
   * Client ID Metadata Documents (preferred) and bounded DCR fallback records.
   * A row here means the document was fetched and passed strict validation; it
   * is never by itself a permission — that is always the grant above.
   */
  mcpClientRegistrations: defineTable({
    clientId: v.string(),
    metadataUrl: v.optional(v.string()),
    metadataHash: v.optional(v.string()),
    clientName: v.optional(v.string()),
    redirectUris: v.array(v.string()),
    tokenEndpointAuthMethod: v.optional(v.string()),
    provenance: v.union(v.literal("cimd"), v.literal("dcr"), v.literal("manual")),
    validatedAt: v.number(),
    lastFetchedAt: v.number(),
    /** Cache TTL boundary. After this the document is re-fetched, not trusted. */
    expiresAt: v.number(),
    status: v.union(v.literal("valid"), v.literal("rejected"), v.literal("stale")),
    rejectionReason: v.optional(v.string()),
  })
    .index("by_clientId", ["clientId"])
    .index("by_provenance_validated", ["provenance", "validatedAt"]),

  vaultInstructions: defineTable({
    vaultOwnerId: v.string(),
    homePersonFsId: v.optional(v.string()),
    instructionsMarkdown: v.string(),
    citationStyle: v.string(),
    priorityLines: v.array(v.string()),
    storyVoice: v.string(),
    updatedAt: v.number(),
  }).index("by_owner", ["vaultOwnerId"]),

  treeImports: defineTable({
    vaultOwnerId: v.string(),
    grantId: v.id("mcpGrants"),
    importKey: v.string(),
    nextBatchIndex: v.number(),
    cursor: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_key", ["vaultOwnerId", "importKey"]),

  treeImportBatches: defineTable({
    vaultOwnerId: v.string(),
    importId: v.id("treeImports"),
    batchIndex: v.number(),
    requestHash: v.string(),
    // Ordered outcomes only. The caller retains the input until acknowledgement.
    outcomes: v.array(v.object({
      status: v.union(v.literal("created"), v.literal("updated"), v.literal("linked"), v.literal("unchanged"), v.literal("kept"), v.literal("failed")),
      code: v.optional(v.string()),
      suggestions: v.optional(v.number()),
      recordId: v.optional(v.string()),
    })),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_import_batch", ["importId", "batchIndex"]),

  gedcomImports: defineTable({
    vaultOwnerId: v.string(),
    grantId: v.id("mcpGrants"),
    importKey: v.string(),
    state: v.union(v.literal("staging"), v.literal("importing"), v.literal("imported")),
    totalParts: v.number(),
    partHashes: v.optional(v.array(v.string())),
    fileKey: v.optional(v.string()),
    cleanupJobId: v.optional(v.id("_scheduled_functions")),
    admittedLimits: v.optional(v.object({
      enforcement: v.union(v.literal("off"), v.literal("warn"), v.literal("on")),
      maxItems: v.number(),
      maxBytes: v.number(),
    })),
    result: v.optional(v.object({
      version: v.string(),
      ignoredReferences: v.number(),
      shortenedFields: v.number(),
      added: v.object({ person: v.number(), relationship: v.number(), event: v.number(), source: v.number() }),
      skipped: v.number(),
      existing: v.number(),
    })),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_key", ["vaultOwnerId", "importKey"])
    .index("by_owner_grant_state", ["vaultOwnerId", "grantId", "state"]),

  gedcomUploadParts: defineTable({
    vaultOwnerId: v.string(),
    grantId: v.id("mcpGrants"),
    sessionId: v.id("gedcomImports"),
    importKey: v.string(),
    partIndex: v.number(),
    totalParts: v.number(),
    text: v.string(),
    textHash: v.string(),
    byteLength: v.number(),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_session", ["sessionId"])
    .index("by_session_part", ["sessionId", "partIndex"]),

  /**
   * MCP OPERATION RECEIPTS
   *
   * Replay-safe receipts for remote chosen-AI writes. The verified owner is
   * always injected by the MCP edge; callers never supply a vault owner.
   * Result JSON is intentionally bounded and contains only stable ids,
   * timestamps, and short summaries needed to resume a workflow.
   */
  mcpOperations: defineTable({
    vaultOwnerId: v.string(),
    operationId: v.string(),
    toolName: v.string(),
    requestHash: v.string(),
    resultJson: v.string(),
    clientId: v.string(),
    grantId: v.optional(v.id("mcpGrants")),
    personSaveGrantId: v.optional(v.id("mcpGrants")),
    createdAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_operation", ["vaultOwnerId", "operationId"]),

  /** Stable natural keys for records first created through MCP. */
  mcpRecordKeys: defineTable({
    vaultOwnerId: v.string(),
    recordType: v.union(
      v.literal("person"),
      v.literal("relationship"),
      v.literal("event"),
      v.literal("source"),
      v.literal("citation"),
      v.literal("source_fact"),
      v.literal("research_task"),
      v.literal("research_log"),
      v.literal("story"),
      v.literal("place"),
      v.literal("topic"),
      v.literal("connection"),
      v.literal("source_content"),
      v.literal("persona"),
    ),
    recordKey: v.string(),
    recordId: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_type_key", ["vaultOwnerId", "recordType", "recordKey"]),

  /**
   * Guarded-rollout telemetry for calls that shadow mode would deny.
   *
   * Keep this deliberately sparse: no tokens, arguments, ancestor ids, story
   * content, or free-form errors. The caller is the verified Clerk subject (or
   * the literal <anonymous>) so an operator can distinguish a legitimate
   * integration mismatch from an unauthenticated probe before enforcement.
   */
  trustBoundaryShadowLog: defineTable({
    functionName: v.string(),
    caller: v.string(),
    callerKind: v.union(v.literal("anonymous"), v.literal("authenticated")),
    reason: v.string(),
    timestamp: v.number(),
  })
    .index("by_timestamp", ["timestamp"])
    .index("by_function_timestamp", ["functionName", "timestamp"])
    .index("by_reason_timestamp", ["reason", "timestamp"])
    .index("by_caller_timestamp", ["caller", "timestamp"]),

  /**
   * ADMIN DAILY ROLLUPS (Admin Command Center, read-only admin)
   *
   * Pre-summed numbers, one row per metric, day and optional subject (a tool,
   * a client, a record type or an account id). Written only by the internal
   * rollup in convex/adminRollups.ts from existing counters and time-ranged
   * operational rows; read only by guarded admin queries in
   * convex/adminCommandCenter.ts. `day` is a UTC day "YYYY-MM-DD" or an hour
   * "YYYY-MM-DDTHH". Never holds anything a person wrote. Additive table.
   */
  adminDaily: defineTable({
    day: v.string(),
    metric: v.string(),
    value: v.number(),
    subject: v.optional(v.string()),
    detail: v.optional(v.record(v.string(), v.number())),
  })
    .index("by_metric_day", ["metric", "day"])
    .index("by_metric_day_subject", ["metric", "day", "subject"]),

  /**
   * PRIVATE SEARCH COVERAGE LEDGER (F2a — Strictly Additive)
   *
   * Owner-scoped private tables enabling cross-AI search reuse, partial-scan
   * resumption, and atomic lease coordination without duplicating work.
   * Existing `researchLog` rows and indexes remain 100% untouched.
   */
  researchLines: defineTable({
    vaultOwnerId: v.string(),
    label: v.string(),
    rootPersonId: v.optional(v.id("persons")),
    relationshipPath: v.optional(v.string()),
    membershipRevision: v.number(),
    memberCount: v.number(),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_root", ["vaultOwnerId", "rootPersonId"]),

  lineMembers: defineTable({
    vaultOwnerId: v.string(),
    lineId: v.id("researchLines"),
    membershipRevision: v.number(),
    personId: v.id("persons"),
    relationshipPath: v.optional(v.string()),
    addedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_line_revision", ["vaultOwnerId", "lineId", "membershipRevision"])
    .index("by_owner_person", ["vaultOwnerId", "personId"]),

  searchAttempts: defineTable({
    vaultOwnerId: v.string(),
    fingerprint: v.string(),
    fingerprintVersion: v.string(),
    subjectKind: v.union(v.literal("person"), v.literal("line")),
    personId: v.optional(v.id("persons")),
    lineId: v.optional(v.id("researchLines")),
    membershipRevision: v.optional(v.number()),
    coveredPersonIds: v.array(v.id("persons")),
    taskId: v.optional(v.id("researchTasks")),
    findingId: v.optional(v.id("researchLog")),
    question: v.string(),
    site: v.string(),
    archive: v.optional(v.string()),
    collectionId: v.optional(v.string()),
    catalogId: v.optional(v.string()),
    title: v.optional(v.string()),
    author: v.optional(v.string()),
    edition: v.optional(v.string()),
    publicationYear: v.optional(v.number()),
    volume: v.optional(v.string()),
    shelfmark: v.optional(v.string()),
    canonicalUrl: v.optional(v.string()),
    sourceStability: v.union(v.literal("mutable_index"), v.literal("fixed_edition")),
    rangeKind: v.optional(v.union(v.literal("pages"), v.literal("images"), v.literal("results"), v.literal("entries"))),
    rangeStart: v.optional(v.number()),
    rangeEnd: v.optional(v.number()),
    rangeTotal: v.optional(v.number()),
    query: v.optional(v.string()),
    variants: v.optional(v.array(v.string())),
    filters: v.optional(v.record(v.string(), v.string())),
    place: v.optional(v.string()),
    eventYearFrom: v.optional(v.number()),
    eventYearTo: v.optional(v.number()),
    searchMethod: v.union(
      v.literal("index_query"),
      v.literal("image_browse"),
      v.literal("catalog_lookup"),
      v.literal("full_text"),
      v.literal("book_scan"),
      v.literal("archive_request"),
      v.literal("other"),
    ),
    indexVersion: v.optional(v.string()),
    searchedAt: v.string(),
    searchedAtMs: v.number(),
    timezoneOffset: v.string(),
    serverReceivedAt: v.number(),
    actorKind: v.union(v.literal("user"), v.literal("chosen_ai"), v.literal("first_party_ai"), v.literal("system")),
    actorId: v.string(),
    clientId: v.optional(v.string()),
    grantId: v.optional(v.id("mcpGrants")),
    operationId: v.string(),
    modelHint: v.optional(v.string()),
    outcome: v.union(
      v.literal("found"),
      v.literal("not_found"),
      v.literal("partial"),
      v.literal("paywalled"),
      v.literal("unavailable"),
      v.literal("error"),
    ),
    inspectedCount: v.optional(v.number()),
    inspectedStart: v.optional(v.number()),
    inspectedEnd: v.optional(v.number()),
    completeness: v.union(v.literal("complete"), v.literal("partial"), v.literal("unknown")),
    nextPage: v.optional(v.number()),
    summary: v.string(),
    supportingSourceIds: v.optional(v.array(v.id("sources"))),
    supportingCitationIds: v.optional(v.array(v.id("citations"))),
    contradictions: v.optional(v.array(v.string())),
    coverageConfidence: v.number(),
    coverageConfidenceBasis: v.string(),
    matchConfidence: v.optional(v.number()),
    matchConfidenceBasis: v.optional(v.string()),
    retryAfter: v.optional(v.string()),
    retryReason: v.optional(v.string()),
    repeatReason: v.optional(v.string()),
    supersededAttemptId: v.optional(v.id("searchAttempts")),
    restrictedDetails: v.optional(v.boolean()),
    privateThirdPartyNames: v.optional(v.array(v.string())),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_fingerprint_searched", ["vaultOwnerId", "fingerprint", "searchedAtMs"])
    .index("by_owner_line_searched", ["vaultOwnerId", "lineId", "searchedAtMs"])
    .index("by_owner_line_site_searched", ["vaultOwnerId", "lineId", "site", "searchedAtMs"])
    .index("by_owner_line_outcome_searched", ["vaultOwnerId", "lineId", "outcome", "searchedAtMs"])
    .index("by_owner_line_site_outcome_searched", ["vaultOwnerId", "lineId", "site", "outcome", "searchedAtMs"])
    .index("by_owner_site_searched", ["vaultOwnerId", "site", "searchedAtMs"])
    .index("by_owner_outcome_searched", ["vaultOwnerId", "outcome", "searchedAtMs"])
    .index("by_owner_site_outcome_searched", ["vaultOwnerId", "site", "outcome", "searchedAtMs"])
    .index("by_owner_searched", ["vaultOwnerId", "searchedAtMs"])
    .index("by_owner_finding", ["vaultOwnerId", "findingId"])
    .index("by_owner_operation", ["vaultOwnerId", "operationId"]),

  attemptSubjects: defineTable({
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    attemptId: v.id("searchAttempts"),
    lineId: v.optional(v.id("researchLines")),
    coveredPersonIds: v.optional(v.array(v.id("persons"))),
    isMultiPerson: v.optional(v.boolean()),
    question: v.optional(v.string()),
    site: v.string(),
    outcome: v.union(
      v.literal("found"),
      v.literal("not_found"),
      v.literal("partial"),
      v.literal("paywalled"),
      v.literal("unavailable"),
      v.literal("error"),
    ),
    fingerprint: v.string(),
    searchedAtMs: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_person_searched", ["vaultOwnerId", "personId", "searchedAtMs"])
    .index("by_owner_person_site_searched", ["vaultOwnerId", "personId", "site", "searchedAtMs"])
    .index("by_owner_person_outcome_searched", ["vaultOwnerId", "personId", "outcome", "searchedAtMs"])
    .index("by_owner_person_site_outcome_searched", ["vaultOwnerId", "personId", "site", "outcome", "searchedAtMs"])
    .index("by_owner_person_multi_searched", ["vaultOwnerId", "personId", "isMultiPerson", "searchedAtMs"])
    .index("by_attempt", ["attemptId"]),

  searchReservations: defineTable({
    vaultOwnerId: v.string(),
    fingerprint: v.string(),
    fingerprintVersion: v.string(),
    revision: v.number(),
    status: v.union(v.literal("active"), v.literal("completed"), v.literal("expired_incomplete"), v.literal("released")),
    leaseId: v.optional(v.string()),
    leaseOwnerClientId: v.optional(v.string()),
    leaseGrantId: v.optional(v.id("mcpGrants")),
    leaseOperationId: v.optional(v.string()),
    leaseAcquiredAt: v.optional(v.number()),
    leaseExpiresAt: v.optional(v.number()),
    repeatReason: v.optional(v.string()),
    subjectKind: v.union(v.literal("person"), v.literal("line")),
    personId: v.optional(v.id("persons")),
    lineId: v.optional(v.id("researchLines")),
    membershipRevision: v.optional(v.number()),
    coveredPersonIds: v.array(v.id("persons")),
    site: v.string(),
    question: v.string(),
    sourceStability: v.union(v.literal("mutable_index"), v.literal("fixed_edition")),
    latestAttemptId: v.optional(v.id("searchAttempts")),
    latestOutcome: v.optional(
      v.union(
        v.literal("found"),
        v.literal("not_found"),
        v.literal("partial"),
        v.literal("paywalled"),
        v.literal("unavailable"),
        v.literal("error"),
      ),
    ),
    latestCompleteness: v.optional(v.union(v.literal("complete"), v.literal("partial"), v.literal("unknown"))),
    latestSourceStability: v.optional(v.union(v.literal("mutable_index"), v.literal("fixed_edition"))),
    latestNextPage: v.optional(v.number()),
    latestInspectedEnd: v.optional(v.number()),
    latestRangeEnd: v.optional(v.number()),
    latestRangeTotal: v.optional(v.number()),
    latestSearchedAt: v.optional(v.string()),
    latestSearchedAtMs: v.optional(v.number()),
    latestCoverageConfidence: v.optional(v.number()),
    latestRetryAfter: v.optional(v.string()),
    latestRetryReason: v.optional(v.string()),
    latestRestrictedDetails: v.optional(v.boolean()),
    expiredLeaseCount: v.optional(v.number()),
    lastExpiredAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_fingerprint", ["vaultOwnerId", "fingerprint"])
    .index("by_owner_fingerprint_searched", ["vaultOwnerId", "fingerprint", "latestSearchedAtMs"])
    .index("by_owner_line_searched", ["vaultOwnerId", "lineId", "latestSearchedAtMs"])
    .index("by_owner_site_outcome_searched", ["vaultOwnerId", "site", "latestOutcome", "latestSearchedAtMs"]),

  /**
   * Indexed exact counters for searchCoverage pagination (machinery; derived
   * atomically inside recordSearch and legacy negativeSearch backfill).
   */
  searchCoverageCounters: defineTable({
    vaultOwnerId: v.string(),
    bucketKey: v.string(),
    count: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["vaultOwnerId"])
    .index("by_owner_bucket", ["vaultOwnerId", "bucketKey"]),
});
