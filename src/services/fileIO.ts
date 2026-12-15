import type { DocumentItem, ExportFormat, FolderItem } from '../types';
import { parseFilename, sanitizeFilename } from '../utils/text';
import { buildVaultZipEntries } from '../utils/vault';
import { buildZipArchive } from '../utils/zip';

export interface OpenedFileResult {
  title: string;
  content: string;
  format: ExportFormat;
  filePath?: string;
}

export interface ExportFileResult {
  exported: boolean;
  cancelled?: boolean;
  shared?: boolean;
  filePath?: string;
  filename?: string;
}

/**
 * Detects whether the app is running inside the Tauri 2.0 desktop shell.
 */
export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

/**
 * Detects iOS / iPadOS Safari & PWA (including iPadOS 13+ reporting Macintosh UA).
 */
export function isAppleMobileOrTablet(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { name?: string }).name === 'AbortError';
}

function canShareFiles(files: File[]): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();

  setTimeout(() => {
    URL.revokeObjectURL(url);
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
  }, 1500);
}

/**
 * Opens a .txt or .md file.
 * - Tauri desktop: native open dialog + fs read (returns linked filePath for direct disk autosave).
 * - Browser / iPad PWA: graceful file input picker.
 */
export async function openTextFile(): Promise<OpenedFileResult | null> {
  if (isTauriRuntime()) {
    const [{ open }, { readTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);

    const selected = await open({
      multiple: false,
      directory: false,
      title: '문서 열기',
      filters: [
        {
          name: '텍스트 / 마크다운',
          extensions: ['txt', 'md', 'markdown'],
        },
      ],
    });

    if (!selected || typeof selected !== 'string') {
      return null;
    }

    const content = await readTextFile(selected);
    const { title, format } = parseFilename(selected);
    return {
      title,
      content,
      format,
      filePath: selected,
    };
  }

  return openFileViaBrowserInput();
}

/**
 * Reads a File object (e.g. from drag-and-drop or file input).
 */
export async function readBrowserFile(file: File): Promise<OpenedFileResult> {
  const content = await file.text();
  const { title, format } = parseFilename(file.name);
  return { title, content, format };
}

function openFileViaBrowserInput(): Promise<OpenedFileResult | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.txt,.md,.markdown,text/plain,text/markdown';
    input.style.position = 'fixed';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';
    input.style.left = '-9999px';

    let settled = false;
    const cleanup = () => {
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
      window.removeEventListener('focus', onWindowFocus);
    };

    const finish = (value: OpenedFileResult | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onWindowFocus = () => {
      // If the user cancels the native picker, resolve null after a brief grace window
      setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          finish(null);
        }
      }, 350);
    };

    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      try {
        const result = await readBrowserFile(file);
        finish(result);
      } catch {
        finish(null);
      }
    });

    input.addEventListener('cancel', () => finish(null));
    window.addEventListener('focus', onWindowFocus);

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Writes text directly to a linked local disk file (Tauri desktop runtime only).
 */
export async function saveLinkedLocalFile(filePath: string, content: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const { writeTextFile } = await import('@tauri-apps/plugin-fs');
  await writeTextFile(filePath, content);
}

/**
 * Exports or saves a document as .txt or .md.
 * - Tauri desktop: opens native Save As dialog, writes UTF-8 text, and returns filePath to link future autosaves.
 * - iOS / iPadOS & browsers supporting Web Share with files: opens native Share Sheet ("파일에 저장 / Save to Files")
 *   instead of Safari navigating to a raw text blob page.
 * - Other desktop browsers: triggers a clean file download via application/octet-stream.
 */
export async function exportTextFile(
  doc: DocumentItem,
  format: ExportFormat
): Promise<ExportFileResult> {
  const baseName = sanitizeFilename(doc.title);
  const filename = `${baseName}.${format}`;
  const payload = doc.content.length > 0 ? doc.content : doc.title;

  if (isTauriRuntime()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);

    const filterLabel = format === 'md' ? '마크다운 문서 (*.md)' : '텍스트 문서 (*.txt)';
    const targetPath = await save({
      title: '문서 저장',
      defaultPath: doc.filePath || filename,
      filters: [
        {
          name: filterLabel,
          extensions: [format],
        },
      ],
    });

    if (!targetPath) {
      return { exported: false, cancelled: true };
    }

    await writeTextFile(targetPath, payload);
    return {
      exported: true,
      filePath: targetPath,
      filename: parseFilename(targetPath).basename,
    };
  }

  // Prefer native Share Sheet on iOS/iPadOS and browsers supporting navigator.canShare({ files })
  if (typeof File !== 'undefined') {
    const shareFile = new File([payload], filename, {
      type: 'text/plain;charset=utf-8',
    });

    if (canShareFiles([shareFile])) {
      try {
        await navigator.share({
          files: [shareFile],
          title: doc.title.trim() || baseName,
        });
        return {
          exported: true,
          shared: true,
          filename,
        };
      } catch (error) {
        if (isAbortError(error)) {
          return { exported: false, cancelled: true };
        }
        // Non-abort error (e.g. gesture restriction): fall through to clean download
      }
    }
  }

  const blob = new Blob([payload], { type: 'application/octet-stream' });
  triggerBlobDownload(blob, filename);

  return {
    exported: true,
    filename,
  };
}

function formatBackupDateStamp(now = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

/**
 * Exports the entire vault (all documents organized into their folders) as a UTF-8 .zip archive.
 * - Tauri desktop: native Save As dialog + binary writeFile(Uint8Array).
 * - iPadOS / iOS: native Share Sheet with File so user can tap "Save to Files".
 * - Desktop browsers: clean .zip download.
 */
export async function exportVaultZip(
  docs: DocumentItem[],
  folders: FolderItem[]
): Promise<ExportFileResult> {
  const entries = buildVaultZipEntries(docs, folders);
  const zipBytes = buildZipArchive(entries);
  const filename = `여백-전체백업-${formatBackupDateStamp()}.zip`;

  if (isTauriRuntime()) {
    const [{ save }, { writeFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);

    const targetPath = await save({
      title: '전체 백업 저장 (.zip)',
      defaultPath: filename,
      filters: [
        {
          name: 'ZIP 백업 파일 (*.zip)',
          extensions: ['zip'],
        },
      ],
    });

    if (!targetPath) {
      return { exported: false, cancelled: true };
    }

    await writeFile(targetPath, zipBytes);
    return {
      exported: true,
      filePath: targetPath,
      filename: parseFilename(targetPath).basename,
    };
  }

  if (isAppleMobileOrTablet() && typeof File !== 'undefined') {
    const zipFile = new File([zipBytes], filename, { type: 'application/zip' });
    if (canShareFiles([zipFile])) {
      try {
        await navigator.share({
          files: [zipFile],
          title: filename,
        });
        return {
          exported: true,
          shared: true,
          filename,
        };
      } catch (error) {
        if (isAbortError(error)) {
          return { exported: false, cancelled: true };
        }
      }
    }
  }

  const blob = new Blob([zipBytes], { type: 'application/zip' });
  triggerBlobDownload(blob, filename);

  return {
    exported: true,
    filename,
  };
}
