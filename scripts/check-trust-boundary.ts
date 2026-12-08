import { checkTrustBoundary } from "./lib/trustBoundaryAudit";

const { inventory, failures, counts } = checkTrustBoundary();
const inventoryLabel = `${inventory.length} public functions (${counts.query} queries, ${counts.mutation} mutations, ${counts.action} actions)`;

if (failures.length > 0) {
  console.error(`Trust-boundary contract failed; inventoried ${inventoryLabel}:`);
  for (const failure of failures) console.error(`- ${failure}`);
  throw new Error("check:trust-boundary failed");
}

console.log(`Trust-boundary contract passed; inventoried ${inventoryLabel}.`);
