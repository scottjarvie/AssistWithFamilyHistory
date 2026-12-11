const SESSION_COOKIE = /(?:^|;\s*)__session(?:_[\w-]+)?=[^;\s]+(?:;|$)/;
const ACTIVE_CLIENT_COOKIE = /(?:^|;\s*)__client_uat(?:_[\w-]+)?=[1-9]\d*(?:;|$)/;

/** These cookie hints only determine when the browser loads Clerk. */
export function hasClerkSessionHint(cookies: string): boolean {
  return SESSION_COOKIE.test(cookies) || ACTIVE_CLIENT_COOKIE.test(cookies);
}

export function watchClerkSessionHint(onHint: () => void): () => void {
  function check() {
    if (hasClerkSessionHint(document.cookie)) onHint();
  }

  function checkOnVisible() {
    if (document.visibilityState === "visible") check();
  }

  check();
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", checkOnVisible);
  return () => {
    window.removeEventListener("focus", check);
    window.removeEventListener("pageshow", check);
    document.removeEventListener("visibilitychange", checkOnVisible);
  };
}
