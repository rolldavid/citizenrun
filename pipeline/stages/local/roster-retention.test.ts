import { describe, expect, it } from 'vitest';
import {
  CARRIED_DIRECTORY_OUTCOMES,
  ROSTER_UNCONFIRMED_DAYS,
  WV_CHARLESTON_SEAT_COUNT,
  WV_CHARLESTON_TERM_END,
  WV_CHARLESTON_TERM_STOP,
  WV_CHARLESTON_UNIT_KEY,
  compareDirectoryEditionsByBody,
  evaluateLocalTermHold,
  evaluateWvCharlestonTermStop,
  isDirectoryEditionCurrent,
  isRosterAgeUnconfirmed,
  isRosterReadKept,
  isTermCurrentForElection,
  isWvCharlestonUnit,
  normalizeTermEndIso,
  normalizeTermEndWritten,
  partitionAuditRosterRowsByTerm,
  resolveDirectoryCheck,
  resolveDirectoryCheckOnDay,
  shouldKeepPreviousDirectoryRows,
} from './roster-retention.ts';
import { leagueFallback } from './municipal-mayors.ts';
import { mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { DirectoryHolder, StoredDirectories } from './state.ts';
import { jurisdiction as rowJurisdiction, office as rowOffice } from '../../bundle/testing/rows.ts';

function makeHolding(
  officeKey: string,
  name: string,
  extra: Partial<RosterHolding> = {},
): RosterHolding {
  const parts = name.split(' ');
  const first = parts[0] ?? name;
  const last = parts.at(-1) ?? name;
  return {
    kind: 'directory',
    directory: 'zz-fixture-directory',
    officeKey,
    name,
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: null,
    proof: {
      source_url: 'https://directory.fixture.gov/board',
      quote: `${name}, Board Member`,
      confidence: 'medium',
      checked_at: '2026-12-15T06:00:00.000Z',
    },
    sinceProof: null,
    termEndProof: null,
    website: null,
    ...extra,
  };
}

describe('roster retention helpers', () => {
  it('keeps valid non-future roster read dates past 7 and 21 days while rejecting future dates', () => {
    expect(isRosterReadKept('2026-12-15', '2026-12-15')).toBe(true);
    expect(isRosterReadKept('2026-12-15', '2026-12-22')).toBe(true);
    expect(isRosterReadKept('2026-12-15', '2027-01-04')).toBe(true); // day 20
    expect(isRosterReadKept('2026-12-15', '2027-06-15')).toBe(true); // 6 months
    expect(isRosterReadKept('2026-12-16', '2026-12-15')).toBe(false); // future
    expect(isRosterReadKept('not-a-date', '2026-12-15')).toBe(false);

    expect(ROSTER_UNCONFIRMED_DAYS).toBe(21);
    expect(isRosterAgeUnconfirmed('2026-12-15', '2027-01-05')).toBe(false); // day 21
    expect(isRosterAgeUnconfirmed('2026-12-15', '2027-01-06')).toBe(true); // day 22
  });

  it('preserves previous directory rows on empty reads or drastic drops', () => {
    expect(shouldKeepPreviousDirectoryRows(0, 0)).toBe(false);
    expect(shouldKeepPreviousDirectoryRows(5, 0)).toBe(true);
    expect(shouldKeepPreviousDirectoryRows(20, 4)).toBe(true);
    expect(shouldKeepPreviousDirectoryRows(20, 12)).toBe(false);
    expect(shouldKeepPreviousDirectoryRows(4, 2)).toBe(false);
  });

  it('resolves fresh ok checks and carried failure checks with original retained timestamps', () => {
    const key = 'fixture-dir';
    const retainedAt = '2026-12-15T06:00:00.000Z';
    const attemptAt = '2027-01-04T06:00:00.000Z'; // 20 days later
    const nowMs = Date.parse('2027-01-04T12:00:00.000Z');

    const okRead: { read_at: string; payload: StoredDirectories } = {
      read_at: attemptAt,
      payload: {
        rows: [],
        outcomes: { [key]: 'ok' },
        attempted_at: { [key]: retainedAt },
      },
    };
    expect(resolveDirectoryCheck(okRead, key, nowMs)).toEqual({
      at: retainedAt,
      day: '2026-12-15',
      carried: false,
    });

    for (const outcome of CARRIED_DIRECTORY_OUTCOMES) {
      const carriedRead: { read_at: string; payload: StoredDirectories } = {
        read_at: attemptAt,
        payload: {
          rows: [],
          outcomes: { [key]: outcome },
          attempted_at: { [key]: attemptAt },
          retained_checks: { [key]: retainedAt },
        },
      };
      expect(resolveDirectoryCheck(carriedRead, key, nowMs), outcome).toEqual({
        at: retainedAt,
        day: '2026-12-15',
        carried: true,
      });
      expect(resolveDirectoryCheckOnDay(carriedRead, key, '2027-01-04'), outcome).toEqual({
        at: retainedAt,
        day: '2026-12-15',
        carried: true,
      });
    }

    // Missing retained_checks on a failed outcome fails closed.
    expect(
      resolveDirectoryCheck(
        {
          read_at: attemptAt,
          payload: { outcomes: { [key]: 'fetch_error' } },
        },
        key,
        nowMs,
      ),
    ).toBeNull();

    // ok outcome with retained_checks present fails closed.
    expect(
      resolveDirectoryCheck(
        {
          read_at: attemptAt,
          payload: {
            outcomes: { [key]: 'ok' },
            retained_checks: { [key]: retainedAt },
          },
        },
        key,
        nowMs,
      ),
    ).toBeNull();
  });

  it('emits board facts from carried directory rows using the original last-good check date', () => {
    const unit = rowJurisdiction('census:999001', {
      state: 'ZZ',
      kind: 'city',
      name: 'Fixture City',
      parent_key: 'state:ZZ',
      population: 12000,
      census_active: true,
      website: 'https://fixturecity.gov',
    });
    const office = rowOffice('zz-fixture-city-council', {
      jurisdiction_key: unit.source_key,
      district_key: 'tiger:place:9999999',
      office_type_id: 'city-council',
      title: 'Fixture City Council',
      placeholder: false,
      seats: 5,
      body_size: 5,
      term_years: 4,
      partisan: false,
    });
    const row: DirectoryHolder = {
      directory: 'zz-dir',
      unit_name: 'Fixture City',
      unit_kind: 'city',
      office_title: 'Council Member',
      body_name: 'City Council',
      role: 'member',
      seat: null,
      name: 'Dana Fox',
      first: 'Dana',
      middle: null,
      last: 'Fox',
      suffix: null,
      term_start: null,
      term_end: null,
      body_size: 5,
      term_years: 4,
      meeting_schedule: 'First Tuesday at 7:00 PM',
      unit_site: 'https://fixturecity.gov',
      body_page: 'https://fixturecity.gov/council',
      source_url: 'https://directory.zz.gov/cities/fixture',
      quote: 'Fixture City Council — 5 members, 4-year terms, meets 1st Tuesday at 7:00 PM',
      read_on: '2026-12-21',
    };

    const placed = placeDirectoryRows({
      rows: [row],
      outcomes: { 'zz-dir': 'refused' },
      retainedChecks: { 'zz-dir': '2026-12-21T06:00:00.000Z' },
      attemptedAt: { 'zz-dir': '2026-12-22T06:00:00.000Z' },
      units: [unit],
      offices: [
        {
          slug: office.slug,
          jurisdictionKey: unit.source_key,
          officeTypeId: 'city-council',
          seats: 5,
          label: null,
        },
      ],
      records: new Map([[office.slug, office]]),
      checkedAt: '2026-12-22T06:00:00.000Z',
      today: '2026-12-22',
    });

    const byField = new Map(placed.facts.map((f) => [f.field, f]));
    expect(byField.get('body_size')?.value).toBe(5);
    expect(byField.get('term_years')?.value).toBe(4);
    expect(byField.get('body_page_url')?.value).toBe('https://fixturecity.gov/council');
    expect(byField.get('body_size')?.evidence.checked_at).toBe('2026-12-21T06:00:00.000Z');
    expect(byField.get('term_years')?.evidence.checked_at).toBe('2026-12-21T06:00:00.000Z');
    // Carried facts must not record fresh attempt credit.
    expect(placed.attempts).toEqual([]);
  });

  it('merges multi-seat boards per seat and vacancy without wiping carried board members', () => {
    const board = 'zz-county-board-of-commissioners';
    const sevenCarried = [
      makeHolding(board, 'Alice One', { carried: true, seatLabel: 'Seat 1' }),
      makeHolding(board, 'Bob Two', { carried: true, seatLabel: 'Seat 2' }),
      makeHolding(board, 'Cara Three', { carried: true, seatLabel: 'Seat 3' }),
      makeHolding(board, 'Dan Four', { carried: true, seatLabel: 'Seat 4' }),
      makeHolding(board, 'Eva Five', { carried: true, seatLabel: 'Seat 5' }),
      makeHolding(board, 'Fred Six', { carried: true, seatLabel: 'Seat 6' }),
      makeHolding(board, 'Gina Seven', { carried: true, seatLabel: 'Seat 7' }),
    ];

    // 7 carried + 1 current replacement on Seat 1 -> 7 total (1 current + 6 carried), never 1.
    const withOneCurrent = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[board, 7]]),
      derived: [],
      holdings: [
        ...sevenCarried,
        makeHolding(board, 'Nadia New', {
          seatLabel: 'Seat 1',
          proof: {
            source_url: 'https://county.fixture.gov/board',
            quote: 'Nadia New, Seat 1',
            confidence: 'medium',
            checked_at: '2026-12-24T06:00:00.000Z',
          },
        }),
      ],
    });
    expect(withOneCurrent.officeholders).toHaveLength(7);
    expect(withOneCurrent.people.map((p) => p.name)).toContain('Nadia New');
    expect(withOneCurrent.people.map((p) => p.name)).not.toContain('Alice One');

    // 7 carried + 1 labeled vacancy on Seat 3 -> 6 named seats kept, never 0.
    const withLabeledVacancy = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[board, 7]]),
      derived: [],
      vacancies: [
        {
          office_key: board,
          start: null,
          end: null,
          seat_label: 'Seat 3',
          source_url: 'https://county.fixture.gov/vacancies',
          checked_at: '2026-12-24T06:00:00.000Z',
        },
      ],
      holdings: sevenCarried,
    });
    expect(withLabeledVacancy.officeholders).toHaveLength(6);
    expect(withLabeledVacancy.people.map((p) => p.name)).not.toContain('Cara Three');

    // 7 carried + 1 unlabeled vacancy -> at most 6 named seats kept, never 0.
    const withUnlabeledVacancy = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[board, 7]]),
      derived: [],
      vacancies: [
        {
          office_key: board,
          start: null,
          end: null,
          seat_label: null,
          source_url: 'https://county.fixture.gov/vacancies',
          checked_at: '2026-12-24T06:00:00.000Z',
        },
      ],
      holdings: sevenCarried,
    });
    expect(withUnlabeledVacancy.officeholders).toHaveLength(6);
  });

  it('parses MM/YYYY term ends (11/2024) and refuses pre-election editions and expired terms', () => {
    expect(normalizeTermEndWritten('11/2024')).toBe('2024-11');
    expect(normalizeTermEndWritten('12/11/2026')).toBe('2026-12-11');
    expect(normalizeTermEndWritten('13/2024')).toBeNull();
    expect(normalizeTermEndIso('11/2024')).toBe('2024-11-30');
    expect(evaluateLocalTermHold('11/2024', '2026-12-26')).toEqual({ status: 'expired' });
    expect(evaluateLocalTermHold('12/2026', '2026-12-26')).toEqual({ status: 'current' });

    // Pre-election edition refusal (Benzie MI revised 2024-04-18 vs 2024-11-05 election).
    expect(isDirectoryEditionCurrent('2024-04-18', '2024-11-05')).toBe(false);
    expect(isDirectoryEditionCurrent('2024-12-01', '2024-11-05')).toBe(true);
    expect(isDirectoryEditionCurrent('05/2025', '2026-06-02')).toBe(false);

    // Individual term checks against today and last election.
    expect(isTermCurrentForElection('11/2024', '2024-11-05', '2026-12-26')).toBe(false);
    expect(isTermCurrentForElection('11/2024', null, '2026-12-26')).toBe(false);
    expect(isTermCurrentForElection('2028-12-08', '2026-11-03', '2026-12-26')).toBe(true);
  });

  it('compares directory editions body by body and retains any missing board on its own', () => {
    const previous = [
      { body: 'gratton-school', name: 'A' },
      { body: 'gratton-school', name: 'B' },
      { body: 'salida-school', name: 'C' },
      { body: 'salida-school', name: 'D' },
    ];
    const current = [
      { body: 'gratton-school', name: 'A' },
      { body: 'gratton-school', name: 'E' },
      { body: 'waterford-city', name: 'F' },
    ];

    const diff = compareDirectoryEditionsByBody(previous, current, (r) => r.body);
    expect(diff.retainedBodies).toEqual(['salida-school']);
    expect(diff.addedBodies).toEqual(['waterford-city']);
    expect(diff.reducedBodies).toEqual([
      {
        bodyKey: 'salida-school',
        previousCount: 2,
        currentCount: 0,
        retainedPrevious: true,
      },
    ]);
    expect(diff.merged.map((r) => `${r.body}:${r.name}`)).toEqual([
      'gratton-school:A',
      'gratton-school:E',
      'salida-school:C',
      'salida-school:D',
      'waterford-city:F',
    ]);
  });

  it('uses leagueFallback with configurable county directory keys so a 5-seat board stays at 5 names', () => {
    const board = 'zz-five-seat-board';
    const primary = ['One A', 'Two B', 'Three C', 'Four D', 'Five E'].map((name) =>
      makeHolding(board, name, { directory: 'zz-primary-roster' }),
    );
    const county = makeHolding(board, 'Six Extra', { directory: 'zz-county-list' });
    const fallbackKeys = new Set(['zz-county-list']);

    const filtered = leagueFallback([...primary, county], [], [], fallbackKeys);
    expect(filtered).toHaveLength(5);
    expect(filtered.map((h) => h.name)).not.toContain('Six Extra');
  });

  it('ends Charleston WV municipal seats cleanly on 2027-01-04 without dropping running sibling terms', () => {
    expect(WV_CHARLESTON_UNIT_KEY).toBe('census:176983');
    expect(WV_CHARLESTON_TERM_END).toBe('2027-01-03');
    expect(WV_CHARLESTON_TERM_STOP).toBe('2027-01-04');
    expect(WV_CHARLESTON_SEAT_COUNT).toBe(29);

    // Strictly identifies Charleston, WV and never matches South Charleston or Charleston, SC.
    expect(isWvCharlestonUnit({ state: 'WV', unitKey: 'census:176983' })).toBe(true);
    expect(isWvCharlestonUnit({ state: 'WV', unitName: 'Charleston city' })).toBe(true);
    expect(isWvCharlestonUnit({ state: 'WV', unitName: 'City of Charleston' })).toBe(true);
    expect(isWvCharlestonUnit({ state: 'WV', unitName: 'South Charleston' })).toBe(false);
    expect(isWvCharlestonUnit({ state: 'WV', unitName: 'South Charleston city' })).toBe(false);
    expect(isWvCharlestonUnit({ state: 'SC', unitName: 'Charleston city' })).toBe(false);

    // Through 2027-01-03, outgoing 2023-2027 officers (dated 1/04/2027 or undated council rows)
    // remain current, while an already-expired earlier term on the same page is dropped.
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: '1/04/2027',
        readOn: '2026-12-27',
        today: '2027-01-03',
      }),
    ).toEqual({ status: 'current' });
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: null,
        readOn: '2026-12-27',
        today: '2027-01-03',
      }),
    ).toEqual({ status: 'current' });
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: '6/30/2025',
        readOn: '2026-12-27',
        today: '2027-01-03',
      }),
    ).toEqual({ status: 'expired' });

    // On 2027-01-04, outgoing 1/04/2027 and undated council rows expire immediately (no 60-day
    // hold), while a running 2027-2031 term or a certified 2026 winner stays current.
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: '1/04/2027',
        readOn: '2026-12-27',
        today: '2027-01-04',
      }),
    ).toEqual({ status: 'expired' });
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: null,
        readOn: '2026-12-27',
        today: '2027-01-04',
      }),
    ).toEqual({ status: 'expired' });
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: '2031-01-06',
        readOn: '2027-01-04',
        today: '2027-01-04',
      }),
    ).toEqual({ status: 'current' });
    expect(
      evaluateWvCharlestonTermStop({
        termEnd: null,
        readOn: '2026-12-27',
        today: '2027-01-04',
        certifiedWinnerMatch: true,
      }),
    ).toEqual({ status: 'current' });

    // Mixed audit page: ended terms standing beside running ones drop per row without ever
    // discarding officers whose terms are still running on today.
    const auditPageRows = [
      { id: 'charleston-mayor-outgoing', charleston: true, termEnd: '1/04/2027' },
      { id: 'charleston-treasurer-outgoing', charleston: true, termEnd: '1/04/2027' },
      { id: 'charleston-judge-outgoing', charleston: true, termEnd: '1/04/2027' },
      { id: 'charleston-council-undated', charleston: true, termEnd: null },
      { id: 'charleston-mayor-new', charleston: true, termEnd: '2031-01-06' },
      { id: 'belington-ended-2025', charleston: false, termEnd: '3/31/2025' },
      { id: 'belington-running-2027', charleston: false, termEnd: '3/31/2027' },
      { id: 'belington-running-2029', charleston: false, termEnd: '3/31/2029' },
    ];
    const partitioned = partitionAuditRosterRowsByTerm(auditPageRows, {
      today: '2027-01-04',
      getTermEnd: (r) => r.termEnd,
      getReadOn: () => '2026-12-27',
      isCharlestonRow: (r) => r.charleston,
    });
    expect(partitioned.running.map((r) => r.id)).toEqual([
      'charleston-mayor-new',
      'belington-running-2027',
      'belington-running-2029',
    ]);
    expect(partitioned.ended.map((r) => r.id)).toEqual([
      'charleston-mayor-outgoing',
      'charleston-treasurer-outgoing',
      'charleston-judge-outgoing',
      'charleston-council-undated',
      'belington-ended-2025',
    ]);
  });

  it('drops outgoing Charleston WV directory rows on 2027-01-04 in placeDirectoryRows while keeping running terms', () => {
    const charleston = rowJurisdiction('census:176983', {
      state: 'WV',
      kind: 'city',
      name: 'Charleston city',
      parent_key: 'census:176937',
      population: 46482,
      census_active: true,
      website: 'https://www.charlestonwv.gov/',
    });
    const belington = rowJurisdiction('census:114897', {
      state: 'WV',
      kind: 'city',
      name: 'Belington town',
      parent_key: 'census:176918',
      population: 1805,
      census_active: true,
      website: null,
    });
    const charlestonCouncil = rowOffice('wv-charleston-city-council-at-large', {
      jurisdiction_key: charleston.source_key,
      district_key: 'tiger:place:5414600',
      office_type_id: 'city-council',
      title: 'Charleston city Council At-Large',
      placeholder: false,
      seats: 6,
      body_size: 26,
      term_years: 4,
      partisan: true,
    });
    const belingtonCouncil = rowOffice('wv-belington-town-council', {
      jurisdiction_key: belington.source_key,
      district_key: 'tiger:place:5405764',
      office_type_id: 'city-council',
      title: 'Belington town Council',
      placeholder: false,
      seats: 5,
      body_size: 5,
      term_years: 4,
      partisan: null,
    });
    const baseRow: Omit<DirectoryHolder, 'unit_name' | 'name' | 'first' | 'last' | 'term_end'> = {
      directory: 'wv-audit-fixture',
      unit_kind: 'city',
      office_title: 'Council Member',
      body_name: 'City Council',
      role: 'member',
      seat: null,
      middle: null,
      suffix: null,
      term_start: '2023-01-03',
      body_size: null,
      term_years: 4,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: 'https://www.wvsao.gov/ChiefInspector/Default',
      quote: 'Elective: Council Members',
      read_on: '2026-12-27',
    };
    const rows: DirectoryHolder[] = [
      {
        ...baseRow,
        unit_name: 'Charleston city',
        name: 'Becki Ceperley',
        first: 'Becki',
        last: 'Ceperley',
        term_end: null,
      },
      {
        ...baseRow,
        unit_name: 'Charleston city',
        name: 'Linda Bodie',
        first: 'Linda',
        last: 'Bodie',
        term_end: '2031-01-06',
      },
      {
        ...baseRow,
        unit_name: 'Belington town',
        name: 'Dana Running',
        first: 'Dana',
        last: 'Running',
        term_end: '2027-03-31',
      },
    ];
    const common = {
      rows,
      outcomes: { 'wv-audit-fixture': 'ok' },
      units: [charleston, belington],
      offices: [
        {
          slug: charlestonCouncil.slug,
          jurisdictionKey: charleston.source_key,
          officeTypeId: 'city-council',
          seats: 6,
          label: null,
        },
        {
          slug: belingtonCouncil.slug,
          jurisdictionKey: belington.source_key,
          officeTypeId: 'city-council',
          seats: 5,
          label: null,
        },
      ],
      records: new Map([
        [charlestonCouncil.slug, charlestonCouncil],
        [belingtonCouncil.slug, belingtonCouncil],
      ]),
    };

    // On 2027-01-03, outgoing undated Charleston council row and running Belington row stay seated.
    const jan3 = placeDirectoryRows({
      ...common,
      checkedAt: '2027-01-03T06:00:00.000Z',
      today: '2027-01-03',
    });
    expect(jan3.holdings.map((h) => h.name).sort()).toEqual([
      'Becki Ceperley',
      'Dana Running',
      'Linda Bodie',
    ]);

    // On 2027-01-04, outgoing Charleston row drops immediately (no 60-day hold) while both the
    // running 2031 Charleston row and the running Belington row remain seated.
    const jan4 = placeDirectoryRows({
      ...common,
      checkedAt: '2027-01-04T06:00:00.000Z',
      today: '2027-01-04',
    });
    expect(jan4.holdings.map((h) => h.name).sort()).toEqual(['Dana Running', 'Linda Bodie']);
  });
});
