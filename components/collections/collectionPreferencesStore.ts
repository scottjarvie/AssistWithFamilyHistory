const prefix = "awf.collection.";
const eventName = "awf-collection-preferences";
const memory = new Map<string, string>();

export function subscribeToCollectionPreferences(key: string, notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) {
      memory.delete(key);
      notify();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(eventName, notify);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(eventName, notify);
  };
}

export function readCollectionPreferences(key: string): string {
  const cached = memory.get(key);
  if (cached !== undefined) return cached;
  try { return window.localStorage.getItem(key) || ""; } catch { return ""; }
}

export function writeCollectionPreferences(key: string, encoded: string): boolean {
  memory.set(key, encoded);
  let persisted = true;
  try { window.localStorage.setItem(key, encoded); } catch { persisted = false; }
  window.dispatchEvent(new Event(eventName));
  return persisted;
}

/** Clear saved collection views for every account except the one being opened. */
export function clearCollectionPreferences(ownerIdToKeep?: string | null): void {
  const shouldRemove = (key: string) => {
    if (!key.startsWith(prefix)) return false;
    const separator = key.indexOf(".", prefix.length);
    return !ownerIdToKeep || separator === -1 || key.slice(separator + 1) !== ownerIdToKeep;
  };

  for (const key of memory.keys()) {
    if (shouldRemove(key)) memory.delete(key);
  }
  if (typeof window === "undefined") return;

  try {
    const storage = window.localStorage;
    const keysToRemove: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key !== null && shouldRemove(key)) keysToRemove.push(key);
    }
    for (const key of keysToRemove) storage.removeItem(key);
  } catch { /* storage unavailable */ }

  window.dispatchEvent(new Event(eventName));
}
