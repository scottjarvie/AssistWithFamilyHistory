"use client";

import { SignIn, SignUp } from "@clerk/nextjs";
import { useHomeTheme } from "@/components/marketing/drawn/HomeTheme";

export function ClerkEntry({ mode }: { mode: "sign-in" | "sign-up" }) {
  const dark = useHomeTheme() === "dark";
  const appearance = {
    layout: {
      logoPlacement: "none" as const,
      privacyPageUrl: "/privacy",
      termsPageUrl: "/terms",
    },
    variables: {
      colorPrimary: dark ? "#9bc4d4" : "#234d5e",
      colorPrimaryForeground: dark ? "#12161d" : "#f7f3e8",
      colorBackground: dark ? "#181d25" : "#fdf9f0",
      colorForeground: dark ? "#f5f0e6" : "#1d212a",
      colorMutedForeground: dark ? "#bec7cc" : "#535b55",
      colorInput: dark ? "#252d37" : "#fffaf2",
      colorInputForeground: dark ? "#f5f0e6" : "#1d212a",
    },
    elements: {
      rootBox: "max-w-full",
      cardBox: "max-w-full",
      footerActionLink: "inline-flex min-h-6 items-center",
      footerPagesLink: "inline-flex min-h-6 items-center",
      socialButtonsBlockButton: "min-h-11 border-border! bg-muted! text-foreground! hover:bg-secondary!",
      socialButtonsBlockButtonText: "text-foreground!",
    },
  };

  return mode === "sign-in"
    ? <SignIn appearance={appearance} signUpUrl="/sign-up" fallbackRedirectUrl="/app" />
    : <SignUp appearance={appearance} signInUrl="/sign-in" fallbackRedirectUrl="/app" />;
}
