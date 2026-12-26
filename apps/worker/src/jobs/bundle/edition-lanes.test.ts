import { describe, expect, it } from 'vitest';
import { FULL_EDITION_MAX_AGE_HOURS, fullEditionAgeAlarm, lateLanes } from './edition-lanes.ts';
import type { EditionRow } from './edition-lanes.ts';

const HOUR_MS = 3_600_000;
const NOW = new Date('2027-01-15T18:00:00Z');

/** An edition published `ageHours` before NOW, in place and matched unless it says otherwise. */
function edition(
  ageHours: number,
  lanes: Record<string, string> | null,
  overrides: Partial<EditionRow> = {},
): EditionRow {
  const published = NOW.getTime() - ageHours * HOUR_MS;
  const kind = overrides.kind ?? 'full';
  const stamp = new Date(published).toISOString().replace(/[-:]|\.\d{3}/g, '');
  return {
    version: `${stamp}-${kind}`,
    kind,
    status: 'loaded',
    placed: true,
    matched: true,
    published_ms: published,
    started: true,
    failed_gate: null,
    hold: null,
    lanes:
      lanes === null
        ? null
        : Object.fromEntries(
            Object.entries(lanes).map(([lane, files]) => [lane, { files, oldest_source: null }]),
          ),
    ...overrides,
  };
}

const ALL = { calendar: 'c1', people: 'p1', results: 'r1', filings: 'f1' };
const refused = { status: 'rejected', placed: false, matched: false, failed_gate: 'references' };
const lanes = (rows: EditionRow[]): string[] => lateLanes(rows, NOW).map((late) => late.lane);

describe('lateLanes', () => {
  it('names only the lanes that changed, with the edition and what refused it', () => {
    const live = edition(30, ALL);
    const next = edition(5, { ...ALL, people: 'p2' }, refused);
    expect(lateLanes([next, live], NOW)).toEqual([
      { lane: 'people', hours: 5, version: next.version, reason: 'rejected by references' },
    ]);
  });

  it('a filings load does not hide a dead people lane, and does stand for the filings', () => {
    const rows = [
      edition(30, ALL),
      edition(5, { ...ALL, people: 'p2', filings: 'f2' }, refused),
      edition(1, { filings: 'f3' }, { kind: 'filings' }),
    ];
    expect(lanes(rows)).toEqual(['people']);
  });

  it('waits three hours from the publication', () => {
    const live = edition(30, ALL);
    expect(lanes([live, edition(3, { ...ALL, people: 'p2' }, refused)])).toEqual([]);
    expect(lanes([live, edition(3.01, { ...ALL, people: 'p2' }, refused)])).toEqual(['people']);
  });

  it('counts from the first refused change, however many editions follow', () => {
    const rows = [
      edition(30, ALL),
      edition(9, { ...ALL, results: 'r2' }, refused),
      edition(
        1,
        { ...ALL, results: 'r3' },
        { ...refused, status: 'held', hold: 'future_deadlines' },
      ),
    ];
    expect(lateLanes(rows, NOW)).toEqual([
      { lane: 'results', hours: 9, version: rows[2]?.version, reason: 'held by future_deadlines' },
    ]);
  });

  it('is content once a later edition is live, or the newest has the live files again', () => {
    const late = edition(9, { ...ALL, people: 'p2' }, refused);
    expect(lanes([edition(30, ALL), late, edition(1, { ...ALL, people: 'p3' })])).toEqual([]);
    expect(lanes([edition(30, ALL), late, edition(1, ALL, refused)])).toEqual([]);
  });

  it.each([
    ['reverted', { status: 'reverted', placed: false }],
    ['rejected by an admin', { ...refused, failed_gate: null }],
  ])('says nothing more of an edition that was %s, nor of the ones before it', (_what, decided) => {
    const live = edition(30, ALL);
    const before = edition(20, { ...ALL, people: 'p2' }, refused);
    const settled = edition(9, { ...ALL, people: 'p3' }, decided);
    expect(lanes([live, before, settled])).toEqual([]);
    // A later one that is refused is new, and counts from its own publication.
    const next = (age: number): EditionRow => edition(age, { ...ALL, people: 'p3' }, refused);
    expect(lanes([live, before, settled, next(2)])).toEqual([]);
    expect(lateLanes([live, before, settled, next(5)], NOW)).toEqual([
      expect.objectContaining({ lane: 'people', hours: 5 }),
    ]);
  });

  it('waits for the newest edition while it loads, until that is three hours old', () => {
    const loading = { status: 'loading', placed: false, matched: false };
    const rows = (age: number): EditionRow[] => [
      edition(30, ALL),
      edition(9, { ...ALL, people: 'p2' }, refused),
      edition(age, { ...ALL, people: 'p3' }, loading),
    ];
    expect(lanes(rows(1))).toEqual([]);
    expect(lateLanes(rows(3.1), NOW)).toEqual([
      expect.objectContaining({ lane: 'people', hours: 9, reason: 'its load has not finished' }),
    ]);
  });

  it('does not wait for the newest of a row of editions that all hang in loading', () => {
    const loading = { kind: 'filings', status: 'loading', placed: false, matched: false };
    const hourly = Array.from({ length: 20 }, (_, index) =>
      edition(index + 0.5, { filings: `f${String(index + 2)}` }, loading),
    );
    expect(lateLanes([edition(30, ALL), ...hourly], NOW)).toEqual([
      expect.objectContaining({ lane: 'filings', hours: 19, version: hourly[0]?.version }),
    ]);
    // The same row, refused instead: the newest one is healthy so far.
    const before = hourly.slice(1).map((row) => ({ ...row, ...refused }));
    expect(lanes([edition(30, ALL), ...before, ...hourly.slice(0, 1)])).toEqual([]);
  });

  it('a filing is live with its match, the rest of the edition with its rows', () => {
    const held = { status: 'held', matched: false, hold: 'new_candidacies:ZZ' };
    const next = { calendar: 'c2', people: 'p2', results: 'r2', filings: 'f2' };
    expect(lateLanes([edition(30, ALL), edition(5, next, held)], NOW)).toEqual([
      expect.objectContaining({ lane: 'filings', reason: 'held by new_candidacies:ZZ' }),
    ]);
    const waiting = lateLanes([edition(30, ALL), edition(5, next, { matched: false })], NOW);
    expect(waiting.map((late) => late.reason)).toEqual(['its filings are not matched']);
  });

  it('takes an edition nobody read for a change of every lane of its kind', () => {
    const unread = { status: 'loading', placed: false, matched: false, started: false };
    const late = lateLanes([edition(30, ALL), edition(5, null, unread)], NOW);
    expect(late.map(({ lane }) => lane)).toEqual(['calendar', 'people', 'results', 'filings']);
    expect(late[0]?.reason).toBe('its load has not started');
    expect(lanes([edition(5, null, { ...unread, kind: 'money' })])).toEqual(['money']);
  });

  it('says nothing about editions of before the record once one of them is live', () => {
    expect(lanes([edition(60, null, refused), edition(30, null)])).toEqual([]);
    expect(lanes([])).toEqual([]);
  });
});

describe('fullEditionAgeAlarm', () => {
  it('stays quiet when no full edition exists or when the newest written full edition is at most 30 hours old', () => {
    expect(FULL_EDITION_MAX_AGE_HOURS).toBe(30);
    expect(fullEditionAgeAlarm([], NOW)).toBeNull();
    expect(
      fullEditionAgeAlarm([edition(1, { filings: 'f1' }, { kind: 'filings' })], NOW),
    ).toBeNull();
    expect(fullEditionAgeAlarm([edition(30, ALL)], NOW)).toBeNull();
  });

  it('rings with no_edition once the newest written full edition is older than 30 hours', () => {
    const oldFull = edition(31.2, ALL);
    expect(fullEditionAgeAlarm([oldFull], NOW)).toEqual({
      hours: 31,
      version: oldFull.version,
      reason: 'no_edition',
    });

    // Hourly filings editions do not mask a missing full edition.
    const recentFilings = edition(1, { filings: 'f2' }, { kind: 'filings' });
    expect(fullEditionAgeAlarm([oldFull, recentFilings], NOW)).toEqual({
      hours: 31,
      version: oldFull.version,
      reason: 'no_edition',
    });
  });

  it('measures write time (published_ms) rather than load completion so a slow load does not ring', () => {
    const oldLoaded = edition(36, ALL);
    const newlyWrittenStillLoading = edition(2, ALL, {
      status: 'loading',
      placed: false,
      matched: false,
      started: true,
    });
    expect(fullEditionAgeAlarm([oldLoaded, newlyWrittenStillLoading], NOW)).toBeNull();
  });
});
