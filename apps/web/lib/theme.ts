export const THEME_COOKIE = 'theme';
export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const parseTheme = (v: string | undefined): Theme => ((THEMES as readonly string[]).includes(v ?? '') ? (v as Theme) : 'system');
