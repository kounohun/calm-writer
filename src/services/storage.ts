import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type DocumentItem,
  type FolderFilter,
  type FolderItem,
  type ThemeMode,
} from '../types';
import { createDocumentId } from '../utils/text';
import { clampFontSize, clampHour } from '../utils/theme';
import {
  normalizeDocument,
  normalizeFolder,
  sortDocuments,
  sortFolders,
} from '../utils/vault';

export { sortDocuments, sortFolders };

const DB_NAME = 'calm-writer-db';
const DB_VERSION = 2;
const DOCS_STORE = 'documents';
const FOLDERS_STORE = 'folders';
const SETTINGS_KEY = 'calm-writer:settings:v1';
const DOCS_FALLBACK_KEY = 'calm-writer:docs:v1';
const FOLDERS_FALLBACK_KEY = 'calm-writer:folders:v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;

  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DOCS_STORE)) {
          db.createObjectStore(DOCS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(FOLDERS_STORE)) {
          db.createObjectStore(FOLDERS_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function readFallbackDocs(): DocumentItem[] {
  try {
    const raw = localStorage.getItem(DOCS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((d) => normalizeDocument(d as DocumentItem)) : [];
  } catch {
    return [];
  }
}

function writeFallbackDocs(docs: DocumentItem[]): void {
  try {
    localStorage.setItem(DOCS_FALLBACK_KEY, JSON.stringify(docs));
  } catch {
    // Ignore quota errors in private browsing fallback
  }
}

function readFallbackFolders(): FolderItem[] {
  try {
    const raw = localStorage.getItem(FOLDERS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((f) => normalizeFolder(f as FolderItem)) : [];
  } catch {
    return [];
  }
}

function writeFallbackFolders(folders: FolderItem[]): void {
  try {
    localStorage.setItem(FOLDERS_FALLBACK_KEY, JSON.stringify(folders));
  } catch {
    // Ignore quota errors in private browsing fallback
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const mode: ThemeMode =
      parsed.themeMode === 'auto' || parsed.themeMode === 'day' || parsed.themeMode === 'night'
        ? parsed.themeMode
        : DEFAULT_SETTINGS.themeMode;

    const activeFolderId: FolderFilter =
      typeof parsed.activeFolderId === 'string' && parsed.activeFolderId.trim()
        ? parsed.activeFolderId
        : DEFAULT_SETTINGS.activeFolderId;

    return {
      themeMode: mode,
      dayStartHour: clampHour(Number(parsed.dayStartHour), DEFAULT_SETTINGS.dayStartHour),
      nightStartHour: clampHour(Number(parsed.nightStartHour), DEFAULT_SETTINGS.nightStartHour),
      fontSize: clampFontSize(Number(parsed.fontSize ?? DEFAULT_SETTINGS.fontSize)),
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      lastActiveDocId: typeof parsed.lastActiveDocId === 'string' ? parsed.lastActiveDocId : null,
      activeFolderId,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function createStarterDocument(): DocumentItem {
  const now = Date.now();
  return {
    id: createDocumentId(),
    title: '여백에서 시작하는 글쓰기',
    content: [
      '불필요한 장식을 덜어낸 조용한 글쓰기 공간입니다.',
      '',
      '적어 내려가는 모든 문장은 잠시 숨을 고르는 사이에 자동으로 저장됩니다.',
      '낮에는 따뜻한 종이 질감의 웜 스톤으로, 저녁에는 눈의 피로를 줄여 주는 소프트 차콜로 자연스럽게 바뀝니다.',
      '',
      '• 새 글 만들기: Ctrl/Cmd + N',
      '• 목록 숨기기(집중 모드): Ctrl/Cmd + \\',
      '• 폴더 정리·검색·상단 고정: 왼쪽 내 저장소에서 간편하게 관리',
      '• 파일 저장 및 전체 ZIP 백업: 상단 내보내기 또는 사이드바 하단 백업 버튼',
      '',
      '이 글은 자유롭게 지우거나 바로 덮어써도 좋습니다.',
    ].join('\n'),
    createdAt: now,
    updatedAt: now,
    fileFormat: 'txt',
    folderId: null,
    pinned: false,
  };
}

export function createBlankDocument(folderId: string | null = null): DocumentItem {
  const now = Date.now();
  return {
    id: createDocumentId(),
    title: '',
    content: '',
    createdAt: now,
    updatedAt: now,
    fileFormat: 'txt',
    folderId,
    pinned: false,
  };
}

export async function loadAllDocuments(): Promise<DocumentItem[]> {
  const db = await openDatabase();
  if (!db) {
    return sortDocuments(readFallbackDocs());
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DOCS_STORE, 'readonly');
      const store = tx.objectStore(DOCS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const result = Array.isArray(req.result)
          ? (req.result as DocumentItem[]).map((doc) => normalizeDocument(doc))
          : [];
        if (result.length === 0) {
          const fallback = readFallbackDocs();
          resolve(sortDocuments(fallback));
          return;
        }
        resolve(sortDocuments(result));
      };
      req.onerror = () => resolve(sortDocuments(readFallbackDocs()));
    } catch {
      resolve(sortDocuments(readFallbackDocs()));
    }
  });
}

export async function persistDocument(doc: DocumentItem, allDocs?: DocumentItem[]): Promise<void> {
  const normalized = normalizeDocument(doc);
  // Always mirror compact backup in localStorage when small enough, for instant resilience
  if (allDocs) {
    writeFallbackDocs(allDocs);
  }

  const db = await openDatabase();
  if (!db) {
    if (!allDocs) {
      const existing = readFallbackDocs();
      const idx = existing.findIndex((item) => item.id === normalized.id);
      if (idx >= 0) existing[idx] = normalized;
      else existing.unshift(normalized);
      writeFallbackDocs(existing);
    }
    return;
  }

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(DOCS_STORE, 'readwrite');
      tx.objectStore(DOCS_STORE).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save document'));
    } catch (error) {
      reject(error);
    }
  });
}

export async function persistAllDocuments(docs: DocumentItem[]): Promise<void> {
  const normalized = docs.map((doc) => normalizeDocument(doc));
  writeFallbackDocs(normalized);

  const db = await openDatabase();
  if (!db) return;

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(DOCS_STORE, 'readwrite');
      const store = tx.objectStore(DOCS_STORE);
      for (const doc of normalized) {
        store.put(doc);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save documents'));
    } catch (error) {
      reject(error);
    }
  });
}

export async function removeDocument(id: string, remainingDocs?: DocumentItem[]): Promise<void> {
  if (remainingDocs) {
    writeFallbackDocs(remainingDocs);
  }

  const db = await openDatabase();
  if (!db) {
    if (!remainingDocs) {
      writeFallbackDocs(readFallbackDocs().filter((d) => d.id !== id));
    }
    return;
  }

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(DOCS_STORE, 'readwrite');
      tx.objectStore(DOCS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete document'));
    } catch (error) {
      reject(error);
    }
  });
}

export async function loadAllFolders(): Promise<FolderItem[]> {
  const db = await openDatabase();
  if (!db) {
    return sortFolders(readFallbackFolders());
  }

  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(FOLDERS_STORE)) {
        resolve(sortFolders(readFallbackFolders()));
        return;
      }
      const tx = db.transaction(FOLDERS_STORE, 'readonly');
      const store = tx.objectStore(FOLDERS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const result = Array.isArray(req.result)
          ? (req.result as FolderItem[]).map((f) => normalizeFolder(f))
          : [];
        if (result.length === 0) {
          resolve(sortFolders(readFallbackFolders()));
          return;
        }
        resolve(sortFolders(result));
      };
      req.onerror = () => resolve(sortFolders(readFallbackFolders()));
    } catch {
      resolve(sortFolders(readFallbackFolders()));
    }
  });
}

export async function persistFolder(folder: FolderItem, allFolders?: FolderItem[]): Promise<void> {
  const normalized = normalizeFolder(folder);
  if (allFolders) {
    writeFallbackFolders(allFolders);
  }

  const db = await openDatabase();
  if (!db || !db.objectStoreNames.contains(FOLDERS_STORE)) {
    if (!allFolders) {
      const existing = readFallbackFolders();
      const idx = existing.findIndex((item) => item.id === normalized.id);
      if (idx >= 0) existing[idx] = normalized;
      else existing.push(normalized);
      writeFallbackFolders(existing);
    }
    return;
  }

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(FOLDERS_STORE, 'readwrite');
      tx.objectStore(FOLDERS_STORE).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save folder'));
    } catch (error) {
      reject(error);
    }
  });
}

export async function removeFolder(id: string, remainingFolders?: FolderItem[]): Promise<void> {
  if (remainingFolders) {
    writeFallbackFolders(remainingFolders);
  }

  const db = await openDatabase();
  if (!db || !db.objectStoreNames.contains(FOLDERS_STORE)) {
    if (!remainingFolders) {
      writeFallbackFolders(readFallbackFolders().filter((f) => f.id !== id));
    }
    return;
  }

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(FOLDERS_STORE, 'readwrite');
      tx.objectStore(FOLDERS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete folder'));
    } catch (error) {
      reject(error);
    }
  });
}
