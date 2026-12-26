import { describe, expect, it } from 'vitest';
import {
  CARRIED_DIRECTORY_OUTCOMES,
  DEFERRED_EDITION_EFFECTIVE_DATES,
  ROSTER_UNCONFIRMED_DAYS,
  evaluateSpecialDistrictSeatRetention,
  isDeferredNyCountyEdition,
  isRosterAgeUnconfirmed,
  isRosterReadKept,
  isSourceDeferredByEditionDate,
  isStaleRosterHeading,
  parseRosterHeadingEndYear,
  resolveDirectoryCheck,
  resolveDirectoryCheckOnDay,
  resolveSpecialDistrictChangeDay,
  shouldKeepPreviousDirectoryRows,
} from './roster-retention.ts';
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

  it('defers 2027 New York Clinton and Warren county lists until January 1, 2027', () => {
    expect(DEFERRED_EDITION_EFFECTIVE_DATES['ny-clinton-officials']).toBe('2027-01-01');
    expect(DEFERRED_EDITION_EFFECTIVE_DATES['ny-warren-officials']).toBe('2027-01-01');

    expect(isSourceDeferredByEditionDate('ny-clinton-officials', '2026-12-26')).toBe(true);
    expect(isSourceDeferredByEditionDate('ny-warren-officials', '2026-12-31')).toBe(true);
    expect(isSourceDeferredByEditionDate('ny-clinton-officials', '2027-01-01')).toBe(false);
    expect(isSourceDeferredByEditionDate('ny-warren-officials', '2027-01-01')).toBe(false);
    expect(isSourceDeferredByEditionDate('ny-chautauqua-officials', '2026-12-26')).toBe(false);

    expect(isDeferredNyCountyEdition('Clinton County', '2026-12-31')).toBe(true);
    expect(isDeferredNyCountyEdition('Warren', '2026-12-31')).toBe(true);
    expect(isDeferredNyCountyEdition('Clinton', '2027-01-01')).toBe(false);
    expect(isDeferredNyCountyEdition('Warren County', '2027-01-01')).toBe(false);
    expect(isDeferredNyCountyEdition('Albany', '2026-12-26')).toBe(false);
  });

  it('resolves per-state and per-district special-district change days without blanket NJ or VT dates', () => {
    // NY: January 1 under Public Officers Law § 4(1) across December, July, November, and Belfast schedules.
    expect(
      resolveSpecialDistrictChangeDay({ state: 'NY', schedule: 'ny_district_fire' }, 2027),
    ).toMatchObject({
      date: '2027-01-01',
      precision: 'day',
    });
    expect(
      resolveSpecialDistrictChangeDay({ state: 'NY', schedule: 'ny_district_fire_july' }, 2027),
    ).toMatchObject({
      date: '2027-01-01',
      precision: 'day',
    });

    // NJ: February-election districts hand over at noon on the first Tuesday in March (2027-03-02).
    expect(
      resolveSpecialDistrictChangeDay({ state: 'NJ', schedule: 'nj_district_fire_february' }, 2027),
    ).toMatchObject({ date: '2027-03-02', precision: 'day' });
    // NJ November-election districts (e.g., Hopewell FD 1, Lambertville FD 1) NEVER inherit March 2.
    expect(
      resolveSpecialDistrictChangeDay({ state: 'NJ', schedule: 'nj_district_fire_november' }, 2027),
    ).toMatchObject({ date: null, precision: null });
    expect(
      resolveSpecialDistrictChangeDay(
        {
          state: 'NJ',
          schedule: 'nj_district_fire_november',
          printedChangeDate: '2027-01-01',
        },
        2027,
      ),
    ).toMatchObject({ date: '2027-01-01', precision: 'day' });
    expect(
      resolveSpecialDistrictChangeDay({ state: 'NJ', schedule: 'nj_district_fire_unknown' }, 2027),
    ).toMatchObject({ date: null, precision: null });

    // VT: Printed meeting month/date overrides statutory second Monday in January (2027-01-11).
    expect(
      resolveSpecialDistrictChangeDay({ state: 'VT', schedule: 'vt_district_fire_meeting' }, 2027),
    ).toMatchObject({ date: '2027-01-11', precision: 'day' });
    expect(
      resolveSpecialDistrictChangeDay(
        { state: 'VT', schedule: 'vt_district_fire_meeting', printedChangeDate: '2027-05' },
        2027,
      ),
    ).toMatchObject({ date: '2027-05', precision: 'month' });
    expect(
      resolveSpecialDistrictChangeDay(
        { state: 'VT', schedule: 'vt_district_fire_meeting', printedChangeDate: '2027-07' },
        2027,
      ),
    ).toMatchObject({ date: '2027-07', precision: 'month' });
    expect(
      resolveSpecialDistrictChangeDay({ state: 'VT', schedule: 'vt_district_efud_meeting' }, 2027),
    ).toMatchObject({ date: '2027-05-12', precision: 'day' });

    // ME and NH have no single statewide handover day; only printed district dates apply.
    expect(resolveSpecialDistrictChangeDay({ state: 'ME' }, 2027).date).toBeNull();
    expect(resolveSpecialDistrictChangeDay({ state: 'NH' }, 2027).date).toBeNull();
    expect(
      resolveSpecialDistrictChangeDay({ state: 'NH', printedChangeDate: '2027-03-16' }, 2027),
    ).toMatchObject({ date: '2027-03-16', precision: 'day' });
  });

  it('refuses stale roster heading years and guards seats across NY, NJ, VT, ME, and NH change days', () => {
    expect(parseRosterHeadingEndYear('Commissioners 2025')).toBe(2025);
    expect(parseRosterHeadingEndYear('2025/2026 Board of Fire Commissioners')).toBe(2026);
    expect(parseRosterHeadingEndYear('Board of Fire Commissioners')).toBeNull();

    expect(isStaleRosterHeading('Commissioners 2025', '2026-12-26')).toBe(true);
    expect(isStaleRosterHeading('2025/2026 Board', '2026-12-26', '2026-03-03')).toBe(true);
    expect(isStaleRosterHeading('2026 Board', '2026-12-26')).toBe(false);

    // Stale page heading is refused rather than loaded.
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NJ',
        schedule: 'nj_district_fire_february',
        readOn: '2026-12-26',
        today: '2026-12-26',
        pageHeading: 'Commissioners 2025',
      }),
    ).toEqual({ action: 'refuse', reason: 'stale_heading_year' });

    // NY Dec 8 winner is deferred before Jan 1 and current on Jan 1.
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NY',
        schedule: 'ny_district_fire',
        readOn: '2026-12-26',
        today: '2026-12-31',
        termStart: '2027-01-01',
        termEnd: '2031-12-31',
      }),
    ).toEqual({ action: 'defer_until_start', termStart: '2027-01-01' });

    // NY seat with printed term_end 2026-12-31 and no Dec 8 winner yet is HELD (neither emptied nor unflagged).
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NY',
        schedule: 'ny_district_fire',
        readOn: '2026-12-26',
        today: '2027-01-05',
        termEnd: '2026-12-31',
        hasPrintedWinner: false,
      }),
    ).toEqual({ action: 'hold_term_ended', termEndedOn: '2026-12-31' });
    // Once a printed winner is available for that seat, the ended prior holder expires cleanly.
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NY',
        schedule: 'ny_district_fire',
        readOn: '2026-12-26',
        today: '2027-01-05',
        termEnd: '2026-12-31',
        hasPrintedWinner: true,
      }),
    ).toEqual({ action: 'expire', termEndedOn: '2026-12-31' });

    // NY undated board read Dec 26 is kept with its read date pending reread after Jan 1 (not emptied blindly).
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NY',
        schedule: 'ny_district_fire',
        readOn: '2026-12-26',
        today: '2027-01-05',
      }),
    ).toMatchObject({
      action: 'keep_pending_reread',
      readOn: '2026-12-26',
      changeDay: '2027-01-01',
    });
    // After a post-Jan-1 reread, it is current again.
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NY',
        schedule: 'ny_district_fire',
        readOn: '2027-01-12',
        today: '2027-01-12',
      }),
    ).toEqual({ action: 'keep_current', readOn: '2027-01-12' });

    // VT Dorset FD 1 (meets in May) is NOT flagged on Jan 11; flagged only once May arrives.
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'VT',
        schedule: 'vt_district_fire_meeting',
        printedChangeDate: '2027-05',
        readOn: '2026-12-26',
        today: '2027-01-15',
      }),
    ).toEqual({ action: 'keep_current', readOn: '2026-12-26' });
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'VT',
        schedule: 'vt_district_fire_meeting',
        printedChangeDate: '2027-05',
        readOn: '2026-12-26',
        today: '2027-05-01',
      }),
    ).toMatchObject({ action: 'keep_pending_reread', changeDay: '2027-05' });

    // NJ November-election fire district (Lambertville FD 1, starts Jan 1) is NOT affected by March 2.
    expect(
      evaluateSpecialDistrictSeatRetention({
        state: 'NJ',
        schedule: 'nj_district_fire_november',
        printedChangeDate: '2027-01-01',
        readOn: '2027-01-10',
        today: '2027-03-03',
      }),
    ).toEqual({ action: 'keep_current', readOn: '2027-01-10' });
  });
});
