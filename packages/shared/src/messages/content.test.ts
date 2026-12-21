import { describe, expect, it } from 'vitest';
import { MessageBodyError, codePointLength, normalizeMessageBody, previewText } from './content.ts';

function refusal(raw: string): string | null {
  try {
    normalizeMessageBody(raw);
  } catch (error) {
    expect(error).toBeInstanceOf(MessageBodyError);
    return error instanceof MessageBodyError ? error.code : null;
  }
  return null;
}

describe('normalizeMessageBody', () => {
  it('normalises to NFC', () => {
    expect(normalizeMessageBody('e\u0301')).toBe('\u00e9');
    expect(normalizeMessageBody('\u00e9')).toBe('\u00e9');
  });

  it('refuses a NUL', () => {
    expect(refusal('a\u0000b')).toBe('invalid_format');
    expect(refusal('\u0000')).toBe('invalid_format');
  });

  it('trims both ends and keeps inner line breaks', () => {
    expect(normalizeMessageBody('  hi\n\nthere \t\n')).toBe('hi\n\nthere');
  });

  it('an empty or blank body is no body', () => {
    expect(normalizeMessageBody('')).toBeNull();
    expect(normalizeMessageBody('   ')).toBeNull();
    expect(normalizeMessageBody('\n\t ')).toBeNull();
  });

  it('accepts 2,000 code points', () => {
    expect(normalizeMessageBody('a'.repeat(2000))).toBe('a'.repeat(2000));
  });

  it('refuses 2,001 code points', () => {
    expect(refusal('a'.repeat(2001))).toBe('too_long');
  });

  it('counts an emoji as one', () => {
    const emoji = '\u{1F600}';
    expect(emoji.repeat(2000).length).toBe(4000);
    expect(normalizeMessageBody(emoji.repeat(2000))).toBe(emoji.repeat(2000));
    expect(refusal(emoji.repeat(2001))).toBe('too_long');
    expect(codePointLength(emoji)).toBe(1);
  });

  it('measures after trimming', () => {
    expect(normalizeMessageBody('  ' + 'a'.repeat(2000) + '  ')).toBe('a'.repeat(2000));
  });

  it('the error names itself and carries no input', () => {
    const error = new MessageBodyError('too_long');
    expect(error.name).toBe('MessageBodyError');
    expect(error.message).toBe('message body refused');
    expect(error).toBeInstanceOf(Error);
  });
});

describe('previewText', () => {
  it('previewText collapses runs of line breaks', () => {
    expect(previewText('a\n\n\r\nb\u2028c', 140, 'collapse')).toBe('a b c');
    expect(previewText('a\r\rb\u2029\u2029c', 140, 'collapse')).toBe('a b c');
  });

  it('previewText replaces each line break', () => {
    expect(previewText('a\n\nb', 100, 'each')).toBe('a  b');
    expect(previewText('a\r\nb\u2028c', 100, 'each')).toBe('a b c');
  });

  it('previewText cuts by code points', () => {
    const emoji = '\u{1F600}';
    expect(previewText(emoji.repeat(150), 140, 'collapse')).toBe(emoji.repeat(140));
    expect(previewText('a'.repeat(100), 100, 'each')).toBe('a'.repeat(100));
    expect(previewText('a'.repeat(101), 100, 'each')).toBe('a'.repeat(100));
  });

  it('previewText neither trims nor adds an ellipsis', () => {
    expect(previewText(' a\nb ', 140, 'collapse')).toBe(' a b ');
    expect(previewText('abc', 2, 'collapse')).toBe('ab');
  });
});
