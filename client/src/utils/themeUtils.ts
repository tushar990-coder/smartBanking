export type AppThemeId = 'pastel-maroon' | 'bright-prism';

export interface AppThemeOption {
  id: AppThemeId;
  nameMr: string;
  nameEn: string;
  swatchGradient: string;
}

export const APP_THEMES: AppThemeOption[] = [
  {
    id: 'pastel-maroon',
    nameMr: 'पेस्टल मरून',
    nameEn: 'Pastel Maroon Gold',
    swatchGradient: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)',
  },
  {
    id: 'bright-prism',
    nameMr: 'ब्राईट कलर शेड',
    nameEn: 'Bright Prism',
    swatchGradient: 'linear-gradient(135deg, #2563EB 0%, #06B6D4 45%, #10B981 78%, #8B5CF6 100%)',
  },
];

const THEME_STORAGE_KEY = 'app-theme';
const BG_THEME_STORAGE_KEY = 'app-bg-theme';
export const THEME_CHANGE_EVENT = 'cbsThemeChanged';

export function getSavedAppTheme(): AppThemeId {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'pastel-maroon') return 'pastel-maroon';
    if (stored === 'bright-prism') return 'bright-prism';
  } catch {}
  return 'bright-prism';
}

export function applyAppTheme(theme: AppThemeId): void {
  const bgTheme = theme === 'bright-prism' ? 'bright-prism' : 'pastel-warm';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-bg-theme', bgTheme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    localStorage.setItem(BG_THEME_STORAGE_KEY, bgTheme);
  } catch {}
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { theme } }));
}

export function toggleAppTheme(current: AppThemeId): AppThemeId {
  const next: AppThemeId = current === 'bright-prism' ? 'pastel-maroon' : 'bright-prism';
  applyAppTheme(next);
  return next;
}
