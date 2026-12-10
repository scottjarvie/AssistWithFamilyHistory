import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
const crons=cronJobs();
crons.interval("expire upload reservations",{minutes:15},internal.usageLimits.expireReservations,{});
crons.interval("refresh revised search text", { minutes: 15 }, internal.searchBackfill.run, { revisedOnly: true });
export default crons;
