import {LocalDevelopmentBanner} from "@/components/LocalDevelopmentBanner";
import {LocalSessionBridge} from "@/components/LocalSessionBridge";
import {localPublicAuthEnabled} from "@/lib/localLiveAuth";
/**
 * Root Layout - Assist With Family History
 * 
 * Purpose: Main application layout wrapping all pages
 * 
 * Key Elements:
 * - Font configuration (Instrument Sans, Newsreader display, IBM Plex Mono)
 * - Pre-paint theme script so a saved or device Dark theme never flashes light
 * - Global CSS imports
 * - Toaster for notifications
 * - HTML lang and body setup
 * 
 * Dependencies:
 * - next/font/google (custom brand fonts)
 * - sonner (toast notifications)
 * - ./globals.css (global styles)
 * 
 * Last Updated: Initial setup
 */

import type { Metadata } from "next";
import { IBM_Plex_Mono, Instrument_Sans, Newsreader } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { Toaster } from "@/components/ui/sonner";
import { getClerkPublishableKey } from "@/lib/clerk/config";
import { defaultMetadata } from "@/lib/seo";
import { SITE_URL } from "@/lib/site";
import "./globals.css";

const instrumentSans = Instrument_Sans({
  variable: "--font-instrument-sans",
  subsets: ["latin"],
});

// Archival display face: a confident, readable newspaper serif for headings.
const newsreader = Newsreader({
  variable: "--font-newsreader",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  ...defaultMetadata,
  metadataBase: new URL(SITE_URL),
  icons: {
    apple: [{ url: "/icons/apple-touch-icon-2026-11.png", sizes: "180x180", type: "image/png" }],
  },
  keywords: ["family history", "genealogy", "AI", "storytelling", "FamilySearch", "ancestors"],
  alternates: {
    canonical: "/",
  },
};

const clerkPublishableKey = getClerkPublishableKey();

/**
 * Runs before first paint. It mirrors HomeTheme's choice (saved Light/Dark,
 * else the device preference) onto <html> so Dark never flashes light while
 * the page hydrates. HomeTheme keeps <html> in sync after that.
 */
const THEME_BOOTSTRAP = `(function(){try{var d=document.documentElement,s=null;try{s=localStorage.getItem("family-history-home-theme")??localStorage.getItem("theme")}catch(e){}var k=s==="dark"||(s!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);d.classList.toggle("dark",k);d.style.colorScheme=k?"dark":"light"}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body
        className={`${instrumentSans.variable} ${newsreader.variable} ${ibmPlexMono.variable} antialiased`}
      >
        <LocalDevelopmentBanner />
        {clerkPublishableKey ? (
          <ClerkProvider publishableKey={clerkPublishableKey}>{localPublicAuthEnabled()?<LocalSessionBridge />:null}{children}</ClerkProvider>
        ) : (
          children
        )}
        <Toaster />
      </body>
    </html>
  );
}
