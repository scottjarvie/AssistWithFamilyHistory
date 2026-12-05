# Convex Trust-Boundary Inventory

Last verified: 2026-07-12. **Counts and tables below are from that date.** The
current registered list (name, kind and visibility of every function, plus
HTTP routes) is pinned in
`convex/__snapshots__/backendContract.test.ts.snap`; on 2026-11-24 it held
3 public queries, 68 public mutations and 50 public actions. Use it, not this
table, as the source of truth. See also the
[backend name map](../../convex/README.md#name-map).

The check:trust-boundary contract inventories the public surface and fails when
a tenant-private function omits the shared guard.

## Registration totals

| Classification | Count |
| --- | ---: |
| Anonymous public queries | 3 |
| Always-enforced superadmin query | 1 |
| Tenant-gated public mutations | 39 |
| Tenant-gated public actions | 30 |
| Internal queries | 57 |
| Internal mutations | 34 |
| Total registered functions | 164 |

Protected reads are actions because a Convex query is read-only: in shadow the
action can persist a refusal through an internal mutation before it throws.
Since 2026-11-24 the refusal happens in both modes.

## Function inventory

| Module | Anonymous or control-plane queries | Tenant-gated public functions | Backend-only functions |
| --- | --- | --- | --- |
| apiKeys | — | mintKey, revokeKey, setKeyStatus, listKeys | listKeysInternal |
| citations | — | create, get, getForSource, getForTarget, list, linkToTarget, unlinkFromTarget | getInternal, getForSourceInternal, getForTargetInternal, listInternal, update, remove |
| documents | — | upsertDocument, getDocumentsByPerson, getDocument, list | getDocumentsByPersonInternal, getDocumentInternal, listInternal |
| events | — | — | create, get, list, getForPerson, linkPerson, unlinkPerson, update, remove |
| helpers | — | — | createPersonWithBirth, createCoupleWithMarriage, createParentChildRelationship, addChildToCouple, removeParentChildRelationship, createHierarchicalPlace, createCitation, linkCitation, initializeFamilySearchSync, recordSyncChange |
| importRuns | — | record, listRecent, getByCaptureId, attachArtifactPaths | listRecentInternal, getByCaptureIdInternal |
| media | — | — | create, get, getByFsUrl, list, listForPerson |
| personEvents | — | — | create, getByPerson, getByEvent, remove |
| persons | — | — | create, get, getByFsId, list, search, update, updateBirth, updateDeath, remove, getParents, getChildren, getSpouses, getFamilySummary |
| places | — | upsert, getByFsId, list | getByFsIdInternal, listInternal |
| rateLimits | — | checkAndIncrementRateLimit | — |
| relationships | — | — | createCouple, createParentChild, get, listCouples, listParentChild, getCouplesForPerson, getChildrenForParent, getParentsForChild, updateFacts, updateRelationType, remove, getFamilyTree |
| researchLog | — | upsert, listForEntity | listForEntityInternal |
| researchTasks | — | claimResearchTask, advanceResearchTask, listResearchTasks | listResearchTasksInternal |
| sources | — | — | create, get, getByFsId, list, update, remove |
| trustBoundary | getShadowLogSummary, exact configured superadmin subject | — | recordShadowDenial |
| vault | getPublishedStory and getPublishedStoryByIdentifier return redacted published story DTOs. listIndexableStorySlugs returns canonical slugs for published stories that opt into search indexing. | — | getPeopleExplorer, getPersonWorkspace, getStoriesIndex, getStoryReview, getPersonResearchChecks, getProvisionalRelatives, getOperationsQueue, getOperationsSummary, getVaultAudit, getContextCoverage, getStoryReadinessCandidates, getPlacesExplorer, getPlaceWorkspace, getDashboardSummary, getResearchOverview, getContextPack |
| vaultMigration | — | migrateGuestVault | — |
| vaultMutations | — | upsertPerson, upsertSource, upsertCitation, upsertEvent, upsertPersonEvent, upsertRelationship, upsertMedia, upsertSourceFact, reviewMedia, upsertContextItemForPerson, ensureResearchTask, upsertStoryDraft, updateStoryStatus, updateStoryDraft, backfillStoryPublicSlugs, assignStoryReviewer, recordStoryReviewEvent, upsertHistoricalContext, upsertProvisionalRelative, upsertResearchCheck, bulkRefreshResearchChecks, createResearchTask, promoteProvisionalRelative, mergeProvisionalRelative | — |
| vaultReads | — | getPeopleExplorerPage, getPersonWorkspace, getStoriesIndex, getStoryReview, getPersonResearchChecks, getProvisionalRelatives, getOperationsQueue, getOperationsSummary, getVaultAudit, getContextCoverage, getStoryReadinessPage, getPlacesExplorer, getPlaceWorkspace, getDashboardSummary, getResearchOverview, getContextPack | — |

There is no standalone anonymous person query. The only anonymous person
projection is the allowlisted, redacted person summary embedded in a published
story response.
