import { applyThemeOverrides } from '../calc/theme/themeManager';
import { THEME_PRESETS } from '../calc/theme/themePresets';

/** Where the calculator keeps the theme that was picked there. */
const KEY = 'industrialist_theme_overrides_v1';
/** Sent to the window when the colours have changed. */
export const THEME_EVENT = 'planner-theme';

function apply() {
  let chosen: Record<string, string> = {};
  try { chosen = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { /* Unreadable, so the default theme is used. */ }
  const { style } = document.documentElement;
  for (const name of [...style]) if (name.startsWith('--theme-')) style.removeProperty(name);
  applyThemeOverrides(THEME_PRESETS.find((p) => p.id === 'default')?.overrides ?? {});
  applyThemeOverrides(chosen);
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Uses the calculator's theme for the planner, and follows it when it is changed there. */
export function startTheme() {
  apply();
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) apply(); });
}
