export type ThemeMode = 'auto' | 'day' | 'night';
export type ResolvedTheme = 'day' | 'night';
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type ExportFormat = 'txt' | 'md';
export type FolderFilter = 'all' | 'unfiled' | string;

export interface FolderItem {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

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
  /** Optional folder ID; null means unfiled (root / 전체) */
  folderId?: string | null;
  /** Whether the document is pinned to the top of its list */
  pinned?: boolean;
}

export interface AppSettings {
  themeMode: ThemeMode;
  dayStartHour: number;
  nightStartHour: number;
  fontSize: number;
  sidebarCollapsed: boolean;
  lastActiveDocId: string | null;
  activeFolderId: FolderFilter;
}

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'auto',
  dayStartHour: 7,
  nightStartHour: 19,
  fontSize: 19,
  sidebarCollapsed: false,
  lastActiveDocId: null,
  activeFolderId: 'all',
};

export const FONT_SIZE_MIN = 16;
export const FONT_SIZE_MAX = 24;
