/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as adminCommandCenter from "../adminCommandCenter.js";
import type * as adminRollups from "../adminRollups.js";
import type * as apiKeys from "../apiKeys.js";
import type * as atlasReads from "../atlasReads.js";
import type * as auditMaintenance from "../auditMaintenance.js";
import type * as auditPages from "../auditPages.js";
import type * as browserMediaControl from "../browserMediaControl.js";
import type * as browserMediaUpload from "../browserMediaUpload.js";
import type * as citations from "../citations.js";
import type * as contextPackBuilder from "../contextPackBuilder.js";
import type * as crons from "../crons.js";
import type * as dashboard from "../dashboard.js";
import type * as documents from "../documents.js";
import type * as events from "../events.js";
import type * as gedcomImport from "../gedcomImport.js";
import type * as helpers from "../helpers.js";
import type * as http from "../http.js";
import type * as httpRoutes_clerkWebhook from "../httpRoutes/clerkWebhook.js";
import type * as httpRoutes_evidenceDelivery from "../httpRoutes/evidenceDelivery.js";
import type * as httpRoutes_evidenceOriginal from "../httpRoutes/evidenceOriginal.js";
import type * as httpRoutes_evidenceUpload from "../httpRoutes/evidenceUpload.js";
import type * as httpRoutes_mcp from "../httpRoutes/mcp.js";
import type * as importRuns from "../importRuns.js";
import type * as lib_adminCommandCenter_contract from "../lib/adminCommandCenter/contract.js";
import type * as lib_adminCommandCenter_convexGuard from "../lib/adminCommandCenter/convexGuard.js";
import type * as lib_adminGuard from "../lib/adminGuard.js";
import type * as lib_convexMediaStorage from "../lib/convexMediaStorage.js";
import type * as lib_evidenceDecisionQueue from "../lib/evidenceDecisionQueue.js";
import type * as lib_evidenceDecisions from "../lib/evidenceDecisions.js";
import type * as lib_evidenceStorageFields from "../lib/evidenceStorageFields.js";
import type * as lib_feedbackKit_contract from "../lib/feedbackKit/contract.js";
import type * as lib_feedbackKit_feedbackMcp from "../lib/feedbackKit/feedbackMcp.js";
import type * as lib_lookupRecords from "../lib/lookupRecords.js";
import type * as lib_mcpConnector_contract from "../lib/mcpConnector/contract.js";
import type * as lib_mcpConnector_mediaRead from "../lib/mcpConnector/mediaRead.js";
import type * as lib_media_audio from "../lib/media/audio.js";
import type * as lib_media_orphanSweeper from "../lib/media/orphanSweeper.js";
import type * as lib_media_renditions from "../lib/media/renditions.js";
import type * as lib_media_uploadContract from "../lib/media/uploadContract.js";
import type * as lib_mediaFootprint from "../lib/mediaFootprint.js";
import type * as lib_personStorageFields from "../lib/personStorageFields.js";
import type * as lib_placeReferenceUpstreams from "../lib/placeReferenceUpstreams.js";
import type * as lib_proPassAccess from "../lib/proPassAccess.js";
import type * as lib_queue2Kit_contract from "../lib/queue2Kit/contract.js";
import type * as lib_queue2Kit_projection from "../lib/queue2Kit/projection.js";
import type * as lib_queue2Kit_watch from "../lib/queue2Kit/watch.js";
import type * as lib_sharedPoolRefs from "../lib/sharedPoolRefs.js";
import type * as lib_sourceIdentity from "../lib/sourceIdentity.js";
import type * as lib_storageManagement from "../lib/storageManagement.js";
import type * as lib_treeHarvest from "../lib/treeHarvest.js";
import type * as lib_usageLimits_core from "../lib/usageLimits/core.js";
import type * as lib_usageLimits_index from "../lib/usageLimits/index.js";
import type * as lib_usageLimits_proGates from "../lib/usageLimits/proGates.js";
import type * as lib_usageLimits_proPassAdmin from "../lib/usageLimits/proPassAdmin.js";
import type * as lib_usageLimits_proPassConvex from "../lib/usageLimits/proPassConvex.js";
import type * as lib_usageLimits_proPasses from "../lib/usageLimits/proPasses.js";
import type * as lib_validators from "../lib/validators.js";
import type * as lib_vaultSnapshot from "../lib/vaultSnapshot.js";
import type * as lib_vaultWrites_evidence from "../lib/vaultWrites/evidence.js";
import type * as listCounters from "../listCounters.js";
import type * as listOrders from "../listOrders.js";
import type * as listReads from "../listReads.js";
import type * as mcpAcceptanceFixture from "../mcpAcceptanceFixture.js";
import type * as mcpClientTrust from "../mcpClientTrust.js";
import type * as mcpEvidence from "../mcpEvidence.js";
import type * as mcpFamilyHistory from "../mcpFamilyHistory.js";
import type * as mcpGrants from "../mcpGrants.js";
import type * as media from "../media.js";
import type * as mediaEvidenceControl from "../mediaEvidenceControl.js";
import type * as mediaEvidenceStorage from "../mediaEvidenceStorage.js";
import type * as peopleExplorer from "../peopleExplorer.js";
import type * as peopleRecords from "../peopleRecords.js";
import type * as personEvents from "../personEvents.js";
import type * as personHistory from "../personHistory.js";
import type * as personScoreModel from "../personScoreModel.js";
import type * as personScores from "../personScores.js";
import type * as personStorage from "../personStorage.js";
import type * as persons from "../persons.js";
import type * as placeCounts from "../placeCounts.js";
import type * as placePages from "../placePages.js";
import type * as placeReference from "../placeReference.js";
import type * as places from "../places.js";
import type * as proPasses from "../proPasses.js";
import type * as queue from "../queue.js";
import type * as queueList from "../queueList.js";
import type * as queuePulse from "../queuePulse.js";
import type * as queuePulseProjection from "../queuePulseProjection.js";
import type * as rateLimits from "../rateLimits.js";
import type * as relationships from "../relationships.js";
import type * as researchLog from "../researchLog.js";
import type * as researchPages from "../researchPages.js";
import type * as researchTasks from "../researchTasks.js";
import type * as searchBackfill from "../searchBackfill.js";
import type * as searchCoverage from "../searchCoverage.js";
import type * as searchRows from "../searchRows.js";
import type * as searchServer from "../searchServer.js";
import type * as searchWrites from "../searchWrites.js";
import type * as sharedPool from "../sharedPool.js";
import type * as sources from "../sources.js";
import type * as storageCheck from "../storageCheck.js";
import type * as storageCleanup from "../storageCleanup.js";
import type * as storageCleanupData from "../storageCleanupData.js";
import type * as storyFacts from "../storyFacts.js";
import type * as storyList from "../storyList.js";
import type * as treeImport from "../treeImport.js";
import type * as trustBoundary from "../trustBoundary.js";
import type * as usageLimits from "../usageLimits.js";
import type * as usageLimitsSchema from "../usageLimitsSchema.js";
import type * as usageRecount from "../usageRecount.js";
import type * as vault from "../vault.js";
import type * as vaultCore from "../vaultCore.js";
import type * as vaultCounts from "../vaultCounts.js";
import type * as vaultMigration from "../vaultMigration.js";
import type * as vaultMutations from "../vaultMutations.js";
import type * as vaultReads from "../vaultReads.js";
import type * as yourData from "../yourData.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  adminCommandCenter: typeof adminCommandCenter;
  adminRollups: typeof adminRollups;
  apiKeys: typeof apiKeys;
  atlasReads: typeof atlasReads;
  auditMaintenance: typeof auditMaintenance;
  auditPages: typeof auditPages;
  browserMediaControl: typeof browserMediaControl;
  browserMediaUpload: typeof browserMediaUpload;
  citations: typeof citations;
  contextPackBuilder: typeof contextPackBuilder;
  crons: typeof crons;
  dashboard: typeof dashboard;
  documents: typeof documents;
  events: typeof events;
  gedcomImport: typeof gedcomImport;
  helpers: typeof helpers;
  http: typeof http;
  "httpRoutes/clerkWebhook": typeof httpRoutes_clerkWebhook;
  "httpRoutes/evidenceDelivery": typeof httpRoutes_evidenceDelivery;
  "httpRoutes/evidenceOriginal": typeof httpRoutes_evidenceOriginal;
  "httpRoutes/evidenceUpload": typeof httpRoutes_evidenceUpload;
  "httpRoutes/mcp": typeof httpRoutes_mcp;
  importRuns: typeof importRuns;
  "lib/adminCommandCenter/contract": typeof lib_adminCommandCenter_contract;
  "lib/adminCommandCenter/convexGuard": typeof lib_adminCommandCenter_convexGuard;
  "lib/adminGuard": typeof lib_adminGuard;
  "lib/convexMediaStorage": typeof lib_convexMediaStorage;
  "lib/evidenceDecisionQueue": typeof lib_evidenceDecisionQueue;
  "lib/evidenceDecisions": typeof lib_evidenceDecisions;
  "lib/evidenceStorageFields": typeof lib_evidenceStorageFields;
  "lib/feedbackKit/contract": typeof lib_feedbackKit_contract;
  "lib/feedbackKit/feedbackMcp": typeof lib_feedbackKit_feedbackMcp;
  "lib/lookupRecords": typeof lib_lookupRecords;
  "lib/mcpConnector/contract": typeof lib_mcpConnector_contract;
  "lib/mcpConnector/mediaRead": typeof lib_mcpConnector_mediaRead;
  "lib/media/audio": typeof lib_media_audio;
  "lib/media/orphanSweeper": typeof lib_media_orphanSweeper;
  "lib/media/renditions": typeof lib_media_renditions;
  "lib/media/uploadContract": typeof lib_media_uploadContract;
  "lib/mediaFootprint": typeof lib_mediaFootprint;
  "lib/personStorageFields": typeof lib_personStorageFields;
  "lib/placeReferenceUpstreams": typeof lib_placeReferenceUpstreams;
  "lib/proPassAccess": typeof lib_proPassAccess;
  "lib/queue2Kit/contract": typeof lib_queue2Kit_contract;
  "lib/queue2Kit/projection": typeof lib_queue2Kit_projection;
  "lib/queue2Kit/watch": typeof lib_queue2Kit_watch;
  "lib/sharedPoolRefs": typeof lib_sharedPoolRefs;
  "lib/sourceIdentity": typeof lib_sourceIdentity;
  "lib/storageManagement": typeof lib_storageManagement;
  "lib/treeHarvest": typeof lib_treeHarvest;
  "lib/usageLimits/core": typeof lib_usageLimits_core;
  "lib/usageLimits/index": typeof lib_usageLimits_index;
  "lib/usageLimits/proGates": typeof lib_usageLimits_proGates;
  "lib/usageLimits/proPassAdmin": typeof lib_usageLimits_proPassAdmin;
  "lib/usageLimits/proPassConvex": typeof lib_usageLimits_proPassConvex;
  "lib/usageLimits/proPasses": typeof lib_usageLimits_proPasses;
  "lib/validators": typeof lib_validators;
  "lib/vaultSnapshot": typeof lib_vaultSnapshot;
  "lib/vaultWrites/evidence": typeof lib_vaultWrites_evidence;
  listCounters: typeof listCounters;
  listOrders: typeof listOrders;
  listReads: typeof listReads;
  mcpAcceptanceFixture: typeof mcpAcceptanceFixture;
  mcpClientTrust: typeof mcpClientTrust;
  mcpEvidence: typeof mcpEvidence;
  mcpFamilyHistory: typeof mcpFamilyHistory;
  mcpGrants: typeof mcpGrants;
  media: typeof media;
  mediaEvidenceControl: typeof mediaEvidenceControl;
  mediaEvidenceStorage: typeof mediaEvidenceStorage;
  peopleExplorer: typeof peopleExplorer;
  peopleRecords: typeof peopleRecords;
  personEvents: typeof personEvents;
  personHistory: typeof personHistory;
  personScoreModel: typeof personScoreModel;
  personScores: typeof personScores;
  personStorage: typeof personStorage;
  persons: typeof persons;
  placeCounts: typeof placeCounts;
  placePages: typeof placePages;
  placeReference: typeof placeReference;
  places: typeof places;
  proPasses: typeof proPasses;
  queue: typeof queue;
  queueList: typeof queueList;
  queuePulse: typeof queuePulse;
  queuePulseProjection: typeof queuePulseProjection;
  rateLimits: typeof rateLimits;
  relationships: typeof relationships;
  researchLog: typeof researchLog;
  researchPages: typeof researchPages;
  researchTasks: typeof researchTasks;
  searchBackfill: typeof searchBackfill;
  searchCoverage: typeof searchCoverage;
  searchRows: typeof searchRows;
  searchServer: typeof searchServer;
  searchWrites: typeof searchWrites;
  sharedPool: typeof sharedPool;
  sources: typeof sources;
  storageCheck: typeof storageCheck;
  storageCleanup: typeof storageCleanup;
  storageCleanupData: typeof storageCleanupData;
  storyFacts: typeof storyFacts;
  storyList: typeof storyList;
  treeImport: typeof treeImport;
  trustBoundary: typeof trustBoundary;
  usageLimits: typeof usageLimits;
  usageLimitsSchema: typeof usageLimitsSchema;
  usageRecount: typeof usageRecount;
  vault: typeof vault;
  vaultCore: typeof vaultCore;
  vaultCounts: typeof vaultCounts;
  vaultMigration: typeof vaultMigration;
  vaultMutations: typeof vaultMutations;
  vaultReads: typeof vaultReads;
  yourData: typeof yourData;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
