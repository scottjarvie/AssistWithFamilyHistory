export interface ProviderSettingsData {
  openRouterApiKey: string;
  selectedModel: string;
  adminMode: boolean;
  autoRedact: boolean;
}

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettingsData = {
  openRouterApiKey: "",
  selectedModel: "anthropic/claude-sonnet-4",
  adminMode: false,
  autoRedact: true,
};

export const LEGACY_PROVIDER_SETTINGS_KEY = "telltheirstories-settings";
export const PROVIDER_PREFS_KEY_PREFIX = "telltheirstories-settings:";
export const PROVIDER_KEY_PREFIX = "telltheirstories-provider-key:";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "length" | "key">;

export type BrowserStoragePair = {
  local?: StorageLike | null;
  session?: StorageLike | null;
};

function defaultStorage(): BrowserStoragePair {
  if (typeof window === "undefined") return { local: null, session: null };
  let local: StorageLike | null = null;
  let session: StorageLike | null = null;
  try { local = window.localStorage; } catch { local = null; }
  try { session = window.sessionStorage; } catch { session = null; }
  return { local, session };
}

function normalizeOwnerId(ownerId: string | null | undefined): string | null {
  if (typeof ownerId !== "string") return null;
  const trimmed = ownerId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function listKeys(store: StorageLike | null | undefined): string[] {
  if (!store) return [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k !== null) keys.push(k);
    }
  } catch { /* storage unavailable */ }
  return keys;
}

function safeRemove(store: StorageLike | null | undefined, key: string) {
  if (!store) return;
  try { store.removeItem(key); } catch { /* ignore */ }
}

function removeLegacyUnscoped(stores: BrowserStoragePair) {
  safeRemove(stores.local, LEGACY_PROVIDER_SETTINGS_KEY);
  safeRemove(stores.session, LEGACY_PROVIDER_SETTINGS_KEY);
}

/**
 * Purge legacy unscoped settings and other accounts' provider preferences and
 * API keys. The active account's API key can only live in sessionStorage.
 */
export function syncProviderSettingsForOwner(
  ownerId: string | null | undefined,
  storage?: BrowserStoragePair,
): void {
  const stores = storage ?? defaultStorage();
  const owner = normalizeOwnerId(ownerId);
  removeLegacyUnscoped(stores);

  const keepPrefsKey = owner ? `${PROVIDER_PREFS_KEY_PREFIX}${owner}` : null;
  const keepSecretKey = owner ? `${PROVIDER_KEY_PREFIX}${owner}` : null;
  // Never leave any provider key in localStorage under any account.
  for (const key of listKeys(stores.local)) {
    if (key.startsWith(PROVIDER_KEY_PREFIX) || (key.startsWith(PROVIDER_PREFS_KEY_PREFIX) && key !== keepPrefsKey)) {
      safeRemove(stores.local, key);
    }
  }
  // Remove any other account's session-scoped API key or stale preferences.
  for (const key of listKeys(stores.session)) {
    if ((key.startsWith(PROVIDER_KEY_PREFIX) && key !== keepSecretKey) || (key.startsWith(PROVIDER_PREFS_KEY_PREFIX) && key !== keepPrefsKey)) {
      safeRemove(stores.session, key);
    }
  }
}

/**
 * Clear all provider keys, scoped settings, and legacy unscoped storage on sign-out.
 */
export function clearProviderSettingsOnSignOut(storage?: BrowserStoragePair): void {
  const stores = storage ?? defaultStorage();
  removeLegacyUnscoped(stores);
  for (const store of [stores.session, stores.local]) {
    for (const key of listKeys(store)) {
      if (key.startsWith(PROVIDER_KEY_PREFIX) || key.startsWith(PROVIDER_PREFS_KEY_PREFIX)) {
        safeRemove(store, key);
      }
    }
  }
}

/**
 * Load signed-in user-scoped settings.
 * - Non-secret preferences come from user-scoped localStorage.
 * - `openRouterApiKey` comes ONLY from user-scoped sessionStorage (never localStorage, never unscoped).
 * - Legacy unscoped `"telltheirstories-settings"` is scrubbed and never exposed across accounts.
 */
export function loadProviderSettings(
  ownerId: string | null | undefined,
  storage?: BrowserStoragePair,
): ProviderSettingsData {
  const stores = storage ?? defaultStorage();
  const owner = normalizeOwnerId(ownerId);
  removeLegacyUnscoped(stores);
  if (!owner) return { ...DEFAULT_PROVIDER_SETTINGS };

  let prefs: Partial<Omit<ProviderSettingsData, "openRouterApiKey">> = {};
  if (stores.local) {
    try {
      const raw = stores.local.getItem(`${PROVIDER_PREFS_KEY_PREFIX}${owner}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        prefs = {
          ...(typeof parsed.selectedModel === "string" ? { selectedModel: parsed.selectedModel } : {}),
          ...(typeof parsed.adminMode === "boolean" ? { adminMode: parsed.adminMode } : {}),
          ...(typeof parsed.autoRedact === "boolean" ? { autoRedact: parsed.autoRedact } : {}),
        };
      }
    } catch { /* ignore malformed prefs */ }
  }

  let openRouterApiKey = "";
  if (stores.session) {
    try {
      const rawKey = stores.session.getItem(`${PROVIDER_KEY_PREFIX}${owner}`);
      if (typeof rawKey === "string") openRouterApiKey = rawKey;
    } catch { /* ignore */ }
  }

  return {
    ...DEFAULT_PROVIDER_SETTINGS,
    ...prefs,
    openRouterApiKey,
  };
}

/**
 * Persist signed-in user-scoped settings:
 * - Non-secret preferences to user-scoped localStorage (never including `openRouterApiKey`).
 * - `openRouterApiKey` ONLY to user-scoped sessionStorage (cleared if empty).
 * Returns true if storage writes succeeded, false if browser storage was unavailable or owner is anonymous.
 */
export function saveProviderSettings(
  ownerId: string | null | undefined,
  settings: ProviderSettingsData,
  storage?: BrowserStoragePair,
): boolean {
  const stores = storage ?? defaultStorage();
  const owner = normalizeOwnerId(ownerId);
  removeLegacyUnscoped(stores);
  if (!owner) return false;

  const nonSecretPrefs = {
    selectedModel: settings.selectedModel,
    adminMode: settings.adminMode,
    autoRedact: settings.autoRedact,
  };
  const keySlot = `${PROVIDER_KEY_PREFIX}${owner}`;
  try {
    if (!stores.local || !stores.session) return false;
    stores.local.setItem(`${PROVIDER_PREFS_KEY_PREFIX}${owner}`, JSON.stringify(nonSecretPrefs));
    if (settings.openRouterApiKey.trim()) {
      stores.session.setItem(keySlot, settings.openRouterApiKey);
    } else {
      stores.session.removeItem(keySlot);
    }
    // Remove any other account's settings if present in browser storage.
    syncProviderSettingsForOwner(owner, stores);
    return true;
  } catch {
    return false;
  }
}
