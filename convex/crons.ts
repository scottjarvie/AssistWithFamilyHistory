import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
const crons=cronJobs();
crons.interval("expire upload reservations",{minutes:15},internal.usageLimits.expireReservations,{});
crons.interval("refresh revised search text", { minutes: 15 }, internal.searchBackfill.run, { revisedOnly: true });
// Admin Command Center: pre-sum the admin numbers into adminDaily (counters and time-ranged rows only).
crons.interval("admin command center rollup", { minutes: 60 }, internal.adminRollups.run, {});
crons.interval("retry abandoned media cleanup", { hours: 1 }, internal.storageCleanup.redriveObjectDeletions, {});
export default crons;
