import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MarketingNav } from "@/components/layout/MarketingNav";
import NotFound from "@/app/not-found";
import { MarketingSessionContext, PublicAccountScope } from "@/components/layout/PublicAccountScope";
import { defersAccountRuntime } from "@/lib/clerk/accountRoutes";
import { hasClerkSessionHint, watchClerkSessionHint } from "@/lib/clerk/sessionHint";

test("Clerk session hints recognize plain and suffixed cookies", () => {
  for (const cookies of [
    "__session=jwt",
    "other=value; __session_ab-C_1=jwt; last=value",
    "__client_uat=1",
    "other=value;__client_uat_ab-C_1=1730000000;last=value",
  ]) {
    assert.equal(hasClerkSessionHint(cookies), true, cookies);
  }
});

test("signed-out and unrelated cookies never trigger a Clerk load", () => {
  for (const cookies of [
    "",
    "__clerk_db_jwt=dev-browser; __session=; __client_uat=0",
    "__session_ab-C=; __client_uat_ab-C=0",
    "__client_uat=001; __client_uat_digit-extra=25x",
    "__client_uat=-2; __client_uat_positive=+3",
    "prefix__session=jwt; __session_bad.suffix=jwt",
    "__client_uat=12 3",
  ]) {
    assert.equal(hasClerkSessionHint(cookies), false, cookies);
  }
});

test("the hint check runs on entry, focus, pageshow and visible resume, with cleanup", (t) => {
  const browserWindow = new EventTarget();
  const browserDocument = Object.assign(new EventTarget(), {
    cookie: "__client_uat_test=0",
    visibilityState: "visible",
  });
  Object.defineProperties(globalThis, {
    window: { value: browserWindow, configurable: true },
    document: { value: browserDocument, configurable: true },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });

  const onHint = t.mock.fn();
  const stop = watchClerkSessionHint(onHint);
  assert.equal(onHint.mock.callCount(), 0);

  browserDocument.cookie = "__client_uat_test=1730000000";
  browserWindow.dispatchEvent(new Event("focus"));
  assert.equal(onHint.mock.callCount(), 1);
  browserWindow.dispatchEvent(new Event("pageshow"));
  assert.equal(onHint.mock.callCount(), 2);

  browserDocument.visibilityState = "hidden";
  browserDocument.dispatchEvent(new Event("visibilitychange"));
  assert.equal(onHint.mock.callCount(), 2);
  browserDocument.visibilityState = "visible";
  browserDocument.dispatchEvent(new Event("visibilitychange"));
  assert.equal(onHint.mock.callCount(), 3);

  stop();
  browserWindow.dispatchEvent(new Event("focus"));
  browserWindow.dispatchEvent(new Event("pageshow"));
  browserDocument.dispatchEvent(new Event("visibilitychange"));
  assert.equal(onHint.mock.callCount(), 3);

  // Re-subscribing on a pathname change checks the new page immediately.
  watchClerkSessionHint(onHint)();
  assert.equal(onHint.mock.callCount(), 4);
});

test("only audited public pages defer the account runtime", () => {
  for (const segments of [
    [], ["_not-found"], ["/_not-found"], ["about"], ["ai"], ["contact"], ["delete-account"],
    ["extension"], ["features"], ["features", "source-docs"], ["feedback"], ["ideas-and-usage"],
    ["privacy"], ["roadmap"], ["stories", "story-42"], ["support"], ["terms"], ["updates"],
  ]) {
    assert.equal(defersAccountRuntime(segments), true, segments.join("/"));
  }
  for (const segments of [
    ["app"], ["app", "stories", "story-42"], ["admin"], ["admin", "usage"],
    ["sign-in"], ["sign-in", "factor-one"], ["sign-up"], ["sign-up", "verify-email-address"],
    ["local-session"], ["settings", "ai"], ["suggestions"], ["queue", "suggestions"],
    ["features", "future"], ["stories"], ["stories", "story-42", "edit"], ["new-page"],
  ]) {
    assert.equal(defersAccountRuntime(segments), false, segments.join("/"));
  }
});

test("public SSR includes the real signed-out links, theme control and page without loading Clerk", () => {
  const render = (publishableKey?: string) => renderToString(
    <PublicAccountScope publishableKey={publishableKey} localAuth={false}>
      <MarketingNav />
      <main id="main-content"><h1>Support</h1><textarea name="message" /></main>
    </PublicAccountScope>,
  );

  const html = render("unused-on-public-ssr");
  assert.equal(html, render());
  assert.match(html, /href="\/sign-in"[^>]*>Sign in<\/a>/);
  assert.match(html, /href="\/sign-up"[^>]*>Get started<\/a>/);
  assert.match(html, /role="radiogroup" aria-labelledby="[^"]+"/);
  assert.match(html, />Appearance<\/span>/);
  assert.match(html, /<h1>Support<\/h1><textarea name="message">/);
  assert.doesNotMatch(html, /<template|data-clerk-js-script|data-sonner-toaster|Open workspace/);
});

test("the 404 has a mobile account action outside the collapsed menu", () => {
  for (const signedIn of [false, true]) {
    const html = renderToString(
      <MarketingSessionContext.Provider value={signedIn}>
        <NotFound />
      </MarketingSessionContext.Provider>,
    );
    const main = html.match(/<main\b.*?<\/main>/s)?.[0] ?? "";
    assert.match(main, signedIn ? /href="\/app"[^>]*>Open workspace</ : /href="\/sign-in"[^>]*>Sign in</);
    if (signedIn) assert.doesNotMatch(html, /href="\/sign-in"/);
  }
});
