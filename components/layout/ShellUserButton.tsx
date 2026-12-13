"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import { useSyncExternalStore } from "react";
import { clearCollectionPreferences } from "@/components/collections/collectionPreferencesStore";
import { ThemeSwitch } from "@/components/marketing/drawn/HomeTheme";
import { FeedbackMenuItem, MenuGroup, MenuItem, TopRightProfileMenu } from "@/components/tasteKit/TasteKit";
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

/**
 * The shell's top-right account menu (Taste Laws 28 and 36): name and email
 * with no "Signed in as" label, Give us feedback up front, appearance as one
 * sun / moon / auto row, then account actions. Signing out first stops any
 * active Queue watch, so a connected AI cannot keep reading the pulse after
 * the person leaves, and clears this browser's per-account preferences.
 */
export function ShellUserButton({ className }: { className?: string }) {
  const { user } = useUser();
  const { openUserProfile } = useClerk();
  const signOutNow = useAccountSignOut();
  // The avatar is client-only; the server and first paint show the person glyph.
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const email = user?.primaryEmailAddress?.emailAddress;
  const name = user?.fullName || user?.username || email || "Your account";
  const avatar = hydrated && user?.hasImage && user.imageUrl
    // eslint-disable-next-line @next/next/no-img-element -- Clerk-hosted avatar, already sized.
    ? <img src={user.imageUrl} alt="" width={28} height={28} className="h-7 w-7 rounded-full object-cover" />
    : undefined;
  return (
    <TopRightProfileMenu
      label="Account"
      trigger={avatar}
      className={className}
      identity={{ name, detail: email && email !== name ? email : undefined }}
    >
      <MenuGroup>
        <FeedbackMenuItem href="/feedback" />
        <ThemeSwitch />
      </MenuGroup>
      <MenuGroup>
        <MenuItem href="/app/settings" icon="settings">Settings</MenuItem>
        <MenuItem icon="person" onSelect={() => openUserProfile()}>Manage account</MenuItem>
        <MenuItem icon="back" onSelect={signOutNow}>Sign out</MenuItem>
      </MenuGroup>
    </TopRightProfileMenu>
  );
}

/**
 * The same account actions laid out inline, for the phone navigation drawer:
 * the drawer opens from the left and its account card sits at the bottom, so
 * a drop-down there would have no room (Taste Law 21).
 */
export function AccountActionsInline() {
  const { openUserProfile } = useClerk();
  const signOutNow = useAccountSignOut();
  const button = "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-rail-foreground hover:bg-rail-raised focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <div className="mt-2 flex flex-col gap-1 border-t border-rail-border pt-2">
      <ThemeSwitch className="fh-theme-switch-rail" />
      <div className="flex flex-wrap gap-1">
        <button type="button" className={button} onClick={() => openUserProfile()}>Manage account</button>
        <button type="button" className={button} onClick={signOutNow}>Sign out</button>
      </div>
    </div>
  );
}
