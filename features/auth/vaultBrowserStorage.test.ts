// @vitest-environment node
import { useEffect, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { jsx } from "react/jsx-runtime";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearCollectionPreferences, useCollectionPreferences } from "@/components/collections/useCollectionPreferences";
import { ShellUserButton } from "@/components/layout/ShellUserButton";
import { VaultOwnerProvider } from "@/components/layout/VaultOwnerContext";
import { PROVIDER_KEY_PREFIX, PROVIDER_PREFS_KEY_PREFIX } from "@/lib/ai/providerSettingsStorage";

const { effects, signOut, signOutAction, stopQueueWatch } = vi.hoisted(() => ({
  effects: [] as (() => void)[],
  signOut: vi.fn(),
  signOutAction: vi.fn<(callback: () => void) => void>(),
  stopQueueWatch: vi.fn(async () => {}),
}));

// Static rendering needs no DOM dependency. Run the client effect after the
// render, and ask the real collection hook for its client storage snapshot.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: (effect: () => void) => { effects.push(effect); },
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => string) => getSnapshot(),
}));

vi.mock("@clerk/nextjs", () => ({
  useClerk: () => ({ signOut, openUserProfile: vi.fn() }),
  useUser: () => ({ user: null }),
}));

// The account menu is the Taste Kit profile menu; capture its Sign out row.
vi.mock("@/components/tasteKit/TasteKit", () => ({
  TopRightProfileMenu: ({ children }: { children: ReactNode }) => children,
  MenuGroup: ({ children }: { children: ReactNode }) => children,
  FeedbackMenuItem: () => null,
  AppearanceSegmented: () => null,
  MenuItem: ({ children, onSelect }: { children: ReactNode; onSelect?: () => void }) => {
    if (children === "Sign out" && onSelect) signOutAction(onSelect);
    return null;
  },
}));

vi.mock("@/lib/queue/watchClient", () => ({ stopQueueWatchBeforeSignOut: stopQueueWatch }));

function memoryStorage() {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  };
}

const accountA = "user_A";
const accountB = "user_B";
const peopleKey = (owner: string) => `awf.collection.people.${owner}`;
const prefsKey = (owner: string) => `${PROVIDER_PREFS_KEY_PREFIX}${owner}`;
const providerKey = (owner: string) => `${PROVIDER_KEY_PREFIX}${owner}`;
const savedView = {
  id: "view-1",
  name: "Private family branch",
  view: "table" as const,
  compact: false as const,
  columns: ["name"],
  group: "",
  sort: "name",
  descending: false,
  query: "Example ancestor",
  status: "review",
  filters: { surname: "Example" },
};
const storedView = JSON.stringify({ saved: [savedView] });
const providerPrefs = JSON.stringify({ adminMode: true, selectedModel: "openai/gpt-4o", autoRedact: false });

let local: ReturnType<typeof memoryStorage>;
let session: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  local = memoryStorage();
  session = memoryStorage();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: local, sessionStorage: session }));
  local.setItem("family-history-home-theme", "dark");
  local.setItem("theme", "light");
});

afterEach(() => {
  clearCollectionPreferences();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  effects.length = 0;
});

function renderClient(element: ReactElement) {
  renderToStaticMarkup(element);
  for (const effect of effects.splice(0)) effect();
}

function collectionPreferences(key: string) {
  let snapshot!: ReturnType<typeof useCollectionPreferences>;
  function Probe() {
    const preferences = useCollectionPreferences(key);
    useEffect(() => { snapshot = preferences; }, [preferences]);
    return null;
  }
  renderClient(jsx(Probe, {}));
  return snapshot;
}

function mountVault(owner: string) {
  renderClient(jsx(VaultOwnerProvider, { vaultOwnerId: owner, children: null }));
}

function seedAccount(owner: string) {
  const [, save] = collectionPreferences(peopleKey(owner));
  expect(save({ saved: [savedView] })).toBe(true);
  local.setItem(prefsKey(owner), providerPrefs);
  session.setItem(providerKey(owner), `test-api-key-for-${owner}`);
}

function expectAccountCleared(owner: string) {
  expect(local.getItem(peopleKey(owner))).toBeNull();
  expect(collectionPreferences(peopleKey(owner))[0]).toEqual({});
  expect(local.getItem(prefsKey(owner))).toBeNull();
  expect(local.getItem(providerKey(owner))).toBeNull();
  expect(session.getItem(providerKey(owner))).toBeNull();
}

function expectDeviceThemes() {
  expect(local.getItem("family-history-home-theme")).toBe("dark");
  expect(local.getItem("theme")).toBe("light");
}

test("ShellUserButton clears browser preferences before Clerk signs out", async () => {
  seedAccount(accountA);
  seedAccount(accountB);
  local.setItem(providerKey(accountA), "stale-local-api-key");
  local.setItem(`awf.collection.stories.${accountA}`, storedView);

  renderClient(jsx(ShellUserButton, {}));
  const click = signOutAction.mock.lastCall?.[0];
  expect(click).toBeTypeOf("function");
  click!();

  expect(signOut).not.toHaveBeenCalled();
  expectAccountCleared(accountA);
  expectAccountCleared(accountB);
  expect(local.getItem(`awf.collection.stories.${accountA}`)).toBeNull();
  expectDeviceThemes();
  expect(stopQueueWatch).toHaveBeenCalledOnce();
  await Promise.resolve();
  expect(signOut).toHaveBeenCalledWith({ redirectUrl: "/" });
});

test("VaultOwnerProvider clears the prior account and preserves the active account", () => {
  mountVault(accountA);
  seedAccount(accountA);
  seedAccount(accountB);
  local.setItem(providerKey(accountA), "stale-local-api-key");
  local.setItem(providerKey(accountB), "stale-active-local-api-key");
  local.setItem(`awf.collection.queue.${accountA}`, storedView);

  mountVault(accountB);

  expectAccountCleared(accountA);
  expect(local.getItem(`awf.collection.queue.${accountA}`)).toBeNull();
  expect(local.getItem(peopleKey(accountB))).toBe(storedView);
  expect(collectionPreferences(peopleKey(accountB))[0].saved).toEqual([savedView]);
  expect(local.getItem(prefsKey(accountB))).toBe(providerPrefs);
  expect(local.getItem(providerKey(accountB))).toBeNull();
  expect(session.getItem(providerKey(accountB))).toBe(`test-api-key-for-${accountB}`);
  expectDeviceThemes();
});

test("reopening the same account preserves its saved views and provider preferences", () => {
  local.setItem(peopleKey(accountA), storedView);
  local.setItem(prefsKey(accountA), providerPrefs);
  session.setItem(providerKey(accountA), "test-session-key");

  mountVault(accountA);
  mountVault(accountA);

  expect(collectionPreferences(peopleKey(accountA))[0].saved).toEqual([savedView]);
  expect(local.getItem(prefsKey(accountA))).toBe(providerPrefs);
  expect(session.getItem(providerKey(accountA))).toBe("test-session-key");
  expectDeviceThemes();
});

test("blocked localStorage still allows account-switch cleanup of cached views and session keys", () => {
  seedAccount(accountA);
  seedAccount(accountB);
  Object.defineProperty(window, "localStorage", { get() { throw new Error("Storage blocked"); } });

  expect(() => mountVault(accountB)).not.toThrow();

  expect(collectionPreferences(peopleKey(accountA))[0]).toEqual({});
  expect(collectionPreferences(peopleKey(accountB))[0].saved).toEqual([savedView]);
  expect(session.getItem(providerKey(accountA))).toBeNull();
  expect(session.getItem(providerKey(accountB))).toBe(`test-api-key-for-${accountB}`);
});
