import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { QUICK_CAPTURE_CHOSEN_AI_ID, quickCaptureRequest, VOICE_ONLY_DIRECTIVE, watchOptionsAfterStop } from "./quickCapture";
import type { QueueWatchOptions } from "./watchClient";

const source = (path: string) => readFileSync(path, "utf8");
/** Static (bundled) imports only; `import("…")` calls are lazy and allowed. */
const staticImports = (code: string) => Array.from(code.matchAll(/^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm), match => match[1]);

describe("Quick Capture request", () => {
  test("leaves the work for the person's chosen AI, exactly as the Queue page composer does", () => {
    const body = quickCaptureRequest("  Find the 1881 census entry  ", "op_123456789");
    expect(body).toEqual({
      directive: "Find the 1881 census entry", chosenAiId: "oauth-chosen-ai", idempotencyKey: "quick-capture-op_123456789",
    });
    expect(source("components/queue/QueueWorkspace.tsx")).toContain(`chosenAiId: "${QUICK_CAPTURE_CHOSEN_AI_ID}"`);
  });

  test("a voice-only capture asks the AI to listen, with the note attached", () => {
    expect(quickCaptureRequest("", "op_123456789", "media_1")).toMatchObject({
      directive: VOICE_ONLY_DIRECTIVE, chosenAiId: QUICK_CAPTURE_CHOSEN_AI_ID, context: [{ kind: "media", refId: "media_1" }],
    });
  });
});

describe("Watch dialog after a stop", () => {
  const running: QueueWatchOptions = {
    ready: true, generation: 4, connections: [{ grantId: "g1", label: "Research AI" }],
    active: { handle: "h1", expiresAtMs: 1, minutes: 15, grantId: "g1" },
  };

  test("a confirmed stop clears the lease and keeps the generation the next start must expect", () => {
    expect(watchOptionsAfterStop(running, true)).toEqual({ ...running, active: null, generation: 4 });
  });

  test("a refused stop leaves the running watch on screen", () => {
    expect(watchOptionsAfterStop(running, false)).toBe(running);
  });

  test("the dialog reports a refused stop instead of claiming success", () => {
    const dialog = source("components/layout/queueCapture/QueueWatchDialog.tsx");
    expect(dialog).toMatch(/const stopped = await stopQueueWatch\([^)]*\);\s*if \(!stopped\) \{\s*setMessage\("Could not stop the watch\. Try again\."\);\s*return;/);
    expect(dialog).not.toMatch(/generation: options\.generation \+ 1/);
  });
});

describe("Shell bundle", () => {
  test("every signed-in page carries only the trigger; the composer, kit sheet and recorder load on demand", () => {
    const trigger = staticImports(source("components/layout/queueCapture/ShellQuickCapture.tsx"));
    expect(trigger.filter(path => !path.endsWith(".css"))).toEqual(["react"]);
    const composer = source("components/layout/queueCapture/ShellQuickCaptureComposer.tsx");
    expect(staticImports(composer)).not.toContain("./quickCaptureVoice");
    expect(composer).toContain('import("./quickCaptureVoice")');
    for (const shell of ["components/layout/AppTopBar.tsx", "components/layout/AppSidebar.tsx"]) {
      expect(staticImports(source(shell)).filter(path => /queueCapture|queue2Kit/.test(path)))
        .toEqual(["@/components/layout/queueCapture/ShellQuickCapture"]);
    }
  });

  test("the media upload client downloads only when someone uploads", () => {
    for (const file of ["components/layout/queueCapture/ShellQuickCaptureComposer.tsx", "components/vault/MediaPrivacyReviewPanel.tsx"]) {
      const code = source(file);
      expect(staticImports(code)).not.toContain("@/lib/media/browserUploadClient");
      expect(code).toContain('import("@/lib/media/browserUploadClient")');
    }
  });

  test("the watch dialog's focus comes back to its opener, and a link out closes both dialogs", () => {
    const composer = source("components/layout/queueCapture/ShellQuickCaptureComposer.tsx");
    // The opener is read before the sheet disables its watch button.
    expect(composer.indexOf("const opener = document.activeElement")).toBeLessThan(composer.indexOf("setWatchRequest({"));
    expect(composer).toContain("restoreFocusAfterWatch(opener, root.current)");
    expect(composer).toContain('querySelectorAll<HTMLDialogElement>("dialog[open]").forEach(dialog => dialog.close())');
    expect(source("components/layout/queueCapture/QueueWatchDialog.tsx")).toContain('href="/app/settings/ai" onClick={leave}');
  });
});
