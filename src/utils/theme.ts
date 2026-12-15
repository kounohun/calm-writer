import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  type ResolvedTheme,
  type ThemeMode,
} from '../types';

export const THEME_COLORS: Record<ResolvedTheme, string> = {
  day: '#F5F3EE',
  night: '#1E1F22',
};

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return 19;
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(size)));
}

export function clampHour(hour: number, fallback: number): number {
  if (!Number.isFinite(hour)) return fallback;
  const rounded = Math.round(hour);
  if (rounded < 0) return 0;
  if (rounded > 23) return 23;
  return rounded;
}

/**
 * Resolves the active visual theme ('day' = Warm Stone, 'night' = Soft Charcoal).
 * In 'auto' mode, evaluates local time against dayStartHour..nightStartHour.
 */
export function resolveTheme(
  mode: ThemeMode,
  dayStartHour: number,
  nightStartHour: number,
  now: Date = new Date()
): ResolvedTheme {
  if (mode === 'day' || mode === 'night') {
    return mode;
  }

  const hour = now.getHours();
  if (dayStartHour === nightStartHour) {
    return 'day';
  }
  const isDay =
    dayStartHour < nightStartHour
      ? hour >= dayStartHour && hour < nightStartHour
      : hour >= dayStartHour || hour < nightStartHour;

  return isDay ? 'day' : 'night';
}

export function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function applyThemeToDocument(resolved: ResolvedTheme, fontSize: number): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', resolved);
  root.style.setProperty('--editor-font-size', `${clampFontSize(fontSize)}px`);

  const themeColor = THEME_COLORS[resolved];
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', themeColor);
  }

  const appleStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (appleStatus) {
    appleStatus.setAttribute('content', resolved === 'night' ? 'black-translucent' : 'default');
  }
}
