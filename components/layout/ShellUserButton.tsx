"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import { LogOut, Menu, UserRound } from "lucide-react";
import { useSyncExternalStore } from "react";
import { clearCollectionPreferences } from "@/components/collections/collectionPreferencesStore";
import { SheetClose } from "@/components/ui/sheet";
import { clearProviderSettingsOnSignOut } from "@/lib/ai/providerSettingsStorage";
import { stopQueueWatchBeforeSignOut } from "@/lib/queue/watchClient";

const noop = () => () => {};

function useAccountSignOut() {
  const { signOut } = useClerk();
  return () => {
    clearCollectionPreferences();
    clearProviderSettingsOnSignOut();
    void stopQueueWatchBeforeSignOut().then(() => signOut({ redirectUrl: "/" }));
  };
}

function useAccountAvatar() {
  const { user } = useUser();
  // The photo is client-only; the server and first paint show the menu glyph.
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  return hydrated && user?.hasImage && user.imageUrl ? user.imageUrl : null;
}

function SignedInGlyph() {
  const avatar = useAccountAvatar();
  return avatar
    // eslint-disable-next-line @next/next/no-img-element -- Clerk-hosted avatar, already sized.
    ? <img src={avatar} alt="" width={28} height={28} className="h-7 w-7 rounded-full object-cover" />
    : <Menu className="h-5 w-5" aria-hidden="true" />;
}

/**
 * What the one menu button shows: the person's photo, or a plain menu mark.
 * Never initials, so the button's accessible name always matches what is seen.
 */
export function AccountGlyph({ signedIn }: { signedIn: boolean }) {
  return signedIn ? <SignedInGlyph /> : <Menu className="h-5 w-5" aria-hidden="true" />;
}

/** The top of the menu: the name and email alone, with no "Signed in as" label (Taste Law 36). */
export function AccountIdentity() {
  const { user, isLoaded } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  const name = user?.fullName || user?.username || email || "Your account";
  return (
    <div className="flex min-h-11 min-w-0 flex-col justify-center">
      <p className="truncate text-sm font-semibold text-rail-foreground">{isLoaded ? name : "Loading account…"}</p>
      {email && email !== name ? <p className="truncate text-xs text-rail-muted">{email}</p> : null}
    </div>
  );
}

/**
 * Account and sign-out rows of the menu. Signing out first stops
 * any active Queue watch, so a connected AI cannot keep reading the pulse
 * after the person leaves, and clears this browser's per-account preferences.
 */
export function AccountActionsInline() {
  const { openUserProfile } = useClerk();
  const signOutNow = useAccountSignOut();
  const row = "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-rail-muted hover:bg-rail-raised hover:text-rail-foreground focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <>
      <SheetClose asChild>
        <button type="button" className={row} onClick={() => openUserProfile()}><UserRound className="h-5 w-5 shrink-0" aria-hidden="true" />Manage account</button>
      </SheetClose>
      <button type="button" className={row} onClick={signOutNow}><LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />Sign out</button>
    </>
  );
}
