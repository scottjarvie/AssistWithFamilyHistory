"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { AppearanceSegmented } from "@/components/tasteKit/TasteKit";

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

/**
 * Mirror the theme onto <html> so portals (dialogs, sheets) and every route,
 * marketing and /app alike, share one palette. The pre-paint script in
 * app/layout.tsx applies the same rule before hydration, so this only keeps
 * <html> in step with later changes.
 */
function applyRootTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

export function HomeTheme({ children, folio }: { children: React.ReactNode; folio?: boolean }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "light" as Theme);
  // While hydrating, `theme` is the server snapshot ("light"), so read the live
  // choice instead of trusting it. There is no cleanup: the choice is
  // site-wide, and clearing <html> on unmount flashed light between routes.
  useEffect(() => {
    applyRootTheme(readTheme());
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

/** Appearance as one row of sun / moon / auto icons (Taste Law 36), each with a press-hold label. */
export function ThemeSwitch({ className = "" }: { className?: string }) {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "device" as ThemeChoice);
  return (
    <AppearanceSegmented
      className={`fh-theme-switch ${className}`}
      value={choice === "device" ? "system" : choice}
      onChange={next => chooseTheme(next === "system" ? "device" : next)}
    />
  );
}
