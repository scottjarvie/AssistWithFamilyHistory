// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_PROVIDER_SETTINGS,
  LEGACY_PROVIDER_SETTINGS_KEY,
  PROVIDER_KEY_PREFIX,
  PROVIDER_PREFS_KEY_PREFIX,
  clearProviderSettingsOnSignOut,
  loadProviderSettings,
  saveProviderSettings,
  syncProviderSettingsForOwner,
} from "./providerSettingsStorage";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("providerSettingsStorage shared-browser isolation", () => {
  test("stores API key only in user-scoped sessionStorage, never in localStorage or unscoped storage", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    const saved = saveProviderSettings(
      "user_account_A",
      {
        openRouterApiKey: "sk-or-v1-secret-account-a",
        selectedModel: "openai/gpt-4o",
        adminMode: true,
        autoRedact: false,
      },
      { local, session },
    );

    expect(saved).toBe(true);
    expect(local.getItem(LEGACY_PROVIDER_SETTINGS_KEY)).toBeNull();
    expect(session.getItem(LEGACY_PROVIDER_SETTINGS_KEY)).toBeNull();
    // Non-secret prefs in localStorage MUST NOT contain the API key
    const localRaw = local.getItem(`${PROVIDER_PREFS_KEY_PREFIX}user_account_A`);
    expect(localRaw).toBeTruthy();
    expect(localRaw).not.toContain("sk-or-v1-secret-account-a");
    expect(localRaw).not.toContain("openRouterApiKey");
    expect(local.getItem(`${PROVIDER_KEY_PREFIX}user_account_A`)).toBeNull();
    // Secret key lives ONLY in sessionStorage under Account A's key
    expect(session.getItem(`${PROVIDER_KEY_PREFIX}user_account_A`)).toBe("sk-or-v1-secret-account-a");

    expect(loadProviderSettings("user_account_A", { local, session })).toEqual({
      openRouterApiKey: "sk-or-v1-secret-account-a",
      selectedModel: "openai/gpt-4o",
      adminMode: true,
      autoRedact: false,
    });
  });

  test("Account B on the same browser cannot read Account A's API key or preferences and account switch purges A's key", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    saveProviderSettings(
      "user_account_A",
      {
        openRouterApiKey: "sk-or-v1-secret-account-a",
        selectedModel: "openai/gpt-4o",
        adminMode: true,
        autoRedact: false,
      },
      { local, session },
    );

    // Even before sync runs, Account B sees only clean defaults and empty key
    expect(loadProviderSettings("user_account_B", { local, session })).toEqual(DEFAULT_PROVIDER_SETTINGS);

    // Switching to Account B immediately purges Account A's session key
    syncProviderSettingsForOwner("user_account_B", { local, session });
    expect(session.getItem(`${PROVIDER_KEY_PREFIX}user_account_A`)).toBeNull();
    expect(loadProviderSettings("user_account_A", { local, session }).openRouterApiKey).toBe("");
  });

  test("legacy unscoped telltheirstories-settings is never exposed to any account and is scrubbed immediately", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    local.setItem(
      LEGACY_PROVIDER_SETTINGS_KEY,
      JSON.stringify({
        openRouterApiKey: "sk-or-v1-legacy-leaked-key",
        selectedModel: "openai/gpt-4o",
        adminMode: true,
        autoRedact: false,
      }),
    );
    session.setItem(LEGACY_PROVIDER_SETTINGS_KEY, "stale");

    const loaded = loadProviderSettings("user_account_B", { local, session });
    expect(loaded).toEqual(DEFAULT_PROVIDER_SETTINGS);
    expect(loaded.openRouterApiKey).toBe("");
    expect(local.getItem(LEGACY_PROVIDER_SETTINGS_KEY)).toBeNull();
    expect(session.getItem(LEGACY_PROVIDER_SETTINGS_KEY)).toBeNull();
  });

  test("clearProviderSettingsOnSignOut wipes legacy unscoped and all user-scoped keys and preferences", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    local.setItem(LEGACY_PROVIDER_SETTINGS_KEY, JSON.stringify({ openRouterApiKey: "sk-or-legacy" }));
    local.setItem("unrelated-theme-pref", "dark");
    saveProviderSettings(
      "user_account_A",
      { ...DEFAULT_PROVIDER_SETTINGS, openRouterApiKey: "sk-or-v1-a", adminMode: true },
      { local, session },
    );
    session.setItem(`${PROVIDER_KEY_PREFIX}user_account_B`, "sk-or-v1-b");

    clearProviderSettingsOnSignOut({ local, session });

    expect(local.getItem(LEGACY_PROVIDER_SETTINGS_KEY)).toBeNull();
    expect(local.getItem(`${PROVIDER_PREFS_KEY_PREFIX}user_account_A`)).toBeNull();
    expect(session.getItem(`${PROVIDER_KEY_PREFIX}user_account_A`)).toBeNull();
    expect(session.getItem(`${PROVIDER_KEY_PREFIX}user_account_B`)).toBeNull();
    // Unrelated browser keys are untouched
    expect(local.getItem("unrelated-theme-pref")).toBe("dark");
  });

  test("anonymous / null owner fails closed and never reads or writes secrets", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    session.setItem(`${PROVIDER_KEY_PREFIX}user_account_A`, "sk-or-v1-a");

    expect(saveProviderSettings(null, { ...DEFAULT_PROVIDER_SETTINGS, openRouterApiKey: "sk-or-anon" }, { local, session })).toBe(false);
    expect(loadProviderSettings(null, { local, session })).toEqual(DEFAULT_PROVIDER_SETTINGS);
    expect(loadProviderSettings("", { local, session })).toEqual(DEFAULT_PROVIDER_SETTINGS);

    syncProviderSettingsForOwner(null, { local, session });
    expect(session.getItem(`${PROVIDER_KEY_PREFIX}user_account_A`)).toBeNull();
  });

  test("sign-out button clears provider settings before signing out and no UI file reads unscoped localStorage directly", () => {
    const root = process.cwd();
    const shellBtn = readFileSync(join(root, "components/layout/ShellUserButton.tsx"), "utf8");
    expect(shellBtn).toContain("clearProviderSettingsOnSignOut()");
    expect(shellBtn.indexOf("clearProviderSettingsOnSignOut()")).toBeLessThan(shellBtn.indexOf("signOut("));

    for (const rel of [
      "components/settings/ProviderSettings.tsx",
      "components/vault/StoryWriterStudio.tsx",
      "app/app/people/[personId]/ai/page.tsx",
    ]) {
      const content = readFileSync(join(root, rel), "utf8");
      expect(content).not.toContain("telltheirstories-settings");
    }
  });
});
