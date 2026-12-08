"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

type Theme = "light" | "dark";
type ThemeChoice = Theme | "device";
const STORAGE_KEY = "family-history-home-theme";
const CHANGE_EVENT = "family-history-home-theme-change";
const ThemeContext = createContext<Theme>("light");
let sessionChoice: ThemeChoice | undefined;

function readChoice(): ThemeChoice {
  if (sessionChoice) return sessionChoice;
  try {
    const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem("theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Use the device preference when storage is unavailable.
  }
  return "device";
}

function subscribe(notify: () => void) {
  const media = matchMedia("(prefers-color-scheme: dark)");
  window.addEventListener("storage", notify);
  window.addEventListener(CHANGE_EVENT, notify);
  media.addEventListener("change", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(CHANGE_EVENT, notify);
    media.removeEventListener("change", notify);
  };
}

function readTheme(): Theme {
  const choice = readChoice();
  if (choice !== "device") return choice;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function chooseTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
    sessionChoice = undefined;
  } catch {
    sessionChoice = choice;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function HomeTheme({ children, folio }: { children: React.ReactNode; folio?: boolean }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "light" as Theme);
  // Mirror the theme onto <html> so portals (dialogs, sheets) and every route
  // wrapped in HomeTheme, marketing and /app alike, share one palette.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.style.colorScheme = theme;
    return () => { root.classList.remove("dark"); root.style.colorScheme = ""; };
  }, [theme]);
  return (
    <ThemeContext.Provider value={theme}>
      <div className={`min-h-screen bg-background text-foreground ${folio ? "fh-home" : ""} ${theme}`}>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}

export function useHomeTheme() {
  return useContext(ThemeContext);
}

export function ThemeSwitch() {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "device" as ThemeChoice);
  return (
    <select
      className="h-11 min-w-0 rounded-md border bg-card px-1 text-xs text-foreground sm:px-2"
      value={choice}
      onChange={event => chooseTheme(event.target.value as ThemeChoice)}
      aria-label="Colour theme"
    >
      <option value="device">Device</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  );
}
