import type { DocumentItem, FolderFilter, FolderItem } from '../types';
import { createDocumentId, sanitizeFilename } from './text';
import type { ZipFileEntry } from './zip';

/**
 * Generates a unique folder ID safely across all browsers.
 */
export function createFolderId(): string {
  return `fld_${createDocumentId()}`;
}

/**
 * Normalizes a document record (including legacy v1.0 records) without data loss.
 */
export function normalizeDocument(doc: DocumentItem): DocumentItem {
  return {
    ...doc,
    title: typeof doc.title === 'string' ? doc.title : '',
    content: typeof doc.content === 'string' ? doc.content : '',
    createdAt: typeof doc.createdAt === 'number' ? doc.createdAt : Date.now(),
    updatedAt: typeof doc.updatedAt === 'number' ? doc.updatedAt : Date.now(),
    folderId: typeof doc.folderId === 'string' && doc.folderId.trim() ? doc.folderId : null,
    pinned: Boolean(doc.pinned),
  };
}

/**
 * Normalizes a folder record.
 */
export function normalizeFolder(folder: FolderItem): FolderItem {
  const now = Date.now();
  return {
    id: folder.id,
    name: typeof folder.name === 'string' && folder.name.trim() ? folder.name.trim() : '새 폴더',
    createdAt: typeof folder.createdAt === 'number' ? folder.createdAt : now,
    updatedAt: typeof folder.updatedAt === 'number' ? folder.updatedAt : now,
  };
}

/**
 * Sorts documents: pinned first, then most recently updated.
 */
export function sortDocuments(docs: DocumentItem[]): DocumentItem[] {
  return [...docs].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return b.updatedAt - a.updatedAt;
  });
}

/**
 * Sorts folders in stable creation order.
 */
export function sortFolders(folders: FolderItem[]): FolderItem[] {
  return [...folders].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Creates a new custom folder with a cleaned name.
 */
export function createFolderItem(rawName: string, now = Date.now()): FolderItem | null {
  const name = rawName.trim();
  if (!name) return null;
  return {
    id: createFolderId(),
    name,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Renames a folder in a list if the new name is non-empty.
 */
export function renameFolderInList(
  folders: FolderItem[],
  folderId: string,
  rawName: string,
  now = Date.now()
): FolderItem[] {
  const nextName = rawName.trim();
  if (!nextName) return folders;
  return folders.map((folder) =>
    folder.id === folderId ? { ...folder, name: nextName, updatedAt: now } : folder
  );
}

/**
 * Safely deletes a folder WITHOUT deleting any documents.
 * Documents inside the deleted folder are moved back to unfiled (folderId: null).
 */
export function deleteFolderSafely(
  folders: FolderItem[],
  docs: DocumentItem[],
  folderId: string
): { folders: FolderItem[]; docs: DocumentItem[]; movedCount: number } {
  let movedCount = 0;
  const nextFolders = folders.filter((folder) => folder.id !== folderId);
  const nextDocs = docs.map((doc) => {
    if (doc.folderId === folderId) {
      movedCount += 1;
      return { ...doc, folderId: null };
    }
    return doc;
  });

  return {
    folders: nextFolders,
    docs: sortDocuments(nextDocs),
    movedCount,
  };
}

/**
 * Assigns a document to a folder (or null for unfiled).
 */
export function moveDocumentToFolder(
  docs: DocumentItem[],
  docId: string,
  folderId: string | null
): DocumentItem[] {
  return docs.map((doc) => (doc.id === docId ? { ...doc, folderId } : doc));
}

/**
 * Toggles the pinned status of a document and re-sorts.
 */
export function toggleDocumentPin(docs: DocumentItem[], docId: string): DocumentItem[] {
  const updated = docs.map((doc) =>
    doc.id === docId ? { ...doc, pinned: !Boolean(doc.pinned) } : doc
  );
  return sortDocuments(updated);
}

/**
 * Filters documents by folder view and real-time search query (title or content),
 * preserving pinned-first + recency sort order.
 */
export function filterDocuments(
  docs: DocumentItem[],
  folderFilter: FolderFilter,
  searchQuery: string
): DocumentItem[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filtered = docs.filter((doc) => {
    if (folderFilter === 'unfiled') {
      if (doc.folderId) return false;
    } else if (folderFilter !== 'all') {
      if (doc.folderId !== folderFilter) return false;
    }

    if (!normalizedQuery) return true;
    const titleMatch = doc.title.toLowerCase().includes(normalizedQuery);
    const contentMatch = doc.content.toLowerCase().includes(normalizedQuery);
    return titleMatch || contentMatch;
  });

  return sortDocuments(filtered);
}

/**
 * Computes document counts for All, Unfiled, and each custom folder.
 */
export function countDocumentsByFolder(
  docs: DocumentItem[],
  folders: FolderItem[]
): { all: number; unfiled: number; byFolder: Record<string, number> } {
  const validFolderIds = new Set(folders.map((f) => f.id));
  const byFolder: Record<string, number> = {};
  for (const folder of folders) {
    byFolder[folder.id] = 0;
  }

  let unfiled = 0;
  for (const doc of docs) {
    if (doc.folderId && validFolderIds.has(doc.folderId)) {
      byFolder[doc.folderId] += 1;
    } else {
      unfiled += 1;
    }
  }

  return {
    all: docs.length,
    unfiled,
    byFolder,
  };
}

/**
 * Builds folder-structured ZIP entries for full vault backup.
 * Deduplicates colliding paths within the same folder so no document is ever overwritten.
 */
export function buildVaultZipEntries(
  docs: DocumentItem[],
  folders: FolderItem[]
): ZipFileEntry[] {
  const folderMap = new Map<string, string>();
  for (const folder of folders) {
    folderMap.set(folder.id, sanitizeFilename(folder.name));
  }

  const usedPaths = new Set<string>();
  const entries: ZipFileEntry[] = [];

  for (const doc of docs) {
    const ext = doc.fileFormat === 'md' ? 'md' : 'txt';
    const baseName = sanitizeFilename(doc.title);
    const folderPrefix =
      doc.folderId && folderMap.has(doc.folderId) ? `${folderMap.get(doc.folderId)}/` : '';

    let candidate = `${folderPrefix}${baseName}.${ext}`;
    let counter = 2;
    while (usedPaths.has(candidate.toLowerCase())) {
      candidate = `${folderPrefix}${baseName} (${counter}).${ext}`;
      counter += 1;
    }
    usedPaths.add(candidate.toLowerCase());

    const payload = doc.content.length > 0 ? doc.content : doc.title;
    entries.push({
      path: candidate,
      content: payload,
      modifiedAt: doc.updatedAt,
    });
  }

  return entries;
}
