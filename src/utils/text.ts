export interface CharacterCount {
  withSpaces: number;
  withoutSpaces: number;
}

/**
 * Counts characters accurately for Korean and Unicode text.
 * Normalizes CRLF to LF so Windows line endings are never double-counted.
 */
export function countCharacters(text: string): CharacterCount {
  if (!text) {
    return { withSpaces: 0, withoutSpaces: 0 };
  }
  const normalized = text.replace(/\r\n?/g, '\n');
  const withSpaces = Array.from(normalized).length;
  const withoutSpaces = Array.from(normalized.replace(/\s+/g, '')).length;
  return { withSpaces, withoutSpaces };
}

/**
 * Formats live footer count: "공백 포함 N자 · 공백 제외 M자"
 */
export function formatCharacterCount(text: string): string {
  const { withSpaces, withoutSpaces } = countCharacters(text);
  return `공백 포함 ${withSpaces.toLocaleString('ko-KR')}자 · 공백 제외 ${withoutSpaces.toLocaleString('ko-KR')}자`;
}

/**
 * Extracts a clean one-line preview snippet for the sidebar document list.
 */
export function extractSnippet(content: string, maxLength = 42): string {
  const cleaned = content.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '내용 없음';
  const chars = Array.from(cleaned);
  if (chars.length <= maxLength) return cleaned;
  return `${chars.slice(0, maxLength).join('')}…`;
}

/**
 * Formats a calm Korean timestamp for the sidebar list.
 */
export function formatTimestamp(timestamp: number, now = Date.now()): string {
  const diffMs = Math.max(0, now - timestamp);
  const diffMin = Math.floor(diffMs / 60_000);

  if (diffMin < 1) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;

  const date = new Date(timestamp);
  const today = new Date(now);
  const isSameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();

  if (isSameDay) {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `오늘 ${hh}:${mm}`;
  }

  const isSameYear = date.getFullYear() === today.getFullYear();
  if (isSameYear) {
    return `${date.getMonth() + 1}월 ${date.getDate()}일`;
  }

  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Sanitizes a document title into a safe cross-platform filename.
 */
export function sanitizeFilename(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  const cleaned = trimmed
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || '제목 없는 글';
}

/**
 * Extracts a clean title and format hint from a file path or filename.
 */
export function parseFilename(filePathOrName: string): {
  title: string;
  format: 'txt' | 'md';
  basename: string;
} {
  const basename = filePathOrName.split(/[\\/]/).pop() || filePathOrName;
  const lower = basename.toLowerCase();
  const format: 'txt' | 'md' = lower.endsWith('.md') || lower.endsWith('.markdown') ? 'md' : 'txt';
  const title = basename.replace(/\.(txt|md|markdown)$/i, '').trim() || '제목 없는 글';
  return { title, format, basename };
}

/**
 * Generates a unique local document ID without requiring crypto.randomUUID on older Safari.
 */
export function createDocumentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
