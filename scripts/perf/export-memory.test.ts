import { describe, expect, it } from 'vitest';
import {
  EXPORT_LIMITS,
  ExportArgsError,
  exportMarkdown,
  missedExportLimits,
  parseExportArgs,
} from './export-memory.ts';
import type { ExportReport, ExportResult } from './export-memory.ts';
import { FULL_ACCOUNT, shareOf } from './full-account.ts';

const SERVER = 'postgres://citizenrun:citizenrun@127.0.0.1:5432/citizenrun';

describe('the arguments', () => {
  it('have the full account by default', () => {
    expect(parseExportArgs(['--server-url', SERVER])).toEqual({
      serverUrl: SERVER,
      size: { follows: 5_000, messages: 20_000, files: 200, chats: 200 },
      out: null,
    });
  });

  it.each([
    [[]],
    [['--server-url', 'postgres://a:b@db.example.test:5432/x']],
    [['--server-url', SERVER, '--messages', '1.5']],
    [['--server-url', SERVER, '--messages', '200', '--files', '201']],
    [['--server-url', SERVER, '--files']],
    [['--server-url', SERVER, '--more', '1']],
  ])('are refused when they are wrong or name another machine: %j', (argv) => {
    expect(() => parseExportArgs(argv)).toThrow(ExportArgsError);
  });
});

it('shares messages and files out so that none is lost', () => {
  const shares = Array.from({ length: 3 }, (_, n) => shareOf(10, 3, n));
  expect(shares).toEqual([4, 3, 3]);
});

const result = (more: Partial<ExportResult> = {}): ExportResult => ({
  held: { messages: 20_000, follows: 5_000, files: 200 },
  fileMb: 7.94,
  jobSeconds: 1.02,
  readySeconds: 4.4,
  memoryMb: 204,
  ...more,
});
const report = (large: ExportResult): ExportReport => ({
  asked: FULL_ACCOUNT,
  restMemoryMb: 189,
  small: result({ held: { messages: 20, follows: 10, files: 2 }, fileMb: 0.01, memoryMb: 197 }),
  large,
});

describe('the report', () => {
  it('says what the export held, how much memory it took and how long', () => {
    const text = exportMarkdown(report(result()));
    expect(text).toContain('| large | 20,000 | 5,000 | 200 | 7.9 | 204 | 15 | 1.0 | 4.4 |');
    expect(text).toContain('At rest the worker holds 189 MB. Its machine has 3072 MB');
    expect(text).toContain('All limits were kept.');
  });

  it('names a limit that was passed, and an export that is not whole', () => {
    const large = result({
      held: { messages: 19_999, follows: 5_000, files: 200 },
      memoryMb: EXPORT_LIMITS.memoryMb + 1,
      jobSeconds: EXPORT_LIMITS.seconds + 1,
    });
    expect(missedExportLimits(report(large))).toEqual([
      'large export: the worker needed 3073 MB',
      'large export: the job took 1801 s',
      'large export: it holds 19999 of 20000 messages',
    ]);
  });

  it('does not pass where the time of the job is not known', () => {
    expect(missedExportLimits(report(result({ jobSeconds: Number.NaN })))).toEqual([
      'large export: the time of the job is not known',
    ]);
  });
});
