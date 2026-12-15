import type { DocumentItem, ExportFormat } from '../types';
import { parseFilename, sanitizeFilename } from '../utils/text';

export interface OpenedFileResult {
  title: string;
  content: string;
  format: ExportFormat;
  filePath?: string;
}

export interface ExportFileResult {
  exported: boolean;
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
 * - Browser / iPad Safari PWA: triggers a clean UTF-8 file download.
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
      return { exported: false };
    }

    await writeTextFile(targetPath, payload);
    return {
      exported: true,
      filePath: targetPath,
      filename: parseFilename(targetPath).basename,
    };
  }

  const mimeType =
    format === 'md'
      ? 'text/markdown;charset=utf-8'
      : 'text/plain;charset=utf-8';
  const blob = new Blob([payload], { type: mimeType });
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
  }, 1000);

  return {
    exported: true,
    filename,
  };
}
