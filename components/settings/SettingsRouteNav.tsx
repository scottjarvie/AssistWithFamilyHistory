import {SafeLink} from "@/components/layout/SafeLink";

export type SettingsRouteKey = "ai" | "provider" | "data" | "api" | "admin";

export const SETTINGS_ROUTES: {key: SettingsRouteKey; href: string; label: string}[] = [
  {key: "ai", href: "/app/settings/ai", label: "AI connections"},
  {key: "provider", href: "/app/settings", label: "Preferences"},
  {key: "data", href: "/app/settings/data", label: "Your data"},
  {key: "api", href: "/app/api", label: "Developer keys"},
];

/** Inline route tabs shared by every Settings surface: a hairline rule with an inked active tab. */
export function SettingsRouteNav({active, operator = false}: {active: SettingsRouteKey; operator?: boolean}) {
  const routes = operator ? [...SETTINGS_ROUTES, {key: "admin" as const, href: "/app/api/admin", label: "Operator ledger"}] : SETTINGS_ROUTES;
  // On a phone the tabs scroll sideways inside the bar; a fade at the right edge shows there is more.
  return (
    <div className="relative mb-6 after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-10 after:bg-gradient-to-l after:from-background after:to-transparent sm:after:hidden">
    <nav aria-label="Settings pages" className="-mx-1 flex min-w-0 gap-1 overflow-x-auto border-b border-border-subtle px-1 pr-8 [scrollbar-width:none] sm:pr-1">
      {routes.map(item => {
        const current = active === item.key;
        return (
          <SafeLink
            key={item.key}
            href={item.href}
            aria-current={current ? "page" : undefined}
            data-settings-tab={item.key}
            className={`-mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring ${current ? "border-primary font-semibold text-ink" : "border-transparent text-pencil hover:border-pencil-stroke hover:text-ink"}`}
          >
            {item.label}
          </SafeLink>
        );
      })}
    </nav>
    </div>
  );
}
