import { MarketingPage } from "@/components/layout/MarketingPage";
import { HomeLanding } from "@/components/marketing/drawn/HomeLanding";
import { MOTTO } from "@/components/marketing/drawn/content";
import { createPageMetadata } from "@/lib/seo";
import "@/components/marketing/drawn/home.css";
export const metadata = createPageMetadata({
  title: "Home",
  description:
    MOTTO +
    " Keep evidence, questions and stories connected across conversations.",
  path: "/",
});
export default function HomePage() {
  return (
    <MarketingPage folio>
      <HomeLanding />
    </MarketingPage>
  );
}
