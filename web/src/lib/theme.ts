import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const listeners = new Set<() => void>();
const system = matchMedia("(prefers-color-scheme: dark)");
// Remembered, because reading system.matches just after a change makes Chrome and Edge
// believe that we know, and the event never comes.
let dark = system.matches;
const saved = () => localStorage.getItem("theme") as Theme | null;
// The computer's own setting counts until somebody presses the button.
// public/theme.js has the same rule for the moment before this file is loaded.
const current = (): Theme => saved() ?? (dark ? "dark" : "light");

export function applyTheme(theme: Theme = current()): void {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#0e1311" : "#f5f6f2");
}
const changed = () => {
  applyTheme();
  listeners.forEach((f) => f());
};
system.addEventListener("change", (e) => {
  dark = e.matches;
  if (!location.pathname.startsWith("/r/")) changed();
});

export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), current);
  const toggle = () => {
    localStorage.setItem("theme", theme === "dark" ? "light" : "dark");
    changed();
  };
  return [theme, toggle];
}
