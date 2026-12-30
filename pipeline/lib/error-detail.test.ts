import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ERROR_MESSAGE_MAX, errorDetail, maskErrorMessage } from './error-detail.ts';

function withCode(message: string, code: unknown): Error {
  return Object.assign(new Error(message), { code });
}

function thrown(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
  }
  throw new Error('the call did not throw an error');
}

describe('errorDetail', () => {
  it('gives the code and message of a reset socket, whose class is only Error', () => {
    expect(errorDetail(withCode('aborted', 'ECONNRESET'))).toEqual({
      errorCode: 'ECONNRESET',
      errorMessage: 'aborted',
    });
  });

  it('gives the code and message of a cut gzip body', () => {
    const cut = gzipSync(Buffer.from('{"a":1}\n'.repeat(100))).subarray(0, 20);
    const error = thrown(() => gunzipSync(cut));
    expect(error.name).toBe('Error');
    expect(errorDetail(error)).toEqual({
      errorCode: 'Z_BUF_ERROR',
      errorMessage: 'unexpected end of file',
    });
  });

  it('gives the message of an error with no code, and an empty one for none', () => {
    expect(errorDetail(new Error('the store returned a body that is not a stream'))).toEqual({
      errorMessage: 'the store returned a body that is not a stream',
    });
    expect(errorDetail(new Error())).toEqual({ errorMessage: '' });
  });

  it('leaves out a code that is not a bare upper-case identifier', () => {
    for (const code of ['not a code', 'econnreset', 42, '', 'A'.repeat(65)]) {
      expect(errorDetail(withCode('failed', code))).toEqual({ errorMessage: 'failed' });
    }
  });

  it('gives the class and code of the cause, never its message', () => {
    const cause = Object.assign(new Error('other side closed at 12 Elm Street'), {
      name: 'SocketError',
      code: 'UND_ERR_SOCKET',
    });
    expect(errorDetail(new TypeError('fetch failed', { cause }))).toEqual({
      errorMessage: 'fetch failed',
      causeClass: 'SocketError',
      causeCode: 'UND_ERR_SOCKET',
    });
  });

  it("gives a zod error's issue paths and codes, never their values", () => {
    const Row = z.strictObject({
      results: z.array(z.strictObject({ name: z.string(), votes: z.int() })),
      party: z.string().min(1),
      notes: z.record(z.string(), z.int()),
    });
    const parsed = Row.safeParse({
      results: [
        { name: 'Pat Fixture', votes: 3 },
        { name: 'Sam Fixture', votes: '12 Fixture Street' },
      ],
      party: '',
      notes: { 'Pat Fixture': 'x', Fixture: 'y' },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const detail = errorDetail(parsed.error);
    expect(detail.errorMessage).toBe(
      'path results[1].votes code invalid_type expected number; path party code too_small minimum 1; ' +
        'path notes.[key] code invalid_type expected number; 1 more',
    );
    expect(detail.errorMessage).not.toContain('Fixture');
  });

  it('prints path, code, and masked message for a root-path custom ZodError', () => {
    const Row = z
      .strictObject({
        election_date: z.string(),
        term_end: z.string(),
      })
      .refine((row) => row.election_date < row.term_end, {
        message: 'election_date must precede term_end for "Fixture Row"',
      });
    const parsed = Row.safeParse({
      election_date: '2026-11-03',
      term_end: '2026-01-01',
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const detail = errorDetail(parsed.error);
    expect(detail.errorMessage).toBe(
      'path (root) code custom message election_date must precede term_end for [value]',
    );
    expect(detail.errorMessage).not.toContain('Fixture Row');
  });

  it('counts the issues of a zod error past the first three', () => {
    const parsed = z
      .array(z.string().max(2))
      .safeParse(['abc', 'abcd', 'abcde', 'abcdef', 'abcdefg']);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(errorDetail(parsed.error).errorMessage).toBe(
      'path [0] code too_big maximum 2; path [1] code too_big maximum 2; path [2] code too_big maximum 2; 2 more',
    );
  });

  it('gives nothing for a thrown value that is not an error', () => {
    expect(errorDetail('boom')).toEqual({});
    expect(errorDetail(null)).toEqual({});
  });

  it('gives nothing when reading the error throws', () => {
    const error = new Error('x');
    Object.defineProperty(error, 'message', {
      get() {
        throw new Error('unreadable');
      },
    });
    expect(errorDetail(error)).toEqual({});
  });
});

describe('maskErrorMessage', () => {
  it('masks a quoted value', () => {
    expect(maskErrorMessage('invalid input syntax for type integer: "12 Main St"')).toBe(
      'invalid input syntax for type integer: [value]',
    );
    expect(maskErrorMessage("ENOENT: no such file or directory, open '/x/va.yaml'")).toBe(
      'ENOENT: no such file or directory, open [value]',
    );
  });

  it('masks a quoted value that holds quotes of its own whole', () => {
    const error = thrown(() => JSON.parse('{"name":"Jane Roe","city":"Richmond"'));
    const masked = maskErrorMessage(error.message);
    expect(masked).toContain('[value]');
    expect(masked).not.toMatch(/Jane|Roe|Richmond/);
  });

  it('masks a quoted value to the end when nothing closes it', () => {
    expect(maskErrorMessage('value is "12 Main')).toBe('value is [value]');
  });

  it('keeps an apostrophe inside a word', () => {
    expect(maskErrorMessage("the state's file has no row")).toBe("the state's file has no row");
  });

  it('masks coordinates however they are separated', () => {
    expect(maskErrorMessage('Self-intersection at or near point -77.4360 37.5407')).toBe(
      'Self-intersection at or near point [number] [number]',
    );
    expect(maskErrorMessage('ring (37.54,-77.43) is open')).toBe(
      'ring ([number],[number]) is open',
    );
  });

  it('keeps a dotted run for redact() and a plain number', () => {
    expect(maskErrorMessage('connect ECONNREFUSED 151.101.1.140:443 after 3 tries')).toBe(
      'connect ECONNREFUSED 151.101.1.140:443 after 3 tries',
    );
    expect(maskErrorMessage('node 24.22.3 at line 12')).toBe('node 24.22.3 at line 12');
  });

  it('masks a street address and a post office box', () => {
    expect(maskErrorMessage('no unit for 1200 East Main Street, Richmond')).toBe(
      'no unit for [address], Richmond',
    );
    expect(maskErrorMessage('no unit for P.O. Box 1475')).toBe('no unit for [address]');
  });

  it('joins lines and cuts a long message', () => {
    expect(maskErrorMessage('first\n  second\tthird ')).toBe('first second third');
    const long = maskErrorMessage(`no row ${'x'.repeat(500)}`);
    expect(long).toHaveLength(ERROR_MESSAGE_MAX);
    expect(long.endsWith('…')).toBe(true);
  });
});
