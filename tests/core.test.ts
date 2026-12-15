import { describe, expect, it } from 'vitest';
import {
  countCharacters,
  extractSnippet,
  formatCharacterCount,
  parseFilename,
  sanitizeFilename,
} from '../src/utils/text';
import { clampFontSize, clampHour, resolveTheme } from '../src/utils/theme';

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
