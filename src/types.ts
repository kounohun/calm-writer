export type ThemeMode = 'auto' | 'day' | 'night';
export type ResolvedTheme = 'day' | 'night';
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type ExportFormat = 'txt' | 'md';

export interface DocumentItem {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  /** Local disk path when linked in Tauri desktop runtime */
  filePath?: string;
  /** File extension hint when opened or exported */
  fileFormat?: ExportFormat;
}

export interface AppSettings {
  themeMode: ThemeMode;
  dayStartHour: number;
  nightStartHour: number;
  fontSize: number;
  sidebarCollapsed: boolean;
  lastActiveDocId: string | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'auto',
  dayStartHour: 7,
  nightStartHour: 19,
  fontSize: 19,
  sidebarCollapsed: false,
  lastActiveDocId: null,
};

export const FONT_SIZE_MIN = 16;
export const FONT_SIZE_MAX = 24;
