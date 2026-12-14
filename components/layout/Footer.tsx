import { SafeLink } from "@/components/layout/SafeLink";
import { TasteIcon } from "@/components/tasteKit/icons";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";
import { FamilyRow } from "./FamilyRow";
import { SiteMark } from "./SiteMark";

const groups = [
  { title: "Product", links: [
    { href: "/features", label: "Features" },
    { href: "/ai", label: "Connect your AI" },
    { href: "/ideas-and-usage", label: "Ideas" },
    { href: "/extension", label: "Extension" },
    { href: "/updates", label: "Updates" },
    { href: "/roadmap", label: "Roadmap" },
  ] },
  { title: "Help", links: [
    { href: "/about", label: "About" },
    { href: "/support", label: "Support" },
    { href: "/contact", label: "Contact" },
    { href: "/feedback", label: "Feedback" },
  ] },
  { title: "Your data", links: [
    { href: "/privacy", label: "Privacy" },
    { href: "/terms", label: "Terms" },
    { href: "/delete-account", label: "Deleting your account" },
  ] },
] as const;

/**
 * The public footer (Taste Laws 28 and 34): a Give us feedback block up front
 * with the support address as its quiet second line, the brand mark and
 * grouped links, then the Assist With family rail at the very bottom.
 */
export function Footer({ showFeedback = true }: { showFeedback?: boolean }) {
  return (
    <div className="fh-site-footer">
      <footer className="border-t border-[#2c4f5d] bg-[#132b35] text-[#d9cdb5]">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 sm:py-10 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:py-12 lg:px-8">
          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex items-center gap-3">
              <SiteMark className="h-10 w-10 flex-shrink-0 rounded-lg border border-[#f2d7af77]" />
              <p className="whitespace-nowrap text-xl leading-tight text-[#fff6e5]" data-display="true">
                <span className="block text-[11px] font-semibold text-[#c9bb98]">Assist With</span>
                Family History
              </p>
            </div>
            {showFeedback && (
              <div className="grid max-w-sm rounded-xl border border-[#f2d7af55] bg-[#183743] text-center">
                <SafeLink href="/feedback" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-t-xl bg-[#e2cda9] px-3 font-semibold text-[#132b35] hover:bg-[#f0dcbb]">
                  <TasteIcon name="feedback" size={18} />
                  Give us feedback
                </SafeLink>
                <a href={SUPPORT_EMAIL_HREF} className="flex min-h-11 flex-wrap items-center justify-center gap-x-1 px-2 py-1 text-sm text-[#e9dfcb] hover:text-[#fff6e5]">
                  Need help? Email <span className="underline underline-offset-4">{SUPPORT_EMAIL}</span>
                </a>
              </div>
            )}
          </div>
          <nav aria-label="Footer" className="grid min-w-0 grid-cols-2 grid-rows-[auto_1fr] gap-x-6 gap-y-3 sm:grid-cols-3 sm:grid-rows-1">
            {groups.map(group => (
              <div key={group.title} className={`min-w-0 ${group.title === "Product" ? "row-span-2 sm:row-span-1" : ""}`}>
                <p id={`footer-${group.title.replace(/\s+/g, "-").toLowerCase()}`} className="text-xs font-semibold text-[#c9bb98]">{group.title}</p>
                <ul className="mt-1" aria-labelledby={`footer-${group.title.replace(/\s+/g, "-").toLowerCase()}`}>
                  {group.links.map(link => (
                    <li key={link.href}>
                      <SafeLink href={link.href} className="inline-flex min-h-11 min-w-11 items-center text-[15px] text-[#e9dfcb] transition-colors hover:text-[#fff6e5] hover:underline">
                        {link.label}
                      </SafeLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </footer>
      <FamilyRow />
    </div>
  );
}
