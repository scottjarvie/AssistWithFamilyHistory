import { HomeTheme } from "@/components/marketing/drawn/HomeTheme";
import { isClerkEnabled } from "@/lib/clerk/config";
import { Footer } from "./Footer";
import { MarketingNav } from "./MarketingNav";

export function MarketingPage({ children, folio, footer = true }: {
  children: React.ReactNode;
  folio?: boolean;
  footer?: boolean;
}) {
  return (
    <HomeTheme folio={folio}>
      <MarketingNav clerkEnabled={isClerkEnabled()} />
      {children}
      {footer && <Footer />}
    </HomeTheme>
  );
}
