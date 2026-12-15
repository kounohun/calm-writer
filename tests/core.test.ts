import { describe, expect, it } from 'vitest';
import type { DocumentItem, FolderItem } from '../src/types';
import {
  countCharacters,
  extractSnippet,
  formatCharacterCount,
  parseFilename,
  sanitizeFilename,
} from '../src/utils/text';
import { clampFontSize, clampHour, resolveTheme } from '../src/utils/theme';
import {
  buildVaultZipEntries,
  countDocumentsByFolder,
  createFolderItem,
  deleteFolderSafely,
  filterDocuments,
  moveDocumentToFolder,
  normalizeDocument,
  renameFolderInList,
  sortDocuments,
  toggleDocumentPin,
} from '../src/utils/vault';
import { buildZipArchive, computeCrc32 } from '../src/utils/zip';

describe('character counting', () => {
  it('counts Korean text with and without spaces accurately', () => {
    expect(countCharacters('')).toEqual({ withSpaces: 0, withoutSpaces: 0 });
    expect(countCharacters('여백 글쓰기')).toEqual({ withSpaces: 6, withoutSpaces: 5 });
    expect(countCharacters('첫째 줄\r\n둘째 줄\n셋째 줄')).toEqual({
      withSpaces: 14,
      withoutSpaces: 9,
    });
  });

  it('formats Korean footer label cleanly', () => {
    expect(formatCharacterCount('안녕 하세요')).toBe('공백 포함 6자 · 공백 제외 5자');
  });
});

describe('text & filename helpers', () => {
  it('sanitizes unsafe path characters', () => {
    expect(sanitizeFilename('2026: 일기 / 메모*?')).toBe('2026 일기 메모');
    expect(sanitizeFilename('   ')).toBe('제목 없는 글');
  });

  it('parses title and format from filenames and Windows paths', () => {
    expect(parseFilename('C:\\Users\\demo\\Documents\\에세이.md')).toEqual({
      title: '에세이',
      format: 'md',
      basename: '에세이.md',
    });
    expect(parseFilename('/tmp/memo.txt')).toEqual({
      title: 'memo',
      format: 'txt',
      basename: 'memo.txt',
    });
  });

  it('creates clean single-line snippets', () => {
    expect(extractSnippet('  첫 줄\n\n둘째 줄  ')).toBe('첫 줄 둘째 줄');
    expect(extractSnippet('')).toBe('내용 없음');
  });
});

describe('time-based theme resolution & clamps', () => {
  const dateAt = (hour: number) => new Date(2026, 11, 15, hour, 30, 0);

  it('resolves auto mode using 07:00-19:00 day window by default', () => {
    expect(resolveTheme('auto', 7, 19, dateAt(6))).toBe('night');
    expect(resolveTheme('auto', 7, 19, dateAt(7))).toBe('day');
    expect(resolveTheme('auto', 7, 19, dateAt(14))).toBe('day');
    expect(resolveTheme('auto', 7, 19, dateAt(18))).toBe('day');
    expect(resolveTheme('auto', 7, 19, dateAt(19))).toBe('night');
    expect(resolveTheme('auto', 7, 19, dateAt(23))).toBe('night');
  });

  it('respects manual overrides and custom schedules', () => {
    expect(resolveTheme('day', 7, 19, dateAt(23))).toBe('day');
    expect(resolveTheme('night', 7, 19, dateAt(12))).toBe('night');
    expect(resolveTheme('auto', 9, 21, dateAt(8))).toBe('night');
    expect(resolveTheme('auto', 9, 21, dateAt(20))).toBe('day');
  });

  it('clamps font size (16-24) and hour (0-23)', () => {
    expect(clampFontSize(12)).toBe(16);
    expect(clampFontSize(19)).toBe(19);
    expect(clampFontSize(30)).toBe(24);
    expect(clampHour(-2, 7)).toBe(0);
    expect(clampHour(25, 19)).toBe(23);
  });
});

describe('v1.1 folder vault, pinning, search & migration', () => {
  const sampleDocs = (): DocumentItem[] => [
    {
      id: 'd1',
      title: '창간호 칼럼 초안',
      content: '가을 아침 햇살 아래 쓰는 첫 번째 원고입니다.',
      createdAt: 1000,
      updatedAt: 3000,
      folderId: 'f-article',
      pinned: false,
      fileFormat: 'md',
    },
    {
      id: 'd2',
      title: '장보기 메모',
      content: '원두, 우유, 사과',
      createdAt: 1000,
      updatedAt: 2000,
      folderId: 'f-memo',
      pinned: false,
      fileFormat: 'txt',
    },
    {
      id: 'd3',
      title: '핵심 편집 메모',
      content: '마감 일정 확인 및 인터뷰 질문지 정리',
      createdAt: 1000,
      updatedAt: 1500,
      folderId: null,
      pinned: true,
      fileFormat: 'txt',
    },
  ];

  const sampleFolders = (): FolderItem[] => [
    { id: 'f-article', name: '기사', createdAt: 100, updatedAt: 100 },
    { id: 'f-memo', name: '메모', createdAt: 200, updatedAt: 200 },
  ];

  it('migrates legacy v1.0 documents without data loss', () => {
    const legacyDoc = {
      id: 'legacy-1',
      title: '기존 문서',
      content: 'v1에서 작성한 소중한 글',
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
    } as DocumentItem;

    const normalized = normalizeDocument(legacyDoc);
    expect(normalized.id).toBe('legacy-1');
    expect(normalized.title).toBe('기존 문서');
    expect(normalized.content).toBe('v1에서 작성한 소중한 글');
    expect(normalized.folderId).toBeNull();
    expect(normalized.pinned).toBe(false);
  });

  it('creates, renames, counts, and safely deletes folders without deleting documents', () => {
    const created = createFolderItem('  에세이  ', 500);
    expect(created).not.toBeNull();
    expect(created?.name).toBe('에세이');
    expect(createFolderItem('   ')).toBeNull();

    const folders = [...sampleFolders(), created!];
    const renamed = renameFolderInList(folders, 'f-article', '특집 기사', 900);
    expect(renamed.find((f) => f.id === 'f-article')?.name).toBe('특집 기사');

    const docs = sampleDocs();
    const countsBefore = countDocumentsByFolder(docs, renamed);
    expect(countsBefore.all).toBe(3);
    expect(countsBefore.unfiled).toBe(1);
    expect(countsBefore.byFolder['f-article']).toBe(1);
    expect(countsBefore.byFolder['f-memo']).toBe(1);
    expect(countsBefore.byFolder[created!.id]).toBe(0);

    const deleted = deleteFolderSafely(renamed, docs, 'f-article');
    expect(deleted.folders.some((f) => f.id === 'f-article')).toBe(false);
    expect(deleted.movedCount).toBe(1);
    // All 3 documents are preserved; d1 is safely moved to unfiled (folderId: null)
    expect(deleted.docs).toHaveLength(3);
    expect(deleted.docs.find((d) => d.id === 'd1')?.folderId).toBeNull();
  });

  it('moves documents between folders and sorts pinned documents first', () => {
    const docs = sampleDocs();
    const sorted = sortDocuments(docs);
    // d3 is pinned even though its updatedAt (1500) is oldest
    expect(sorted.map((d) => d.id)).toEqual(['d3', 'd1', 'd2']);

    const afterPin = toggleDocumentPin(docs, 'd2');
    // Both d2 (updatedAt 2000) and d3 (updatedAt 1500) are pinned -> d2 first, then d3, then d1
    expect(afterPin.map((d) => d.id)).toEqual(['d2', 'd3', 'd1']);

    const moved = moveDocumentToFolder(afterPin, 'd3', 'f-article');
    expect(moved.find((d) => d.id === 'd3')?.folderId).toBe('f-article');
  });

  it('filters documents by folder view and real-time search across title and content', () => {
    const docs = sampleDocs();

    expect(filterDocuments(docs, 'all', '').map((d) => d.id)).toEqual(['d3', 'd1', 'd2']);
    expect(filterDocuments(docs, 'unfiled', '').map((d) => d.id)).toEqual(['d3']);
    expect(filterDocuments(docs, 'f-article', '').map((d) => d.id)).toEqual(['d1']);

    // Search in title
    expect(filterDocuments(docs, 'all', '메모').map((d) => d.id)).toEqual(['d3', 'd2']);
    // Search in content
    expect(filterDocuments(docs, 'all', '인터뷰').map((d) => d.id)).toEqual(['d3']);
    // Scoped search within folder
    expect(filterDocuments(docs, 'f-memo', '원두').map((d) => d.id)).toEqual(['d2']);
    expect(filterDocuments(docs, 'f-article', '원두')).toHaveLength(0);
  });
});

describe('UTF-8 ZIP vault backup generator', () => {
  it('computes standard IEEE 802.3 CRC32 accurately', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(computeCrc32(bytes)).toBe(0xcbf43926);
  });

  it('builds a valid ZIP archive preserving folder structure, UTF-8 Korean filenames, and deduplicating collisions', () => {
    const folders: FolderItem[] = [
      { id: 'f1', name: '기사 원고', createdAt: 100, updatedAt: 100 },
    ];
    const docs: DocumentItem[] = [
      {
        id: 'a',
        title: '겨울 에세이',
        content: '첫 번째 본문 내용',
        createdAt: 1000,
        updatedAt: 1700000000000,
        folderId: 'f1',
        fileFormat: 'md',
      },
      {
        id: 'b',
        title: '겨울 에세이',
        content: '두 번째 중복 제목 원고',
        createdAt: 1000,
        updatedAt: 1700000001000,
        folderId: 'f1',
        fileFormat: 'md',
      },
      {
        id: 'c',
        title: '빠른 메모',
        content: '미분류 루트 파일',
        createdAt: 1000,
        updatedAt: 1700000002000,
        folderId: null,
        fileFormat: 'txt',
      },
    ];

    const entries = buildVaultZipEntries(docs, folders);
    expect(entries.map((e) => e.path)).toEqual([
      '기사 원고/겨울 에세이.md',
      '기사 원고/겨울 에세이 (2).md',
      '빠른 메모.txt',
    ]);

    const zip = buildZipArchive(entries);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const decoder = new TextDecoder('utf-8');

    // Verify Local File Header signature (PK\x03\x04) & UTF-8 bit 11 flag (0x0800)
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);

    // Walk all local entries and verify filenames + payload contents
    const extracted: Array<{ name: string; content: string; flags: number }> = [];
    let offset = 0;
    while (offset < zip.length && view.getUint32(offset, true) === 0x04034b50) {
      const flags = view.getUint16(offset + 6, true);
      const dataLen = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLen + extraLen;

      const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLen));
      const content = decoder.decode(zip.subarray(dataStart, dataStart + dataLen));
      extracted.push({ name, content, flags });
      offset = dataStart + dataLen;
    }

    expect(extracted).toHaveLength(3);
    expect(extracted[0]).toMatchObject({
      name: '기사 원고/겨울 에세이.md',
      content: '첫 번째 본문 내용',
    });
    expect(extracted[1]).toMatchObject({
      name: '기사 원고/겨울 에세이 (2).md',
      content: '두 번째 중복 제목 원고',
    });
    expect(extracted[2]).toMatchObject({
      name: '빠른 메모.txt',
      content: '미분류 루트 파일',
    });
    expect(extracted.every((e) => (e.flags & 0x0800) === 0x0800)).toBe(true);

    // Verify Central Directory signature (PK\x01\x02) follows local headers
    expect(view.getUint32(offset, true)).toBe(0x02014b50);

    // Verify End of Central Directory signature (PK\x05\x06) at tail
    const eocdOffset = zip.length - 22;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    expect(view.getUint16(eocdOffset + 10, true)).toBe(3);
  });
});
