// Colours, as CSS custom properties. The same variables style the SVG whether
// it sits inside the interactive player (which defines them on its container)
// or stands alone as an exported file (which defines them on the <svg>).

export type ThemeName = "light" | "dark";
export type ThemeChoice = ThemeName | "auto";

export const THEMES: Record<ThemeName, Record<string, string>> = {
  light: {
    "--fr-bg": "#f6f7f9",
    "--fr-surface": "#ffffff",
    "--fr-ink": "#17202c",
    "--fr-muted": "#5b6676",
    "--fr-border": "#4a5565",
    "--fr-line": "#8a95a5",
    "--fr-group": "#c6cdd7",
    "--fr-group-fill": "rgba(23, 32, 44, 0.03)",
    "--fr-accent": "#2152e0",
    "--fr-accent-soft": "rgba(33, 82, 224, 0.22)",
    "--fr-on-accent": "#ffffff",
    "--fr-danger": "#cf2b38",
    "--fr-danger-soft": "rgba(207, 43, 56, 0.2)",
    "--fr-state-bg": "#ffedc2",
    "--fr-state-ink": "#6b4000",
    "--fr-state-border": "#d9a53a",
  },
  dark: {
    "--fr-bg": "#11151b",
    "--fr-surface": "#1a2029",
    "--fr-ink": "#e8ecf2",
    "--fr-muted": "#98a3b3",
    "--fr-border": "#8591a3",
    "--fr-line": "#667183",
    "--fr-group": "#343d4a",
    "--fr-group-fill": "rgba(232, 236, 242, 0.03)",
    "--fr-accent": "#82a8ff",
    "--fr-accent-soft": "rgba(130, 168, 255, 0.28)",
    "--fr-on-accent": "#0b1220",
    "--fr-danger": "#ff7d84",
    "--fr-danger-soft": "rgba(255, 125, 132, 0.26)",
    "--fr-state-bg": "#3a2c0b",
    "--fr-state-ink": "#ffd580",
    "--fr-state-border": "#8a6a1f",
  },
};

export function themeVars(name: ThemeName): string {
  return Object.entries(THEMES[name])
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}

/** Variable definitions for a standalone SVG, scoped to `selector`. */
export function standaloneThemeCss(selector: string, choice: ThemeChoice): string {
  if (choice !== "auto") return `${selector}{${themeVars(choice)}}`;
  return (
    `${selector}{${themeVars("light")}}` +
    `@media (prefers-color-scheme:dark){${selector}{${themeVars("dark")}}}`
  );
}

export const FONT_STACK =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
