/**
 * Settings Page
 * 
 * Purpose: User settings including API keys and preferences
 * 
 * Key Elements:
 * - OpenRouter API key input
 * - Model selection
 * - Admin mode toggle
 * - Privacy settings
 * 
 * Dependencies:
 * - @/components/ui/*
 * - @/lib/ai/types
 * 
 * Layout: archival hairline sections (title column beside controls) on the
 * Living Archival Studio token ladder; the storage ledger is passed in by the
 * server route so this client component never reads Convex itself.
 */

"use client";

import { useState, useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { 
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { AVAILABLE_MODELS } from "@/lib/ai/types";
import {FamilyIcons} from "@/components/ui/FamilySymbol";
const {Key,Brain,Shield,AlertTriangle,Check,Eye,EyeOff}=FamilyIcons;
import {SettingsRouteNav} from "./SettingsRouteNav";
import {DataWaysOut} from "./DataWaysOut";
import { useVaultOwnerId } from "@/components/layout/VaultOwnerContext";
import {
  DEFAULT_PROVIDER_SETTINGS,
  loadProviderSettings,
  saveProviderSettings,
  type ProviderSettingsData,
} from "@/lib/ai/providerSettingsStorage";
import { toast } from "sonner";

// Account-scoped browser preferences (non-secret) and session-scoped API key.
type Settings = ProviderSettingsData;

export function ProviderSettings({ storage, vaultOwnerId }: { storage?: ReactNode; vaultOwnerId?: string | null } = {}) {
  const contextOwnerId = useVaultOwnerId();
  const effectiveOwnerId = vaultOwnerId !== undefined ? vaultOwnerId : contextOwnerId;
  const [settings, setSettings] = useState<Settings>(DEFAULT_PROVIDER_SETTINGS);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showAdminDialog, setShowAdminDialog] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [keyValid, setKeyValid] = useState<boolean | null>(null);

  // Load account-scoped preferences (localStorage) and session-scoped API key (sessionStorage)
  useEffect(() => {
    try {
      const loaded = loadProviderSettings(effectiveOwnerId);
      setSettings(loaded);
      setShowApiKey(false);
    } catch { /* Keep defaults when browser storage is unavailable or malformed. */ }
  }, [effectiveOwnerId]);

  // Each section is a closed disclosure; a link such as #provider-key opens and reveals it.
  useEffect(() => {
    const openSection = (id: string) => {
      const section = id ? document.getElementById(id) : null;
      const disclosure = section?.querySelector("details");
      if (!section || !disclosure || disclosure.open) return;
      disclosure.open = true;
      section.scrollIntoView({ block: "start" });
    };
    const onHash = () => openSection(window.location.hash.slice(1));
    // In-app links change the hash with pushState (no hashchange), so read the clicked link itself.
    const onClick = (event: MouseEvent) => {
      const href = (event.target as Element | null)?.closest?.("a")?.getAttribute("href") ?? "";
      if (href.startsWith("#")) openSection(href.slice(1));
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => { window.removeEventListener("hashchange", onHash); document.removeEventListener("click", onClick); };
  }, []);

  // Save account-scoped preferences and session-scoped API key (never unscoped localStorage)
  const saveSettings = (newSettings: Settings) => {
    setSettings(newSettings);
    if (saveProviderSettings(effectiveOwnerId, newSettings)) {
      toast.success("Settings saved");
    } else {
      toast.error("Browser storage is unavailable. These settings are available for this session only.");
    }
  };

  // Test API key
  const testApiKey = async () => {
    if (!settings.openRouterApiKey) {
      toast.error("Please enter an API key");
      return;
    }

    setTestingKey(true);
    setKeyValid(null);

    try {
      const response = await fetch("https://openrouter.ai/api/v1/models", {
        headers: {
          "Authorization": `Bearer ${settings.openRouterApiKey}`,
        },
      });
      setKeyValid(response.ok);
      if (response.ok) {
        toast.success("Provider check responded successfully.");
      } else {
        toast.error("Provider check failed");
      }
    } catch {
      setKeyValid(false);
      toast.error("Failed to test API key");
    } finally {
      setTestingKey(false);
    }
  };

  // Handle admin mode toggle
  const handleAdminToggle = () => {
    if (settings.adminMode) {
      saveSettings({ ...settings, adminMode: false });
    } else {
      setShowAdminDialog(true);
    }
  };

  const confirmAdminMode = () => {
    saveSettings({ ...settings, adminMode: true });
    setShowAdminDialog(false);
    toast.success("Admin mode enabled");
  };

  return (
    <div className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">
      <SettingsRouteNav active="provider"/>
      <header className="mb-4 max-w-3xl">
        <h1 className="font-display text-4xl font-semibold leading-tight text-ink sm:text-5xl">Preferences</h1>
      </header>

      {storage}

      {/* API Key Section */}
      <PreferenceSection id="provider-key" icon={<Key className="size-5 text-primary" />} title="OpenRouter API Key"
        description={<>Required for in-app AI processing. Get your key from{" "}
          <a
            href="https://openrouter.ai/keys"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary"
          >
            openrouter.ai/keys
          </a></>}>
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-2">
            <div className="relative min-w-0 flex-1">
              <Label htmlFor="openrouter-api-key" className="sr-only">
                OpenRouter API key
              </Label>
              <Input
                id="openrouter-api-key"
                type={showApiKey ? "text" : "password"}
                placeholder="sk-or-..."
                value={settings.openRouterApiKey}
                onChange={(e) => setSettings({ ...settings, openRouterApiKey: e.target.value })}
                className="h-11 pr-12"
              />
              <button
                type="button"
                onClick={() => setShowApiKey(!showApiKey)}
                aria-label={showApiKey ? "Hide API key" : "Show API key"}
                aria-pressed={showApiKey}
                className="absolute right-0 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-md text-pencil hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {showApiKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            <Button
              variant="outline"
              onClick={testApiKey}
              disabled={testingKey}
              className="min-h-11 w-full sm:w-auto"
            >
              {testingKey ? "Testing..." : "Test"}
            </Button>
          </div>
          {keyValid !== null && (
            <p role="status" className={`flex items-center gap-2 text-sm ${keyValid ? "text-evidence" : "text-destructive"}`}>
              {keyValid ? (
                <>
                  <Check className="size-4" />
                  Provider check responded successfully
                </>
              ) : (
                <>
                  <AlertTriangle className="size-4" />
                  Provider check failed
                </>
              )}
            </p>
          )}
          <Button
            onClick={() => saveSettings(settings)}
            className="min-h-11"
          >
            Save API Key
          </Button>
        </div>
      </PreferenceSection>

      {/* Model Selection */}
      <PreferenceSection id="ai-model" icon={<Brain className="size-5 text-primary" />} title="AI Model"
        description="Used only with your own OpenRouter key.">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {AVAILABLE_MODELS.map((model) => {
            const selected = settings.selectedModel === model.id;
            return (
              <button
                key={model.id}
                type="button"
                data-model={model.id}
                aria-pressed={selected}
                onClick={() => saveSettings({ ...settings, selectedModel: model.id })}
                className={`min-h-11 min-w-0 rounded-md border px-4 py-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                  selected
                    ? "border-primary bg-primary/5"
                    : "border-edge bg-surface-1 hover:border-primary"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="min-w-0 font-semibold text-ink">{model.name}</span>
                  {selected && (
                    <Check className="size-4 shrink-0 text-primary" />
                  )}
                </span>
                <span className="mt-0.5 block text-sm text-pencil">
                  {model.provider} • <span className="figure">${model.costPer1kTokens}/1k tokens</span>
                </span>
              </button>
            );
          })}
        </div>
      </PreferenceSection>

      {/* Privacy Settings */}
      <PreferenceSection id="privacy" icon={<Shield className="size-5 text-primary" />} title="Privacy"
        badge={<span className="rounded-full border border-annotation/50 px-2 py-0.5 text-xs font-medium text-annotation">This browser only</span>}
        description="Control how sensitive information is handled">
        <div className="max-w-3xl">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Label className="font-semibold text-ink">Auto-redact sensitive information</Label>
              <p className="mt-1 text-sm leading-6 text-pencil">Save your auto-redaction preference in this browser.</p>
            </div>
            <button
              type="button"
              onClick={() => saveSettings({ ...settings, autoRedact: !settings.autoRedact })}
              aria-label={settings.autoRedact ? "Disable auto-redact" : "Enable auto-redact"}
              aria-checked={settings.autoRedact}
              role="switch"
              className="relative flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              <span
                aria-hidden="true"
                className={`relative h-6 w-12 rounded-full transition-colors ${
                  settings.autoRedact ? "bg-primary" : "bg-border"
                }`}
              >
                <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-card shadow transition-transform ${
                  settings.autoRedact ? "translate-x-6" : "translate-x-0"
                }`} />
              </span>
            </button>
          </div>
          <div role="note" data-redaction-caveat className="mt-3 flex gap-2 rounded-md border-l-4 border-annotation bg-annotation/10 px-3 py-2 text-sm leading-6 text-ink">
            <AlertTriangle className="mt-1 size-4 shrink-0 text-annotation" />
            <p><span className="font-semibold">This switch does not redact anything by itself.</span> Processing uses its own explicit redacted/original review controls; this saved preference is not currently read by those routes. Choose redacted or original in each review.</p>
          </div>
        </div>
      </PreferenceSection>

      {/* Admin Mode */}
      <PreferenceSection id="admin-mode" icon={<AlertTriangle className={`size-5 ${settings.adminMode ? "text-annotation" : "text-pencil"}`} />}
        title="Admin Mode"
        badge={settings.adminMode ? <Badge className="bg-annotation text-primary-foreground">Active</Badge> : null}
        description="Legacy browser preference for development and testing. The extension has its own Admin Mode setting.">
        <div className={`flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between ${settings.adminMode ? "border-l-2 border-annotation pl-4" : ""}`}>
          <p className="min-w-0 text-sm leading-6 text-pencil">
            {settings.adminMode
              ? "This browser preference is enabled. Check Admin Mode in the extension itself before a capture. This does not grant operator access."
              : "Enable for development and testing purposes only."
            }
          </p>
          <Button
            variant={settings.adminMode ? "destructive" : "outline"}
            onClick={handleAdminToggle}
            className="min-h-11 w-full sm:w-auto"
          >
            {settings.adminMode ? "Disable" : "Enable"}
          </Button>
        </div>
      </PreferenceSection>

      <DataWaysOut/>

      {/* Admin Mode Confirmation Dialog */}
      <Dialog open={showAdminDialog} onOpenChange={setShowAdminDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl font-semibold">
              <AlertTriangle className="size-5 text-annotation" />
              Enable Admin Mode preference?
            </DialogTitle>
            <DialogDescription asChild><div>
              The extension stores its own Admin Mode setting. When enabled there, Admin Mode is intended for development and testing only. It:
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Uses faster extraction pacing</li>
                <li>Removes expansion caps</li>
                <li>May trigger rate limiting on FamilySearch</li>
              </ul>
            </div></DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button className="min-h-11" variant="outline" onClick={() => setShowAdminDialog(false)}>
              Cancel
            </Button>
            <Button
              className="min-h-11 bg-annotation text-primary-foreground hover:bg-annotation/90"
              onClick={confirmAdminMode}
            >
              I understand, enable Admin Mode
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** One preference on an archival hairline: title column beside its controls, never a box inside a box. */
function PreferenceSection({ id, icon, title, description, badge, children }: { id: string; icon: ReactNode; title: string; description: ReactNode; badge?: ReactNode; children: ReactNode }) {
  const headingId = `${id}-heading`;
  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-24 border-t border-border-subtle py-2">
      <details>
        <summary className="disclosure flex min-h-11 cursor-pointer items-center gap-2">
          {icon}
          <h2 id={headingId} className="font-display text-xl font-semibold text-ink">{title}</h2>
          {badge}
        </summary>
        <p className="mb-3 mt-1 max-w-3xl text-sm leading-6 text-pencil">{description}</p>
        <div className="min-w-0 pb-4">{children}</div>
      </details>
    </section>
  );
}
