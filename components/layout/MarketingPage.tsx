import { HomeTheme } from "@/components/marketing/drawn/HomeTheme";
import { Footer } from "./Footer";
import { MarketingNav } from "./MarketingNav";

export function MarketingPage({ children, folio, footer = true, showFeedback = true }: {
  children: React.ReactNode;
  folio?: boolean;
  footer?: boolean;
  showFeedback?: boolean;
}) {
  return (
    <HomeTheme folio={folio}>
      <MarketingNav />
      {children}
      {footer && <Footer showFeedback={showFeedback} />}
    </HomeTheme>
  );
}
