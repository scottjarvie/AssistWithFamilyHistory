/** Keep public support and machine-readable guides on the approved inbox. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "../lib/site/support";

const failures: string[] = [];
if (SUPPORT_EMAIL !== "support@assistwithlife.com" || SUPPORT_EMAIL_HREF !== `mailto:${SUPPORT_EMAIL}`) {
  failures.push("The shared support contact must use the approved Assist With Life mailbox.");
}

for (const root of ["app", "components", "features", "lib"]) {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(tsx?|jsx?|mdx?|txt)$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    if (file === join("lib", "site", "support.ts")) continue;
    const source = readFileSync(file, "utf8");
    const otherMailboxes = source.replaceAll(SUPPORT_EMAIL, "").match(/\b(?:support|contact|privacy|features|feedback|hello|info|help|admin)@[a-z0-9.-]+\.[a-z]{2,}/i);
    if (otherMailboxes || /never tell a person to email|no direct email contact|current intake status/i.test(source)) {
      failures.push(`${file} contains obsolete support instructions or an unapproved contact address.`);
    }
  }
}

for (const route of ["contact", "privacy", "terms", "delete-account"]) {
  if (!readFileSync(`app/${route}/page.tsx`, "utf8").includes("href={SUPPORT_EMAIL_HREF}")) {
    failures.push(`/${route} must link to the central inbox.`);
  }
}
for (const route of ["feedback", "support"]) {
  if (!readFileSync(`app/${route}/page.tsx`, "utf8").includes(`<FamilyHistoryFeedbackForm source="${route}"`)) {
    failures.push(`/${route} must use the shared form with its email fallback.`);
  }
}
const feedbackForm = readFileSync("components/layout/FamilyHistoryFeedback.tsx", "utf8");
if (!/supportEmail: SUPPORT_EMAIL/.test(feedbackForm) || !/supportHref: SUPPORT_EMAIL_HREF/.test(feedbackForm)) {
  failures.push("Feedback must display and link to the central inbox.");
}
for (const guide of ["ai.txt", "llms.txt"]) {
  if (!readFileSync(`app/${guide}/route.ts`, "utf8").includes("${SUPPORT_EMAIL}")) {
    failures.push(`/${guide} must name the central inbox.`);
  }
}

const deletionPage = readFileSync("app/delete-account/page.tsx", "utf8");
if (deletionPage.includes("have your workspace deleted") ||
    !deletionPage.includes('title: "Account deletion status and data export"') ||
    !deletionPage.includes("Their original files are not inside it")) {
  failures.push("/delete-account must describe deletion availability and exclude original files from its export promise.");
}

// Export guidance must not send people to a per-file download that does not exist.
for (const rel of [
  "app/delete-account/page.tsx",
  "app/app/settings/data/page.tsx",
  "lib/vault/exportStream.ts",
]) {
  const text = readFileSync(rel, "utf8").replace(/\s+/g, " ");
  if (/open each one from its person or source to download it|download (?:each )?originals? from each record/i.test(text)) {
    failures.push(`${rel} must not promise per-file original downloads.`);
  }
  if (!/original files are not inside it|original files are not included/.test(text)) {
    failures.push(`${rel} must explain that exports exclude original files.`);
  }
}

if (failures.length > 0) {
  console.error("Support-contact contract failed:\n");
  for (const failure of failures) console.error(`  - ${failure}`);
  throw new Error("check:support-contact failed");
}

console.log(`Support-contact contract passed. All support routes to ${SUPPORT_EMAIL}.`);
