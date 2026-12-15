import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type DocumentItem,
  type ThemeMode,
} from '../types';
import { createDocumentId } from '../utils/text';
import { clampFontSize, clampHour } from '../utils/theme';

const DB_NAME = 'calm-writer-db';
const DB_VERSION = 1;
const DOCS_STORE = 'documents';
const SETTINGS_KEY = 'calm-writer:settings:v1';
const DOCS_FALLBACK_KEY = 'calm-writer:docs:v1';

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
    return Array.isArray(parsed) ? parsed : [];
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

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const mode: ThemeMode =
      parsed.themeMode === 'auto' || parsed.themeMode === 'day' || parsed.themeMode === 'night'
        ? parsed.themeMode
        : DEFAULT_SETTINGS.themeMode;

    return {
      themeMode: mode,
      dayStartHour: clampHour(Number(parsed.dayStartHour), DEFAULT_SETTINGS.dayStartHour),
      nightStartHour: clampHour(Number(parsed.nightStartHour), DEFAULT_SETTINGS.nightStartHour),
      fontSize: clampFontSize(Number(parsed.fontSize ?? DEFAULT_SETTINGS.fontSize)),
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      lastActiveDocId: typeof parsed.lastActiveDocId === 'string' ? parsed.lastActiveDocId : null,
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
      '• 파일로 저장 및 내보내기: 상단 내보내기 버튼 또는 Ctrl/Cmd + S',
      '',
      '이 글은 자유롭게 지우거나 바로 덮어써도 좋습니다.',
    ].join('\n'),
    createdAt: now,
    updatedAt: now,
    fileFormat: 'txt',
  };
}

export function createBlankDocument(): DocumentItem {
  const now = Date.now();
  return {
    id: createDocumentId(),
    title: '',
    content: '',
    createdAt: now,
    updatedAt: now,
    fileFormat: 'txt',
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
        const result = Array.isArray(req.result) ? (req.result as DocumentItem[]) : [];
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
  // Always mirror compact backup in localStorage when small enough, for instant resilience
  if (allDocs) {
    writeFallbackDocs(allDocs);
  }

  const db = await openDatabase();
  if (!db) {
    if (!allDocs) {
      const existing = readFallbackDocs();
      const idx = existing.findIndex((item) => item.id === doc.id);
      if (idx >= 0) existing[idx] = doc;
      else existing.unshift(doc);
      writeFallbackDocs(existing);
    }
    return;
  }

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(DOCS_STORE, 'readwrite');
      tx.objectStore(DOCS_STORE).put(doc);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save document'));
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

export function sortDocuments(docs: DocumentItem[]): DocumentItem[] {
  return [...docs].sort((a, b) => b.updatedAt - a.updatedAt);
}
