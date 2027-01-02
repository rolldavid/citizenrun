import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { loadSeasonFilings, loadSpecialElections } from '../lib/data-files.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { StageId } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext, memoryBucket, writeStageOutput } from '../testing/filings.ts';
import {
  EXCLUDED_FILING_OFFICES,
  FilingOfficeEntrySchema,
  SPRING_CALENDAR_STATES,
  STATUTORY_SPRING_CALENDARS,
  buildUncoveredOpenIssuersTelemetry,
  countMissingVoteDayBodiesByState,
  countUndatedSpringBodies,
  detectParallelTrackOverlaps,
  dueThisRun,
  evaluateFilingOfficeAlarms,
  evaluateFilingWindows,
  findMissingVoteDayBodies,
  findSeasonCalendarGaps,
  findUncoveredOpenFilingIssuers,
  formatUncoveredOpenFilingSummary,
  summarizeUncoveredOpenFilingIssuers,
  inspectWindowsFromTracks,
  isOpen,
  isSeasonWatchDue,
  loadFilingOffices,
  officesWithoutAddressReport,
  openParallelTracks,
  openParallelTracksByState,
  openWindowStateClock,
  openWindows,
  resolveAuthorityZone,
  stateWindows,
  windowsFromSeasonFilings,
  windowsFromTracks,
} from './windows.ts';
import type { FilingOfficeEntry, FilingWindow, OpenWindows } from './windows.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import { adapterById } from './adapters/index.ts';
import { evaluateTurnoverFreshness, statutoryHoldoverPolicy } from '../stages/shared/turnover.ts';

// Fixture tracks of two states and one county: WA (Pacific) and NC (Eastern) each have a statewide
// window from 2027-01-13 to 2027-02-12; NC's county `census:999001` has its own window from
// 2027-07-05 to 2027-07-16. VA has no stage 5 output.
const FIXTURES = join(import.meta.dirname, '__fixtures__', 'windows');
const ZONES: Readonly<Record<string, string>> = {
  WA: 'America/Los_Angeles',
  NC: 'America/New_York',
  VA: 'America/New_York',
};
const zoneOf = (state: string): string | null => ZONES[state] ?? null;
const COUNTY = 'census:999001';
const OTHER_COUNTY = 'census:999002';

type FixtureFile = Readonly<Record<string, Readonly<Record<string, Record<string, unknown>[]>>>>;

function fixture(name: string): FixtureFile {
  return JSON.parse(readFileSync(join(FIXTURES, `zz-${name}.json`), 'utf8')) as FixtureFile;
}

async function fixtureBucket(): Promise<ReturnType<typeof memoryBucket>> {
  const bucket = memoryBucket();
  for (const state of ['WA', 'NC']) {
    for (const [stage, files] of Object.entries(fixture(state.toLowerCase()))) {
      await writeStageOutput(bucket, stage as StageId, state, files);
    }
  }
  return bucket;
}

async function openAt(at: string): Promise<OpenWindows> {
  const bucket = await fixtureBucket();
  const now = new Date(at);
  return openWindows(filingsRunContext({ bucket, now }), now, { zoneOf, extraWindows: [] });
}

/** The UTC instant of `date` at `hour`:29. */
function runAt(date: string, hour: number): Date {
  return new Date(`${date}T${String(hour).padStart(2, '0')}:29:00.000Z`);
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function window(overrides: Partial<FilingWindow> = {}): FilingWindow {
  return {
    state: 'WA',
    jurisdictionKey: null,
    opensOn: '2027-01-13',
    closesOn: '2027-02-12',
    electionDate: '2027-08-03',
    ...overrides,
  };
}

describe('filing windows', () => {
  it('the day before opening is open', async () => {
    expect(isOpen(window(), '2027-01-12')).toBe(true);
    expect(isOpen(window(), '2027-01-11')).toBe(false);
    // 2027-01-12T20:00Z is noon on 2027-01-12 in WA; 2027-01-11T20:00Z is noon the day before.
    expect((await openAt('2027-01-12T20:00:00.000Z')).states).toEqual(new Set(['WA', 'NC']));
    expect((await openAt('2027-01-11T20:00:00.000Z')).states).toEqual(new Set());
  });

  it('a week after closing is open, the eighth day is not', async () => {
    expect(isOpen(window(), '2027-02-19')).toBe(true);
    expect(isOpen(window(), '2027-02-20')).toBe(false);
    expect((await openAt('2027-02-19T20:00:00.000Z')).states.has('WA')).toBe(true);
    expect((await openAt('2027-02-20T20:00:00.000Z')).states.has('WA')).toBe(false);
  });

  it('the zone decides the day', async () => {
    // 22:00 on 2027-02-19 in WA, 01:00 on 2027-02-20 in NC: the UTC date would close both.
    const open = await openAt('2027-02-20T06:00:00.000Z');
    expect(open.states.has('WA')).toBe(true);
    expect(open.states.has('NC')).toBe(false);
  });

  it('a county window opens only its county', async () => {
    const open = await openAt('2027-07-08T14:29:00.000Z');
    expect(open.jurisdictions).toEqual(new Set([COUNTY]));
    expect(open.states).toEqual(new Set());
    const county = { state: 'NC', jurisdictionKey: COUNTY };
    const otherCounty = { state: 'NC', jurisdictionKey: OTHER_COUNTY };
    const statewide = { state: 'NC', jurisdictionKey: null };
    for (const hour of HOURS) {
      const now = runAt('2027-07-08', hour);
      expect(dueThisRun(county, open, now)).toBe(true);
      expect(dueThisRun(statewide, open, now)).toBe(hour === 9);
      expect(dueThisRun(otherCounty, open, now)).toBe(hour === 9);
    }
  });

  it('no tracks, daily', async () => {
    // WA's and NC's statewide windows are open; VA has no stage 5 output.
    const open = await openAt('2027-01-20T14:29:00.000Z');
    expect(open.states).toEqual(new Set(['WA', 'NC']));
    const adapters = [
      { state: 'VA' },
      { state: 'VA', jurisdictionKey: null },
      { state: 'VA', jurisdictionKey: 'census:999003' },
    ];
    for (const adapter of adapters) {
      for (const hour of HOURS) {
        expect(dueThisRun(adapter, open, runAt('2027-01-20', hour))).toBe(hour === 9);
      }
    }
    // WA's statewide adapter is due on every run of the same day.
    for (const hour of HOURS) {
      expect(dueThisRun({ state: 'WA' }, open, runAt('2027-01-20', hour))).toBe(true);
    }
  });

  it('national sources daily', async () => {
    const open = await openAt('2027-01-20T14:29:00.000Z');
    for (const id of ['fec', 'fec-f2']) {
      const source = { id, state: 'US', jurisdictionKey: null };
      for (const hour of HOURS) {
        expect(dueThisRun(source, open, runAt('2027-01-20', hour)), `${id} ${String(hour)}`).toBe(
          hour === 9,
        );
      }
    }
  });
});

describe('windowsFromTracks', () => {
  const offices = [
    { slug: 'zz-governor', jurisdictionKey: 'state:ZZ' },
    { slug: 'zz-county-clerk', jurisdictionKey: 'census:999001' },
  ];

  it('gives one window per jurisdiction and dates, with the earliest election date', () => {
    const windows = windowsFromTracks(
      'ZZ',
      [
        {
          officeSlug: 'zz-governor',
          electionDate: '2027-11-02',
          opensOn: '2027-06-01',
          closesOn: '2027-06-15',
        },
        {
          officeSlug: 'zz-governor',
          electionDate: '2027-08-03',
          opensOn: '2027-06-01',
          closesOn: '2027-06-15',
        },
        {
          officeSlug: 'zz-county-clerk',
          electionDate: '2027-11-02',
          opensOn: '2027-06-01',
          closesOn: '2027-06-15',
        },
        {
          officeSlug: 'zz-county-clerk',
          electionDate: '2027-11-02',
          opensOn: '2027-07-01',
          closesOn: '2027-07-15',
        },
      ],
      offices,
    );
    expect(windows).toEqual([
      {
        state: 'ZZ',
        jurisdictionKey: null,
        opensOn: '2027-06-01',
        closesOn: '2027-06-15',
        electionDate: '2027-08-03',
      },
      {
        state: 'ZZ',
        jurisdictionKey: 'census:999001',
        opensOn: '2027-06-01',
        closesOn: '2027-06-15',
        electionDate: '2027-11-02',
      },
      {
        state: 'ZZ',
        jurisdictionKey: 'census:999001',
        opensOn: '2027-07-01',
        closesOn: '2027-07-15',
        electionDate: '2027-11-02',
      },
    ]);
  });

  it('falls back to closesOn minus 90 days when opensOn is null and closesOn is set', () => {
    const windows = windowsFromTracks(
      'ZZ',
      [
        {
          officeSlug: 'zz-governor',
          electionDate: '2027-04-06',
          opensOn: null,
          closesOn: '2027-01-05',
        },
        {
          officeSlug: 'zz-county-clerk',
          electionDate: '2027-05-04',
          opensOn: null,
          closesOn: '2027-02-03',
        },
      ],
      offices,
    );
    expect(windows).toEqual([
      {
        state: 'ZZ',
        jurisdictionKey: null,
        opensOn: '2026-10-07',
        closesOn: '2027-01-05',
        electionDate: '2027-04-06',
      },
      {
        state: 'ZZ',
        jurisdictionKey: 'census:999001',
        opensOn: '2026-11-05',
        closesOn: '2027-02-03',
        electionDate: '2027-05-04',
      },
    ]);
    const first = windows[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(isOpen(first, '2026-10-06')).toBe(true);
    expect(isOpen(first, '2026-10-05')).toBe(false);
    expect(isOpen(first, '2027-01-05')).toBe(true);
    expect(isOpen(first, '2027-01-12')).toBe(true);
    expect(isOpen(first, '2027-01-13')).toBe(false);
  });

  it('gives no window for a track with a null closing date or an unlisted office', () => {
    expect(
      windowsFromTracks(
        'ZZ',
        [
          {
            officeSlug: 'zz-governor',
            electionDate: '2027-11-02',
            opensOn: '2027-06-01',
            closesOn: null,
          },
          {
            officeSlug: 'zz-governor',
            electionDate: '2027-11-02',
            opensOn: null,
            closesOn: null,
          },
          {
            officeSlug: 'zz-unlisted',
            electionDate: '2027-11-02',
            opensOn: '2027-06-01',
            closesOn: '2027-06-15',
          },
        ],
        offices,
      ),
    ).toEqual([]);
  });
});

describe('stateWindows', () => {
  it('joins the tracks to their elections and offices across stages 2 and 4', async () => {
    const bucket = await fixtureBucket();
    const ctx = filingsRunContext({ bucket, now: '2027-01-20T14:29:00.000Z' });
    expect(await stateWindows(ctx, 'WA')).toEqual([
      {
        state: 'WA',
        jurisdictionKey: null,
        opensOn: '2027-01-13',
        closesOn: '2027-02-12',
        electionDate: '2027-08-03',
      },
      {
        state: 'WA',
        jurisdictionKey: null,
        opensOn: '2027-07-17',
        closesOn: '2027-10-15',
        electionDate: '2027-11-02',
      },
    ]);
    expect(await stateWindows(ctx, 'NC')).toEqual([
      {
        state: 'NC',
        jurisdictionKey: null,
        opensOn: '2027-01-13',
        closesOn: '2027-02-12',
        electionDate: '2027-03-02',
      },
      {
        state: 'NC',
        jurisdictionKey: COUNTY,
        opensOn: '2027-07-05',
        closesOn: '2027-07-16',
        electionDate: '2027-11-02',
      },
    ]);
    expect(await stateWindows(ctx, 'VA')).toEqual([]);
  });

  it('reads an incomplete stage 5 output as no window, and says so', async () => {
    const bucket = await fixtureBucket();
    // The tracks file no longer matches the hash its _meta.json lists.
    await bucket.putBytes(
      bucketKeys.stageOut('s05-deadlines', 'WA', 'filing_tracks.ndjson.gz'),
      encodeNdjsonGz([]),
      'application/gzip',
    );
    const { log, lines } = captureLogger();
    const now = new Date('2027-01-20T14:29:00.000Z');
    const open = await openWindows(filingsRunContext({ bucket, now, log }), now, {
      zoneOf,
      extraWindows: [],
    });
    expect(open.states).toEqual(new Set(['NC']));
    expect(lines.map((line) => line.parsed.event)).toContain('filings.windows_incomplete');
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-wa');
  });

  it("takes each state's zone from data/timezones.yaml by default", async () => {
    const bucket = await fixtureBucket();
    const now = new Date('2027-02-20T06:00:00.000Z');
    const open = await openWindows(filingsRunContext({ bucket, now }), now);
    expect(open.states).toEqual(new Set(['WA', 'PA', 'VA']));
  });

  it('includes tracks with opening_basis not_set_by_law using petition_opens or lookback fallback', () => {
    const offices = [
      { slug: 'o1', jurisdictionKey: 'state:NJ' },
      { slug: 'o2', jurisdictionKey: 'census:50001' },
    ];
    const tracks = [
      {
        officeSlug: 'o1',
        opensOn: null,
        closesOn: '2027-01-22',
        petitionOpens: '2026-11-10',
        openingBasis: 'not_set_by_law' as const,
        electionDate: '2027-02-20',
      },
      {
        officeSlug: 'o2',
        opensOn: null,
        closesOn: '2027-01-25',
        petitionOpens: null,
        openingBasis: 'not_set_by_law' as const,
        electionDate: '2027-03-02',
      },
    ];
    expect(windowsFromTracks('NJ', tracks, offices)).toEqual([
      {
        state: 'NJ',
        jurisdictionKey: null,
        opensOn: '2026-11-10',
        closesOn: '2027-01-22',
        electionDate: '2027-02-20',
      },
      {
        state: 'NJ',
        jurisdictionKey: 'census:50001',
        opensOn: '2026-09-27',
        closesOn: '2027-01-25',
        electionDate: '2027-03-02',
      },
    ]);
  });
});

describe('2027 season table windows and calendar check', () => {
  it('keeps DC hourly on January 4 to 7 and KY hourly on January 7, January 8 past 16:30 ET, and January 11 even with no stage 5 output', async () => {
    const emptyBucket = memoryBucket();
    // DC petition close window: hourly on 2027-01-04 through 2027-01-07.
    for (const day of ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']) {
      for (const hour of [0, 9, 15, 22]) {
        const now = runAt(day, hour);
        const open = await openWindows(filingsRunContext({ bucket: emptyBucket, now }), now);
        expect(open.states.has('DC'), `${day}T${String(hour)}:29Z`).toBe(true);
        expect(dueThisRun({ state: 'DC', jurisdictionKey: null }, open, now)).toBe(true);
      }
    }

    // KY party filing close: hourly on 2027-01-07, 2027-01-08 past 16:30 EST (21:30Z), and 2027-01-11.
    for (const instant of [
      '2027-01-07T14:29:00.000Z',
      '2027-01-08T20:29:00.000Z', // 15:29 EST
      '2027-01-08T21:29:00.000Z', // 16:29 EST
      '2027-01-08T22:29:00.000Z', // 17:29 EST
      '2027-01-11T14:29:00.000Z',
    ]) {
      const now = new Date(instant);
      const open = await openWindows(filingsRunContext({ bucket: emptyBucket, now }), now);
      expect(open.states.has('KY'), instant).toBe(true);
      expect(dueThisRun({ state: 'KY', jurisdictionKey: null }, open, now), instant).toBe(true);
    }

    // After the 7-day post-close grace period (2027-01-15 in ET), KY closes to daily-only.
    const afterGrace = new Date('2027-01-16T14:29:00.000Z');
    const closed = await openWindows(
      filingsRunContext({ bucket: emptyBucket, now: afterGrace }),
      afterGrace,
    );
    expect(closed.states.has('KY')).toBe(false);
    expect(closed.states.has('DC')).toBe(false);
    expect(dueThisRun({ state: 'KY', jurisdictionKey: null }, closed, afterGrace)).toBe(false);
  });

  it('evaluates intensive hourly watch ranges and follow-up dates in the state time zone', async () => {
    const entries = await loadSeasonFilings();
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const dc = byId.get('dc-2027-04-06-council-special');
    const ky = byId.get('ky-2027-05-18-statewide-party');
    expect(dc).toBeDefined();
    expect(ky).toBeDefined();
    if (dc === undefined || ky === undefined) return;

    expect(isSeasonWatchDue(dc, new Date('2027-01-04T12:00:00.000Z'), 'America/New_York')).toBe(
      true,
    );
    expect(isSeasonWatchDue(dc, new Date('2027-01-07T22:00:00.000Z'), 'America/New_York')).toBe(
      true,
    );
    expect(isSeasonWatchDue(dc, new Date('2027-01-08T12:00:00.000Z'), 'America/New_York')).toBe(
      false,
    );

    expect(isSeasonWatchDue(ky, new Date('2027-01-07T15:00:00.000Z'), 'America/New_York')).toBe(
      true,
    );
    expect(isSeasonWatchDue(ky, new Date('2027-01-08T21:30:00.000Z'), 'America/New_York')).toBe(
      true,
    );
    expect(isSeasonWatchDue(ky, new Date('2027-01-09T15:00:00.000Z'), 'America/New_York')).toBe(
      false,
    );
    expect(isSeasonWatchDue(ky, new Date('2027-01-11T15:00:00.000Z'), 'America/New_York')).toBe(
      true,
    );
    expect(isSeasonWatchDue(ky, new Date('2027-01-12T15:00:00.000Z'), 'America/New_York')).toBe(
      false,
    );

    expect(windowsFromSeasonFilings(entries)).toEqual([
      {
        state: 'ME',
        jurisdictionKey: 'census:166223',
        opensOn: '2026-12-10',
        closesOn: '2027-01-02',
        electionDate: '2027-01-02',
      },
      {
        state: 'ME',
        jurisdictionKey: 'census:105928',
        opensOn: '2026-12-24',
        closesOn: '2027-01-04',
        electionDate: '2027-01-04',
      },
      {
        state: 'MA',
        jurisdictionKey: 'census:166526',
        opensOn: '2026-11-30',
        closesOn: '2027-01-05',
        electionDate: '2027-03-30',
      },
      {
        state: 'MO',
        jurisdictionKey: 'census:190688',
        opensOn: '2026-12-08',
        closesOn: '2027-01-05',
        electionDate: '2027-04-06',
      },
      {
        state: 'DC',
        jurisdictionKey: null,
        opensOn: '2026-11-16',
        closesOn: '2027-01-06',
        electionDate: '2027-04-06',
      },
      {
        state: 'KY',
        jurisdictionKey: null,
        opensOn: '2026-11-04',
        closesOn: '2027-01-08',
        electionDate: '2027-05-18',
      },
      {
        state: 'MO',
        jurisdictionKey: 'census:168896',
        opensOn: '2026-12-08',
        closesOn: '2027-01-19',
        electionDate: '2027-04-06',
      },
      {
        state: 'VT',
        jurisdictionKey: null,
        opensOn: '2026-10-27',
        closesOn: '2027-01-25',
        electionDate: '2027-03-02',
      },
      {
        state: 'NH',
        jurisdictionKey: null,
        opensOn: '2027-01-20',
        closesOn: '2027-01-29',
        electionDate: '2027-03-09',
      },
      {
        state: 'MA',
        jurisdictionKey: 'census:166509',
        opensOn: '2027-01-07',
        closesOn: '2027-02-23',
        electionDate: '2027-04-13',
      },
      {
        state: 'MA',
        jurisdictionKey: 'census:166418',
        opensOn: '2026-12-12',
        closesOn: '2027-03-12',
        electionDate: '2027-05-01',
      },
      {
        state: 'PA',
        jurisdictionKey: null,
        opensOn: '2027-02-16',
        closesOn: '2027-03-09',
        electionDate: '2027-05-18',
      },
      {
        state: 'HI',
        jurisdictionKey: 'tiger:county:15003',
        opensOn: '2026-12-18',
        closesOn: '2027-02-19',
        electionDate: '2027-05-21',
      },
      {
        state: 'WI',
        jurisdictionKey: null,
        opensOn: '2026-12-01',
        closesOn: '2027-01-05',
        electionDate: '2027-04-06',
      },
      {
        state: 'MO',
        jurisdictionKey: 'census:169159',
        opensOn: '2026-11-23',
        closesOn: '2027-01-05',
        electionDate: '2027-04-06',
      },
      {
        state: 'CO',
        jurisdictionKey: 'census:194647',
        opensOn: '2026-12-16',
        closesOn: '2027-01-21',
        electionDate: '2027-04-06',
      },
      {
        state: 'IL',
        jurisdictionKey: null,
        opensOn: '2026-12-07',
        closesOn: '2027-02-04',
        electionDate: '2027-04-06',
      },
      {
        state: 'MT',
        jurisdictionKey: null,
        opensOn: '2026-12-10',
        closesOn: '2027-02-08',
        electionDate: '2027-05-04',
      },
      {
        state: 'TX',
        jurisdictionKey: null,
        opensOn: '2027-01-13',
        closesOn: '2027-02-12',
        electionDate: '2027-05-01',
      },
      {
        state: 'PA',
        jurisdictionKey: null,
        opensOn: '2027-02-16',
        closesOn: '2027-03-09',
        electionDate: '2027-05-18',
      },
      {
        state: 'MS',
        jurisdictionKey: null,
        opensOn: '2027-01-04',
        closesOn: '2027-02-01',
        electionDate: '2027-08-03',
      },
      {
        state: 'VA',
        jurisdictionKey: null,
        opensOn: '2027-01-04',
        closesOn: '2027-04-01',
        electionDate: '2027-06-15',
      },
      {
        state: 'WA',
        jurisdictionKey: null,
        opensOn: '2027-05-03',
        closesOn: '2027-05-07',
        electionDate: '2027-08-03',
      },
      {
        state: 'NC',
        jurisdictionKey: null,
        opensOn: '2027-07-02',
        closesOn: '2027-07-16',
        electionDate: '2027-11-02',
      },
    ]);

    // Every April-November 2027 high-seat watch wires only registered filing adapter keys.
    for (const id of [
      'wi-2027-04-06-spring-election',
      'mo-2027-04-06-st-louis-city',
      'co-2027-04-06-denver-municipal',
      'il-2027-04-06-consolidated',
      'mt-2027-05-04-school-districts',
      'tx-2027-05-01-uniform-municipal-isd',
      'pa-2027-05-18-municipal-primary',
      'ms-2027-08-03-statewide-county',
      'va-2027-06-15-general-assembly-local',
      'wa-2027-08-03-statewide-local',
      'nc-2027-11-02-municipal',
    ]) {
      const watch = byId.get(id);
      expect(watch, id).toBeDefined();
      expect(watch?.readers.length, id).toBeGreaterThan(0);
      for (const reader of watch?.readers ?? []) {
        expect(adapterById(reader), `${id} -> ${reader}`).not.toBeNull();
      }
    }
  });

  it('cross-checks every committed season vote day against our calendar and flags missing contests', async () => {
    const season = await loadSeasonFilings();
    const specials = await loadSpecialElections();
    const kyRules = rulesFor('KY');
    expect(kyRules).not.toBeNull();
    if (kyRules === null) return;
    const kyGovernor = {
      state: 'KY',
      templateKey: 'governor',
      officeTypeId: 'governor',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: true,
      schedule: 'ky_statewide',
      trackSet: 'ky_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    const kyContests = kyRules.contests({ office: kyGovernor, year: 2027 });
    const kyPrimary = kyContests.find((contest) => contest.kind === 'primary');
    expect(kyPrimary?.date).toBe('2027-05-18');
    if (kyPrimary !== undefined) {
      const partyTrack = kyRules
        .filingTracks({
          office: kyGovernor,
          contest: {
            date: kyPrimary.date,
            kind: kyPrimary.kind,
            party: kyPrimary.party,
          },
        })
        .find((track) => track.track === 'party_primary');
      expect(partyTrack?.closesOn.value).toBe('2027-01-08');
      expect(partyTrack?.closesTime?.value).toBe('16:00');
    }

    const calendar = [
      ...specials.flatMap((entry) =>
        entry.election_date === null
          ? []
          : [{ state: entry.state, electionDate: entry.election_date }],
      ),
      ...kyContests.map((contest) => ({ state: 'KY', electionDate: contest.date })),
      {
        state: 'MA',
        authority: 'census:166526',
        electionDate: '2027-03-30',
        electionKind: 'general',
      },
      {
        state: 'MO',
        authority: 'census:190688',
        electionDate: '2027-04-06',
        electionKind: 'general',
      },
      {
        state: 'MO',
        authority: 'census:168896',
        electionDate: '2027-04-06',
        electionKind: 'general',
      },
      {
        state: 'VT',
        electionDate: '2027-03-02',
        electionKind: 'general',
      },
      {
        state: 'NH',
        electionDate: '2027-03-09',
        electionKind: 'general',
      },
      {
        state: 'MA',
        authority: 'census:166509',
        electionDate: '2027-04-13',
        electionKind: 'general',
      },
      {
        state: 'MA',
        authority: 'census:166418',
        electionDate: '2027-05-01',
        electionKind: 'general',
      },
      {
        state: 'PA',
        electionDate: '2027-05-18',
        electionKind: 'primary',
      },
      {
        state: 'PA',
        electionDate: '2027-11-02',
        electionKind: 'general',
      },
      {
        state: 'HI',
        authority: 'tiger:county:15003',
        electionDate: '2027-05-21',
        electionKind: 'general',
      },
      {
        state: 'WI',
        electionDate: '2027-04-06',
        electionKind: 'general',
      },
      {
        state: 'MO',
        authority: 'census:169159',
        electionDate: '2027-04-06',
        electionKind: 'general',
      },
      {
        state: 'CO',
        authority: 'census:194647',
        electionDate: '2027-04-06',
        electionKind: 'general',
      },
      {
        state: 'IL',
        electionDate: '2027-04-06',
        electionKind: 'general',
      },
      {
        state: 'MT',
        electionDate: '2027-05-04',
        electionKind: 'general',
      },
      {
        state: 'TX',
        electionDate: '2027-05-01',
        electionKind: 'general',
      },
      {
        state: 'MS',
        electionDate: '2027-08-03',
        electionKind: 'primary',
      },
      {
        state: 'MS',
        electionDate: '2027-11-02',
        electionKind: 'general',
      },
      {
        state: 'VA',
        electionDate: '2027-06-15',
        electionKind: 'primary',
      },
      {
        state: 'VA',
        electionDate: '2027-11-02',
        electionKind: 'general',
      },
      {
        state: 'WA',
        electionDate: '2027-08-03',
        electionKind: 'primary',
      },
      {
        state: 'WA',
        electionDate: '2027-11-02',
        electionKind: 'general',
      },
      {
        state: 'NC',
        electionDate: '2027-11-02',
        electionKind: 'general',
      },
    ];

    expect(findSeasonCalendarGaps(season, calendar)).toEqual([]);

    // Removing a state's vote day from the calendar reports that exact gap.
    const withoutKyPrimary = calendar.filter(
      (item) => !(item.state === 'KY' && item.electionDate === '2027-05-18'),
    );
    expect(findSeasonCalendarGaps(season, withoutKyPrimary)).toEqual([
      {
        id: 'ky-2027-05-18-statewide-party',
        state: 'KY',
        place: 'Kentucky statewide',
        electionDate: '2027-05-18',
        role: 'election_date',
      },
    ]);
  });

  it('uses multi-zone filing authority clocks, records unknown/malformed windows, and assigns provisional daily search plus escalation when close date is unknown', async () => {
    const register = await loadTimezoneRegister();
    // Texas has Central default (America/Chicago) and Mountain override for El Paso (48141).
    expect(resolveAuthorityZone(register, 'TX', null)).toBe('America/Chicago');
    expect(resolveAuthorityZone(register, 'TX', 'county:48141')).toBe('America/Denver');

    // At 2027-01-13T06:30:00Z it is 00:30 on Jan 13 in Central (Dallas/statewide) and 23:30 on
    // Jan 12 in Mountain (El Paso). A window opening Jan 14 (lead day Jan 13) is open in Central
    // but NOT yet open in Mountain!
    const multiZoneNow = new Date('2027-01-13T06:30:00.000Z');
    const evaluated = evaluateFilingWindows({
      windows: [
        {
          state: 'TX',
          jurisdictionKey: 'county:48113',
          opensOn: '2027-01-14',
          closesOn: '2027-02-01',
          electionDate: '2027-05-01',
        },
        {
          state: 'TX',
          jurisdictionKey: 'county:48141',
          opensOn: '2027-01-14',
          closesOn: '2027-02-01',
          electionDate: '2027-05-01',
        },
      ],
      now: multiZoneNow,
      zoneOf: (state, jurisdictionKey = null) =>
        resolveAuthorityZone(register, state, jurisdictionKey),
    });
    expect(evaluated.open.jurisdictions.has('county:48113')).toBe(true);
    expect(evaluated.open.jurisdictions.has('county:48141')).toBe(false);

    // Unknown close date emits anomaly + provisional daily search and escalation; malformed window
    // and unmatched office are recorded explicitly instead of disappearing silently.
    const inspected = inspectWindowsFromTracks(
      'TX',
      [
        {
          officeSlug: 'tx-unknown-close',
          electionDate: '2027-05-01',
          opensOn: '2027-01-10',
          closesOn: null,
        },
        {
          officeSlug: 'tx-inverted-window',
          electionDate: '2027-05-01',
          opensOn: '2027-03-01',
          closesOn: '2027-02-01',
        },
        {
          officeSlug: 'tx-missing-office',
          electionDate: '2027-05-01',
          opensOn: '2027-01-10',
          closesOn: '2027-02-01',
        },
      ],
      [
        { slug: 'tx-unknown-close', jurisdictionKey: 'state:TX' },
        { slug: 'tx-inverted-window', jurisdictionKey: 'state:TX' },
      ],
    );
    expect(inspected.windows).toEqual([]);
    expect(inspected.provisionalSearches).toEqual([
      {
        state: 'TX',
        officeSlug: 'tx-unknown-close',
        jurisdictionKey: null,
        electionDate: '2027-05-01',
        cadence: 'daily',
        escalate: true,
        reason: 'unknown_close_date',
      },
    ]);
    expect(
      inspected.anomalies.map((a) => `${a.officeSlug ?? 'none'}:${a.kind}:${a.action}`),
    ).toEqual([
      'tx-inverted-window:malformed_window:record_and_escalate',
      'tx-missing-office:unmatched_office:record_and_escalate',
      'tx-unknown-close:unknown_close_date:provisional_daily_search_and_escalate',
    ]);

    // Unified clock propagates stage 5 anomalies and provisional searches.
    const bucket = memoryBucket();
    const clock = await openWindowStateClock(
      filingsRunContext({ bucket, now: new Date('2027-01-08T16:00:00.000Z') }),
      new Date('2027-01-08T16:00:00.000Z'),
    );
    expect(clock.openStates.has('KY')).toBe(true);
  });
});

describe('parallel filing tracks overlapping primaries and write-in deadlines', () => {
  it('keeps write-in tracks open after regular close and keeps general/independent tracks independent of linked primaries', () => {
    const tracks = [
      // Same-cycle regular close already past while write-in deadline remains open.
      {
        officeSlug: 'il-cedar-village-trustee',
        electionDate: '2027-04-06',
        contestKind: 'general',
        track: 'nonpartisan',
        opensOn: '2026-12-07',
        closesOn: '2026-12-14',
      },
      {
        officeSlug: 'il-cedar-village-trustee',
        electionDate: '2027-04-06',
        contestKind: 'general',
        track: 'write_in',
        opensOn: null,
        closesOn: '2027-02-04',
      },
      // General independent route closing before linked primary in the same year.
      {
        officeSlug: 'mi-oak-city-council',
        electionDate: '2027-08-03',
        contestKind: 'primary',
        track: 'party_primary',
        opensOn: '2027-01-15',
        closesOn: '2027-04-20',
      },
      {
        officeSlug: 'mi-oak-city-council',
        electionDate: '2027-11-02',
        contestKind: 'general',
        track: 'independent',
        opensOn: '2027-02-01',
        closesOn: '2027-07-15',
      },
      // General route opening (via early petition circulation) before linked primary.
      {
        officeSlug: 'pa-pine-county-commissioner',
        electionDate: '2027-05-18',
        contestKind: 'primary',
        track: 'party_primary',
        opensOn: '2027-02-16',
        closesOn: '2027-03-09',
      },
      {
        officeSlug: 'pa-pine-county-commissioner',
        electionDate: '2027-11-02',
        contestKind: 'general',
        track: 'independent',
        opensOn: '2027-03-10',
        closesOn: '2027-08-02',
        petitionOpens: '2027-02-17',
      },
      // Special election coexisting with regular contest on the same office.
      {
        officeSlug: 'va-maple-town-council',
        electionDate: '2027-03-09',
        contestKind: 'special',
        track: 'nonpartisan',
        opensOn: '2026-12-15',
        closesOn: '2027-01-08',
      },
      {
        officeSlug: 'va-maple-town-council',
        electionDate: '2027-11-02',
        contestKind: 'general',
        track: 'nonpartisan',
        opensOn: '2027-01-02',
        closesOn: '2027-06-15',
      },
    ];

    // On 2027-01-20: IL regular track is closed, yet IL write-in track stays independently open.
    const openJan20 = openParallelTracks(tracks, '2027-01-20');
    expect(
      openJan20
        .filter((w) => w.officeSlug === 'il-cedar-village-trustee')
        .map((w) => [w.track, w.closesOn]),
    ).toEqual([['write_in', '2027-02-04']]);

    // On 2027-06-01: MI primary track is closed, yet MI independent general track stays open before the August primary.
    const openJun01 = openParallelTracks(tracks, '2027-06-01');
    expect(
      openJun01
        .filter((w) => w.officeSlug === 'mi-oak-city-council')
        .map((w) => [w.contestKind, w.track, w.closesOn]),
    ).toEqual([['general', 'independent', '2027-07-15']]);

    // On 2027-02-18: PA independent general track is already open via petition availability alongside primary.
    const openFeb18 = openParallelTracks(tracks, '2027-02-18');
    expect(
      openFeb18
        .filter((w) => w.officeSlug === 'pa-pine-county-commissioner')
        .map((w) => [w.contestKind, w.track, w.opensOn]),
    ).toEqual([
      ['primary', 'party_primary', '2027-02-16'],
      ['general', 'independent', '2027-02-17'],
    ]);

    // On 2027-01-05: VA special and regular tracks are both open simultaneously; on 2027-02-01 special closed, regular stays open.
    expect(
      openParallelTracks(tracks, '2027-01-05')
        .filter((w) => w.officeSlug === 'va-maple-town-council')
        .map((w) => w.contestKind),
    ).toEqual(['special', 'general']);
    expect(
      openParallelTracks(tracks, '2027-02-01')
        .filter((w) => w.officeSlug === 'va-maple-town-council')
        .map((w) => w.contestKind),
    ).toEqual(['general']);

    expect(detectParallelTrackOverlaps(tracks)).toEqual([
      {
        officeSlug: 'il-cedar-village-trustee',
        generalBeforePrimary: false,
        writeInAfterRegularClose: true,
        petitionBeforeOpen: false,
      },
      {
        officeSlug: 'mi-oak-city-council',
        generalBeforePrimary: true,
        writeInAfterRegularClose: false,
        petitionBeforeOpen: false,
      },
      {
        officeSlug: 'pa-pine-county-commissioner',
        generalBeforePrimary: true,
        writeInAfterRegularClose: false,
        petitionBeforeOpen: true,
      },
    ]);
  });

  it('wires parallel tracks into openParallelTracksByState while keeping transport windows grouped by jurisdiction', async () => {
    const bucket = memoryBucket();
    await writeStageOutput(bucket, 's04-expand', 'PA', {
      offices: [
        {
          slug: 'pa-pine-county-commissioner',
          jurisdiction_key: 'census:999050',
          district_key: 'census:999050',
        },
      ],
      elections: [
        {
          source_key: 'pa-pine-primary',
          office_key: 'pa-pine-county-commissioner',
          election_date: '2027-05-18',
          kind: 'primary',
          party: 'democratic',
        },
        {
          source_key: 'pa-pine-general',
          office_key: 'pa-pine-county-commissioner',
          election_date: '2027-11-02',
          kind: 'general',
          party: null,
        },
      ],
    });
    await writeStageOutput(bucket, 's05-deadlines', 'PA', {
      filing_tracks: [
        {
          election_key: 'pa-pine-primary',
          opens_on: '2027-02-16',
          closes_on: '2027-03-09',
          track: 'party_primary',
        },
        {
          election_key: 'pa-pine-general',
          opens_on: '2027-03-10',
          closes_on: '2027-08-02',
          petition_opens: '2027-02-17',
          track: 'independent',
        },
      ],
    });

    const now = new Date('2027-02-18T14:29:00.000Z');
    const result = await openParallelTracksByState(filingsRunContext({ bucket, now }), now, {
      zoneOf: () => 'America/New_York',
      extraWindows: [],
    });
    // Transport polling stays grouped by jurisdiction.
    expect(result.open.jurisdictions).toEqual(new Set(['census:999050']));
    expect(result.openStates).toEqual(new Set(['PA']));
    // Both parallel tracks remain independently addressable and overlap is detected.
    expect(
      result.parallelTracks.get('PA')?.map((t) => [t.contestKind, t.track, t.opensOn]),
    ).toEqual([
      ['primary', 'party_primary', '2027-02-16'],
      ['general', 'independent', '2027-02-17'],
    ]);
    expect(result.overlaps.get('PA')).toEqual([
      {
        officeSlug: 'pa-pine-county-commissioner',
        generalBeforePrimary: true,
        writeInAfterRegularClose: false,
        petitionBeforeOpen: true,
      },
    ]);
  });
});

describe('Indiana January 6 filing window regression', () => {
  it('weekly-sweep turnover deferral through January 7 never suppresses January 6 filing checks or uncovered-issuer discovery', async () => {
    const bucket = memoryBucket();
    // Synthetic Indiana offices with January 6, 2027 filing window opening:
    // one covered municipal issuer and two uncovered issuers lacking original source references.
    await writeStageOutput(bucket, 's04-expand', 'IN', {
      offices: [
        { slug: 'in-maple-city-mayor', jurisdiction_key: 'census:991001' },
        { slug: 'in-cedar-town-council', jurisdiction_key: 'census:991002' },
        { slug: 'in-birch-city-clerk', jurisdiction_key: 'census:991003' },
      ],
      elections: [
        {
          source_key: 'in-maple-primary',
          office_key: 'in-maple-city-mayor',
          election_date: '2027-05-04',
          kind: 'primary',
          party: 'democratic',
        },
        {
          source_key: 'in-cedar-primary',
          office_key: 'in-cedar-town-council',
          election_date: '2027-05-04',
          kind: 'primary',
          party: 'republican',
        },
        {
          source_key: 'in-birch-primary',
          office_key: 'in-birch-city-clerk',
          election_date: '2027-05-04',
          kind: 'primary',
          party: 'democratic',
        },
      ],
    });
    await writeStageOutput(bucket, 's05-deadlines', 'IN', {
      filing_tracks: [
        {
          election_key: 'in-maple-primary',
          opens_on: '2027-01-06',
          closes_on: '2027-02-05',
          track: 'party_primary',
        },
        {
          election_key: 'in-cedar-primary',
          opens_on: '2027-01-06',
          closes_on: '2027-02-05',
          track: 'party_primary',
        },
        {
          election_key: 'in-birch-primary',
          opens_on: '2027-01-06',
          closes_on: '2027-02-05',
          track: 'party_primary',
        },
      ],
    });

    // Weekly-sweep turnover hold for Indiana through 2027-01-07 is active on 2027-01-06.
    const weeklySweepTurnoverDeferrals = new Map<string, string>([['IN', '2027-01-07']]);
    const turnoverDecision = evaluateTurnoverFreshness({
      today: '2027-01-06',
      termStartedOn: '2027-01-01',
      evidenceDate: '2026-12-28',
      hasBaselineComparison: true,
      hasCertifiedWinner: false,
      holdoverPolicy: statutoryHoldoverPolicy('IN', 'city-council'),
      noSuccessorCertified: false,
    });
    expect(turnoverDecision.status).toBe('hold_unconfirmed');

    // Non-09 UTC hourly run on January 6, 2027 (Indiana Eastern time = 09:29 EST).
    const jan6 = new Date('2027-01-06T14:29:00.000Z');
    const evaluated = await openParallelTracksByState(
      filingsRunContext({ bucket, now: jan6 }),
      jan6,
      {
        zoneOf: (state) => (state === 'IN' ? 'America/Indiana/Indianapolis' : null),
        extraWindows: [],
      },
    );

    // Filing windows for all three Indiana issuers are OPEN on January 6 despite the Jan 7 turnover deferral.
    expect(evaluated.open.jurisdictions).toEqual(
      new Set(['census:991001', 'census:991002', 'census:991003']),
    );
    expect(
      dueThisRun({ state: 'IN', jurisdictionKey: 'census:991001' }, evaluated.open, jan6),
    ).toBe(true);

    // Uncovered Indiana issuers lacking source references are queued for discovery.
    const discoveryQueue = findUncoveredOpenFilingIssuers({
      windows: evaluated.openWindowList,
      now: jan6,
      zoneOf: () => 'America/Indiana/Indianapolis',
      coveredStates: new Set(),
      coveredJurisdictions: new Set(['census:991001']),
      weeklySweepTurnoverDeferrals,
    });
    expect(discoveryQueue).toEqual([
      {
        state: 'IN',
        jurisdictionKey: 'census:991002',
        issuer: 'census:991002',
        opensOn: '2027-01-06',
        closesOn: '2027-02-05',
        electionDate: '2027-05-04',
        reason: 'uncovered_open_filing_window',
      },
      {
        state: 'IN',
        jurisdictionKey: 'census:991003',
        issuer: 'census:991003',
        opensOn: '2027-01-06',
        closesOn: '2027-02-05',
        electionDate: '2027-05-04',
        reason: 'uncovered_open_filing_window',
      },
    ]);
    const summary = summarizeUncoveredOpenFilingIssuers(discoveryQueue);
    expect(summary).toEqual([
      {
        state: 'IN',
        count: 2,
        earliestClose: '2027-02-05',
        latestClose: '2027-02-05',
        issuers: ['census:991002', 'census:991003'],
      },
    ]);
    expect(formatUncoveredOpenFilingSummary(summary)).toEqual([
      'uncovered_open_issuers state=IN windows=2 issuers=2 earliest_close=2027-02-05 latest_close=2027-02-05',
    ]);
  });
});

function sampleOfficeEntry(overrides: Partial<FilingOfficeEntry> = {}): FilingOfficeEntry {
  return FilingOfficeEntrySchema.parse({
    id: 'zz-sample-county',
    state: 'ZZ',
    name: 'Sample County Election Office',
    jurisdiction_key: 'county:99001',
    level: 'county',
    contests_covered: ['county', 'municipal'],
    watch_url: 'https://www.zz-county.example.test/elections',
    first_signal_route: null,
    proof_route: 'https://www.zz-county.example.test/candidates',
    backup_route: null,
    link_watch_mode: 'parent_page_opaque',
    last_checked_on: '2027-01-10',
    last_new_candidate_on: null,
    seats_estimated: 120,
    proven: true,
    ...overrides,
  });
}

describe('filing-office watch registry and alarms', () => {
  it('loads data/filings/filing-offices.yaml cleanly and excludes all 8 dead or unrelated offices', async () => {
    const entries = await loadFilingOffices();
    expect(entries.length).toBeGreaterThanOrEqual(400);
    for (const excluded of EXCLUDED_FILING_OFFICES) {
      const match = entries.find(
        (e) =>
          e.state === excluded.state &&
          (e.name.toLowerCase().includes(excluded.keyword) ||
            (e.watch_url ?? '').toLowerCase().includes(excluded.keyword.replaceAll(' ', ''))),
      );
      expect(match, `${excluded.state}:${excluded.keyword}`).toBeUndefined();
    }
    // Schema actively refuses adding any excluded office back.
    expect(
      FilingOfficeEntrySchema.safeParse({
        ...sampleOfficeEntry(),
        id: 'tx-hale-county',
        state: 'TX',
        name: 'Hale County',
        watch_url: 'https://www.halecounty.example.test/',
      }).success,
    ).toBe(false);
    expect(
      FilingOfficeEntrySchema.safeParse({
        ...sampleOfficeEntry(),
        id: 'ak-homer',
        state: 'AK',
        name: 'Homer City Clerk',
        watch_url: 'https://www.homer.example.test/',
      }).success,
    ).toBe(false);
  });

  it('triggers all three filing-office alarms and never asserts no candidates without an explicit office statement', () => {
    const noAddressOffice = sampleOfficeEntry({
      id: 'zz-no-address',
      name: 'Unaddressed County Office',
      watch_url: null,
      proof_route: null,
      seats_estimated: 400,
    });
    const closedZeroUnverified = sampleOfficeEntry({
      id: 'zz-closed-zero-unverified',
      name: 'Silent County Office',
      seats_estimated: 250,
    });
    const closedZeroExplicit = sampleOfficeEntry({
      id: 'zz-closed-zero-explicit',
      name: 'Explicit Empty County Office',
      seats_estimated: 180,
    });
    const stalledOffice = sampleOfficeEntry({
      id: 'zz-stalled-open',
      name: 'Stalled County Office',
      last_new_candidate_on: '2027-01-10',
      seats_estimated: 300,
    });
    const healthyOffice = sampleOfficeEntry({
      id: 'zz-healthy-open',
      name: 'Active County Office',
      last_new_candidate_on: '2027-01-13',
      seats_estimated: 150,
    });

    const evaluated = evaluateFilingOfficeAlarms(
      [
        {
          office: noAddressOffice,
          window: window({ state: 'ZZ', opensOn: '2027-01-10', closesOn: '2027-01-25' }),
          candidateCount: 0,
        },
        {
          office: closedZeroUnverified,
          window: window({ state: 'ZZ', opensOn: '2027-01-01', closesOn: '2027-01-13' }),
          candidateCount: 0,
          explicitNoCandidates: false,
        },
        {
          office: closedZeroExplicit,
          window: window({ state: 'ZZ', opensOn: '2027-01-01', closesOn: '2027-01-13' }),
          candidateCount: 0,
          explicitNoCandidates: true,
        },
        {
          office: stalledOffice,
          window: window({ state: 'ZZ', opensOn: '2027-01-05', closesOn: '2027-01-25' }),
          candidateCount: 4,
        },
        {
          office: healthyOffice,
          window: window({ state: 'ZZ', opensOn: '2027-01-05', closesOn: '2027-01-25' }),
          candidateCount: 6,
        },
      ],
      '2027-01-15',
    );

    expect(evaluated.alarms.map((a) => [a.officeId, a.kind, a.claimNoCandidates])).toEqual([
      ['zz-no-address', 'open_window_no_address', false],
      ['zz-stalled-open', 'list_stalled_during_window', false],
      ['zz-closed-zero-unverified', 'zero_names_after_close', false],
    ]);
    expect(evaluated.confirmedNoCandidateOfficeIds).toEqual(['zz-closed-zero-explicit']);

    // Daily unaddressed-office report sorts by seats descending, then closing date ascending.
    const report = officesWithoutAddressReport(
      [
        sampleOfficeEntry({
          id: 'zz-small',
          watch_url: null,
          proof_route: null,
          seats_estimated: 50,
        }),
        noAddressOffice,
        sampleOfficeEntry({ id: 'zz-addressed', seats_estimated: 900 }),
      ],
      new Map([
        ['zz-small', window({ closesOn: '2027-01-12' })],
        ['zz-no-address', window({ closesOn: '2027-01-25' })],
      ]),
    );
    expect(report.map((r) => [r.officeId, r.seatsEstimated, r.status])).toEqual([
      ['zz-no-address', 400, 'nobody_looks'],
      ['zz-small', 50, 'nobody_looks'],
    ]);
  });
});

describe('missing-vote-day body counter and statutory spring calendars', () => {
  it('counts recurring bodies with no known upcoming vote day by state and reports them in uncovered_open_issuers', () => {
    const missingNy = findMissingVoteDayBodies({
      state: 'NY',
      today: '2027-01-02',
      offices: [
        { slug: 'ny-village-a-mayor', jurisdictionKey: 'census:109513', seats: 1 },
        { slug: 'ny-village-a-trustees', jurisdictionKey: 'census:109513', seats: 4 },
        { slug: 'ny-village-b-mayor', jurisdictionKey: 'census:109520', seats: 1 },
        { slug: 'ny-city-c-mayor', jurisdictionKey: 'census:131239', seats: 1 },
        { slug: 'ny-governor', jurisdictionKey: 'state:NY', seats: 1 },
      ],
      elections: [{ officeSlug: 'ny-city-c-mayor', date: '2027-11-02' }],
    });
    expect(missingNy).toEqual([
      { state: 'NY', jurisdictionKey: 'census:109513', schedule: null, seats: 5 },
      { state: 'NY', jurisdictionKey: 'census:109520', schedule: null, seats: 1 },
    ]);

    const missingByState = countMissingVoteDayBodiesByState([
      ...missingNy,
      { state: 'SD', jurisdictionKey: 'census:175521', seats: 3 },
    ]);
    expect(missingByState).toEqual([
      {
        state: 'NY',
        bodiesWithoutVoteDay: 2,
        seatsWithoutVoteDay: 6,
        jurisdictions: ['census:109513', 'census:109520'],
      },
      {
        state: 'SD',
        bodiesWithoutVoteDay: 1,
        seatsWithoutVoteDay: 3,
        jurisdictions: ['census:175521'],
      },
    ]);

    const summary = summarizeUncoveredOpenFilingIssuers(
      [
        {
          state: 'NY',
          jurisdictionKey: 'census:131239',
          issuer: 'census:131239',
          opensOn: '2027-01-02',
          closesOn: '2027-02-09',
          electionDate: '2027-03-16',
          reason: 'uncovered_open_filing_window',
        },
      ],
      missingByState,
    );
    expect(summary).toEqual([
      {
        state: 'NY',
        count: 1,
        earliestClose: '2027-02-09',
        latestClose: '2027-02-09',
        issuers: ['census:131239'],
        missingVoteDayBodies: 2,
        missingVoteDaySeats: 6,
      },
      {
        state: 'SD',
        count: 0,
        earliestClose: 'none',
        latestClose: 'none',
        issuers: [],
        missingVoteDayBodies: 1,
        missingVoteDaySeats: 3,
      },
    ]);
    expect(formatUncoveredOpenFilingSummary(summary)).toEqual([
      'uncovered_open_issuers state=NY windows=1 issuers=1 earliest_close=2027-02-09 latest_close=2027-02-09 missing_vote_day_bodies=2',
      'uncovered_open_issuers state=SD windows=0 issuers=0 earliest_close=none latest_close=none missing_vote_day_bodies=1',
    ]);
  });

  it('publishes statutory spring calendar metadata for all seven spring-body states (NY, MA, ME, SD, MD, WV, SC)', () => {
    expect([...SPRING_CALENDAR_STATES]).toEqual(['NY', 'MA', 'ME', 'SD', 'MD', 'WV', 'SC']);
    expect(
      STATUTORY_SPRING_CALENDARS.map((c) => [c.state, c.bodyKind, c.statutorySpringDate2027]),
    ).toEqual([
      ['NY', 'village', '2027-03-16'],
      ['MA', 'town', null],
      ['ME', 'town', null],
      ['SD', 'township', '2027-03-02'],
      ['MD', 'municipality', null],
      ['WV', 'municipality', null],
      ['SC', 'municipality', null],
    ]);
  });

  it('emits structured undated_spring_bodies counter across NY, MA, ME, SD, MD, WV, SC when next_election_date is null', () => {
    const counter = countUndatedSpringBodies([
      { state: 'NY', jurisdictionKey: 'census:109513', next_election_date: null, seats: 5 },
      { state: 'NY', jurisdictionKey: 'census:109513', next_election_date: null, seats: 5 },
      { state: 'NY', jurisdictionKey: 'census:109520', next_election_date: '2027-03-16', seats: 5 },
      { state: 'MA', jurisdictionKey: 'census:166526', next_election_date: null, seats: 7 },
      { state: 'ME', jurisdictionKey: 'census:166223', next_election_date: null, seats: 3 },
      { state: 'SD', jurisdictionKey: 'census:175521', next_election_date: null, seats: 3 },
      { state: 'MD', jurisdictionKey: 'census:150001', next_election_date: null, seats: 5 },
      { state: 'WV', jurisdictionKey: 'census:180001', next_election_date: null, seats: 6 },
      { state: 'SC', jurisdictionKey: 'census:190001', next_election_date: null, seats: 5 },
      // Non-spring state is excluded from the spring counter.
      { state: 'TX', jurisdictionKey: 'census:200001', next_election_date: null, seats: 5 },
    ]);

    expect(counter.total).toBe(7);
    expect(counter.totalSeats).toBe(34);
    expect(counter.countsByState).toEqual({
      MA: 1,
      MD: 1,
      ME: 1,
      NY: 1,
      SC: 1,
      SD: 1,
      WV: 1,
    });

    const telemetry = buildUncoveredOpenIssuersTelemetry({
      summary: [
        {
          state: 'NY',
          count: 1,
          earliestClose: '2027-02-09',
          latestClose: '2027-02-09',
          issuers: ['census:131239'],
          missingVoteDayBodies: 1,
          missingVoteDaySeats: 5,
        },
      ],
      undatedSpringBodies: counter,
    });

    expect(telemetry).toEqual({
      event: 'filings.uncovered_open_issuers',
      uncovered_windows: 1,
      uncovered_states: [
        {
          state: 'NY',
          count: 1,
          earliestClose: '2027-02-09',
          latestClose: '2027-02-09',
          issuers: ['census:131239'],
          missingVoteDayBodies: 1,
          missingVoteDaySeats: 5,
        },
      ],
      undated_spring_bodies: {
        total: 7,
        total_seats: 34,
        by_state: {
          MA: 1,
          MD: 1,
          ME: 1,
          NY: 1,
          SC: 1,
          SD: 1,
          WV: 1,
        },
      },
    });
  });
});
