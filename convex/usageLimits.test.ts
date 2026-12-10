import { afterEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import { reserveOperation, commitOperation, releaseOperation, addCopies, removeStoredBytes, limitsFor } from "./usageLimits";
import { ADMIN_UNBOUNDED_BYTES } from "./lib/usageLimits/proGates";
import { DEFAULT_PLAN_STORED_BYTES, PRO_PLAN_STORED_BYTES_PRESETS } from "./lib/usageLimits/core";
const modules=import.meta.glob("./**/*.ts");
afterEach(()=>vi.unstubAllEnvs());
const setup=()=>convexTest(schema,modules);
test("the core default and standard preset give Free 1 GB and Pro 50 GB", () => {
  const standard = { free: 1_000_000_000, pro: 50_000_000_000 };
  expect(DEFAULT_PLAN_STORED_BYTES).toEqual(standard);
  expect(PRO_PLAN_STORED_BYTES_PRESETS.standard).toEqual(standard);
});

test("administrators get Pro and bypass the Pro storage cap by default", async () => {
  vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", "synthetic-admin");
  const t = setup();
  await t.run(async ctx => {
    expect(await limitsFor(ctx, "synthetic")).toMatchObject({
      plan: "free", limits: { storedBytesPerUser: 1_000_000_000 },
    });
    expect(await limitsFor(ctx, "synthetic-admin")).toMatchObject({
      plan: "pro", limits: { storedBytesPerUser: ADMIN_UNBOUNDED_BYTES },
    });
  });
});

test("stored site caps and owner overrides still take precedence", async () => {
  vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", "synthetic-admin");
  const t = setup();
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", {
      key: "site", planStoredBytes: { free: 20, pro: 40, admin: 60 },
      enforcement: "on", updatedAt: 0, updatedBy: "synthetic-admin",
    });
    expect(await limitsFor(ctx, "synthetic")).toMatchObject({
      enforcement: "on", limits: { storedBytesPerUser: 20 },
    });
    expect((await limitsFor(ctx, "synthetic-admin")).limits.storedBytesPerUser).toBe(60);
    await ctx.db.insert("usageLimitOverrides", {
      ownerId: "synthetic-admin", storedBytesPerUser: 10,
      reason: "Synthetic fixture", updatedAt: 0, updatedBy: "synthetic-admin",
    });
    expect((await limitsFor(ctx, "synthetic-admin")).limits.storedBytesPerUser).toBe(10);
  });
});
test("reserve retry, real-size commit, copies and confirmed removal",async()=>{const t=setup();await t.run(async ctx=>{await reserveOperation(ctx,"synthetic","operation",10,"web","web");await reserveOperation(ctx,"synthetic","operation",10,"web","web");expect((await counterNumbers(ctx,"synthetic")).usedBytes).toBe(10);await commitOperation(ctx,"synthetic","operation",12);await addCopies(ctx,"synthetic",7);expect((await counterNumbers(ctx,"synthetic")).usedBytes).toBe(19);await removeStoredBytes(ctx,"synthetic",19);expect((await counterNumbers(ctx,"synthetic")).usedBytes).toBe(0);});});
test("on refuses with remaining; same operation succeeds after room made",async()=>{const t=setup();await t.run(async ctx=>{await ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:20},enforcement:"on",backfillCompletedAt:1,updatedBy:"synthetic-admin",updatedAt:0});await reserveOperation(ctx,"synthetic","first",20,"web","web");await commitOperation(ctx,"synthetic","first",20);});await expect(t.run(ctx=>reserveOperation(ctx,"synthetic","second",1,"mcp","image"))).rejects.toMatchObject({data:{usage:{code:"USAGE_LIMIT_REACHED"}}});await t.run(async ctx=>{await removeStoredBytes(ctx,"synthetic",20);await reserveOperation(ctx,"synthetic","second",1,"mcp","image");});});
test("finish larger size rechecked atomically; release idempotent",async()=>{const t=setup();await t.run(async ctx=>{await ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:20},enforcement:"on",backfillCompletedAt:1,updatedBy:"synthetic-admin",updatedAt:0});await reserveOperation(ctx,"synthetic","operation",10,"web","web");});await expect(t.run(ctx=>commitOperation(ctx,"synthetic","operation",21))).rejects.toMatchObject({data:{usage:{code:"USAGE_LIMIT_REACHED"}}});await t.run(async ctx=>{await releaseOperation(ctx,"synthetic","operation");await releaseOperation(ctx,"synthetic","operation");expect((await counterNumbers(ctx,"synthetic")).usedBytes).toBe(0);});});
test("paged recount counts stored media past one page, dry run writes nothing",async()=>{const t=setup();await t.run(async ctx=>{for(let i=0;i<205;i++)await ctx.db.insert("media",{vaultOwnerId:"synthetic",title:"Invented scan",type:"document",personIds:[],sizeBytes:5,storageId:await ctx.storage.store(new Blob(["12345"])),createdAt:0,updatedAt:0});});let cursor:string|null=null,total=0,pages=0;do{const page=await t.query(internal.usageLimits.dryRunPage,{ownerId:"synthetic",table:"media",cursor});total+=page.bytes;pages++;cursor=page.isDone?null:page.cursor;}while(cursor);expect(pages).toBeGreaterThan(1);expect(total).toBe(1025);for(let n=0;n<5;n++){const r=await t.mutation(internal.usageLimits.recomputeStep,{ownerId:"synthetic"});if(r.done)break;}expect((await t.run(ctx=>counterNumbers(ctx,"synthetic"))).storedBytes).toBe(1025);});
test("warn and unknown historical owners never refuse",async()=>{const t=setup();await t.run(async ctx=>{await ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:1},enforcement:"on",updatedBy:"synthetic-admin",updatedAt:0});await ctx.db.insert("media",{vaultOwnerId:"synthetic",title:"Invented reference",type:"document",personIds:[],createdAt:0,updatedAt:0});await reserveOperation(ctx,"synthetic","operation",2,"mcp","image");expect((await counterNumbers(ctx,"synthetic")).ready).toBe(false);});});
test("expiry sweep returns held bytes",async()=>{const t=setup();await t.run(async ctx=>{const r=await reserveOperation(ctx,"synthetic","expired",3,"web","web");await ctx.db.patch(r._id,{expiresAt:0});});await t.action(internal.usageLimits.expireReservations,{});expect((await t.run(ctx=>counterNumbers(ctx,"synthetic"))).usedBytes).toBe(0);});
test("over-cap batch rolls back every reservation",async()=>{const t=setup();await t.run(ctx=>ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:10},enforcement:"on",backfillCompletedAt:1,updatedBy:"synthetic-admin",updatedAt:0}));await expect(t.run(async ctx=>{await reserveOperation(ctx,"synthetic","item-one",6,"mcp","image");await reserveOperation(ctx,"synthetic","item-two",6,"mcp","image");})).rejects.toMatchObject({data:{usage:{code:"USAGE_LIMIT_REACHED"}}});expect((await t.run(ctx=>counterNumbers(ctx,"synthetic"))).usedBytes).toBe(0);});
test("owner override wins; warn still accepts",async()=>{const t=setup();await t.run(async ctx=>{await ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:1},enforcement:"warn",backfillCompletedAt:1,updatedBy:"synthetic-admin",updatedAt:0});await ctx.db.insert("usageLimitOverrides",{ownerId:"synthetic",storedBytesPerUser:3,reason:"Synthetic fixture",updatedBy:"synthetic-admin",updatedAt:0});await reserveOperation(ctx,"synthetic","warning",4,"web","web");expect((await counterNumbers(ctx,"synthetic")).capBytes).toBe(3);});});
test("orphaned copies remain counted until confirmed deletion",async()=>{const t=setup();await t.run(async ctx=>{const id=await ctx.db.insert("mediaUploadSessions",{vaultOwnerId:"synthetic",ref:"orphan-session",sourceKind:"chosen_ai",state:"failed",operationId:"orphan-operation",requestHash:"synthetic",title:"Invented",fileName:"invented.jpg",personIds:[],declaredContentType:"image/jpeg",declaredSizeBytes:10,expectedSha256:"a".repeat(64),objectKey:"synthetic",relayTokenHash:"synthetic",createdAt:0,expiresAt:0});expect(id).toBeTruthy();});await t.mutation(internal.mediaEvidenceControl.recordOrphanedCopies,{uploadRef:"orphan-session",bytes:7});expect((await t.run(ctx=>counterNumbers(ctx,"synthetic"))).storedBytes).toBe(7);const page=await t.query(internal.usageLimits.dryRunPage,{ownerId:"synthetic",table:"mediaUploadSessions",cursor:null});expect(page.bytes).toBe(7);await t.mutation(internal.mediaEvidenceControl.clearOrphanedCopies,{uploadRef:"orphan-session"});expect((await t.run(ctx=>counterNumbers(ctx,"synthetic"))).storedBytes).toBe(0);});

async function counterNumbers(ctx:import("./_generated/server").QueryCtx,ownerId:string){const row=await ctx.db.query("usageCounters").withIndex("by_owner",q=>q.eq("ownerId",ownerId)).unique();return {...row,usedBytes:(row?.storedBytes ?? 0)+(row?.reservedBytes ?? 0),capBytes:(await limitsFor(ctx,ownerId)).limits.storedBytesPerUser};}
