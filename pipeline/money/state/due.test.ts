import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StateReportDatesSchema } from '../../lib/data-files.ts';
import type { StateReportDates } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { DataFileError } from '../../lib/yaml.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { fakeEntries, fakeRepo } from './__fixtures__/fake/zz-fake-adapter.ts';
import {
  STATE_REPORT_DATES_FILE,
  dueStates,
  loadStateReportDates,
  moneyStateDueCommand,
} from './due.ts';

const TODAY = '2026-06-01';

function dates(state: string, ...days: string[]): StateReportDates {
  return StateReportDatesSchema.parse({
    state,
    source_url: 'https://fixture.example/calendar',
    checked_on: '2026-05-01',
    dates: days.map((date) => ({
      date,
      report: `Fixture report of ${date}`,
      quote: `The fixture report is due on ${date}.`,
    })),
  });
}

const temporary: string[] = [];

afterEach(() => {
  for (const dir of temporary.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('the deadline trigger (D-945)', () => {
  it('a due date 3 days ago with days 14 lists the state', () => {
    const files = new Map([['ZZ', dates('ZZ', '2026-05-29', '2026-07-15')]]);
    expect(dueStates({ today: TODAY, days: 14, files, reviewed: ['ZZ'] })).toEqual(['ZZ']);
    // The run's own date and the window's first day are both included.
    const edges = new Map([
      ['ZY', dates('ZY', '2026-06-01')],
      ['ZZ', dates('ZZ', '2026-05-18')],
    ]);
    expect(dueStates({ today: TODAY, days: 14, files: edges, reviewed: ['ZZ', 'ZY'] })).toEqual([
      'ZY',
      'ZZ',
    ]);
    // A date still to come is not due.
    const ahead = new Map([['ZZ', dates('ZZ', '2026-06-02')]]);
    expect(dueStates({ today: TODAY, days: 14, files: ahead, reviewed: ['ZZ'] })).toEqual([]);
  });

  it('a date 15 days ago does not', () => {
    const files = new Map([['ZZ', dates('ZZ', '2026-05-17')]]);
    expect(dueStates({ today: TODAY, days: 14, files, reviewed: ['ZZ'] })).toEqual([]);
    expect(dueStates({ today: TODAY, days: 15, files, reviewed: ['ZZ'] })).toEqual(['ZZ']);
  });

  it('an unreviewed state is never listed', () => {
    const files = new Map([
      ['ZX', dates('ZX', '2026-06-01')],
      ['ZZ', dates('ZZ', '2026-05-31')],
    ]);
    expect(dueStates({ today: TODAY, days: 2, files, reviewed: ['ZZ'] })).toEqual(['ZZ']);
    expect(dueStates({ today: TODAY, days: 2, files, reviewed: [] })).toEqual([]);
  });

  it('no file, no state', () => {
    expect(dueStates({ today: TODAY, days: 2, files: new Map(), reviewed: ['ZZ', 'LA'] })).toEqual(
      [],
    );
    // Through the files on disk: a reviewed state whose folder has no report-dates.yaml is absent.
    const loaded = loadStateReportDates(fakeRepo(), ['ZZ', 'LA']);
    expect([...loaded.keys()]).toEqual(['ZZ']);
  });

  it('money-state-due prints states= with the reviewed states due, ascending, and exits 0', async () => {
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: BUILD_ENV,
      now: new Date(`${TODAY}T06:47:00.000Z`),
      bucket: createMemoryBucket({ log }),
      fetcher: NO_FETCHER,
      log,
    });
    const deps = { repoRoot: fakeRepo(), adapters: fakeEntries() };
    const printed: string[] = [];
    // ZZ's pre-primary report fell due on 2026-05-30; ZX's file names today, but ZX is unreviewed.
    expect(await moneyStateDueCommand(ctx, { days: 2 }, deps, (line) => printed.push(line))).toBe(
      0,
    );
    expect(await moneyStateDueCommand(ctx, { days: 1 }, deps, (line) => printed.push(line))).toBe(
      0,
    );
    expect(printed).toEqual(['states=["ZZ"]\n', 'states=[]\n']);
    const logged = lines.map((line) => line.parsed).filter((l) => l['event'] === 'money_state_due');
    expect(logged[0]).toMatchObject({ days: 2, reviewed: 2, withDates: 1, due: 1 });
  });

  it("a file naming another state than its folder's fails, and the schema keeps dates ascending within two cycles", () => {
    const root = mkdtempSync(join(tmpdir(), 'report-dates-'));
    temporary.push(root);
    mkdirSync(join(root, 'data', 'funding', 'states', 'ZZ'), { recursive: true });
    writeFileSync(
      join(root, 'data', 'funding', 'states', 'ZZ', STATE_REPORT_DATES_FILE),
      [
        'state: ZY',
        'source_url: https://fixture.example/calendar',
        'checked_on: 2026-05-01',
        'dates:',
        '  - date: 2026-05-30',
        '    report: Fixture report',
        '    quote: The fixture report is due May 30.',
        '',
      ].join('\n'),
    );
    expect(() => loadStateReportDates(root, ['ZZ'])).toThrow(DataFileError);
    const base = {
      state: 'ZZ',
      source_url: 'https://fixture.example/calendar',
      checked_on: '2026-05-01',
    };
    const entry = (date: string, report = 'Fixture report') => ({
      date,
      report,
      quote: 'The fixture report is due.',
    });
    expect(
      StateReportDatesSchema.safeParse({
        ...base,
        dates: [entry('2026-05-30'), entry('2026-05-30', 'Fixture other report')],
      }).success,
    ).toBe(true);
    for (const bad of [
      { ...base, dates: [entry('2026-05-30'), entry('2026-04-15')] },
      { ...base, dates: [entry('2026-05-30'), entry('2026-05-30')] },
      { ...base, dates: [entry('2025-01-15'), entry('2029-01-15')] },
      { ...base, dates: [entry('2026-02-30')] },
      { ...base, dates: [] },
      { ...base, source_url: 'http://fixture.example/calendar', dates: [entry('2026-05-30')] },
      { ...base, dates: [entry('2026-05-30')], extra: true },
    ]) {
      expect(StateReportDatesSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("every committed report-dates file parses and sits in its state's folder", () => {
    const folder = join(repoRoot(), 'data', 'funding', 'states');
    const states = readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const loaded = loadStateReportDates(repoRoot(), states);
    for (const [state, file] of loaded) {
      expect(file.state).toBe(state);
    }
  });
});
