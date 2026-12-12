"use client";

import { UserButton, useClerk } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { clearCollectionPreferences } from "@/components/collections/collectionPreferencesStore";
import { clearProviderSettingsOnSignOut } from "@/lib/ai/providerSettingsStorage";
import { stopQueueWatchBeforeSignOut } from "@/lib/queue/watchClient";

type Elements = Record<string, string>;

/**
 * The shell's Clerk user menu. Signing out first stops any active Queue
 * watch, so a connected AI cannot keep reading the pulse after the person
 * leaves. Clerk's built-in sign-out item is replaced by this one; Manage
 * account is unchanged.
 */
export function ShellUserButton({ elements }: { elements: Elements }) {
  const { signOut } = useClerk();
  return (
    <UserButton
      afterSignOutUrl="/"
      appearance={{
        elements: {
          ...elements,
          userButtonPopoverActionButton__signOut: { display: "none" },
          userButtonPopoverActionButton__signOutAll: { display: "none" },
        },
      }}
    >
      <UserButton.MenuItems>
        <UserButton.Action label="manageAccount" />
        <UserButton.Action
          label="Sign out"
          labelIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
          onClick={() => {
            clearCollectionPreferences();
            clearProviderSettingsOnSignOut();
            void stopQueueWatchBeforeSignOut().then(() => signOut({ redirectUrl: "/" }));
          }}
        />
      </UserButton.MenuItems>
    </UserButton>
  );
}
