import { describe, expect, it } from 'vitest';
import {
  CARRIED_DIRECTORY_OUTCOMES,
  DEFERRED_EDITION_EFFECTIVE_DATES,
  ROSTER_UNCONFIRMED_DAYS,
  WV_CHARLESTON_SEAT_COUNT,
  WV_CHARLESTON_TERM_END,
  WV_CHARLESTON_TERM_STOP,
  WV_CHARLESTON_UNIT_KEY,
  californiaHandoverDate,
  californiaSchoolBoardHandoverDate,
  californiaSpecialDistrictHandoverDate,
  californiaTermEndBoundary,
  certifiedWinnerMatchesHolder,
  compareDirectoryEditionsByBody,
  evaluateCaliforniaTermGuard,
  evaluateCountyDirectoryRefreshSchedule,
  evaluateCountyListSeatGuard,
  evaluateDirectoryTermHold,
  evaluateLocalTermHold,
  evaluateRosterTurnover,
  evaluateSpecialDistrictSeatRetention,
  evaluateWvCharlestonTermStop,
  filterRowsForStaleDirectoryEdition,
  indexCertifiedWinnersByOffice,
  hasCertifiedSuccessorForTermEnd,
  isDeferredNyCountyEdition,
  isDirectoryEditionCurrent,
  isDirectoryListRefreshedAfter,
  isRosterAgeUnconfirmed,
  isRosterReadKept,
  isSourceDeferredByEditionDate,
  isStaleRosterHeading,
  isTermCurrentForElection,
  isUnchangedEditionAfterElection,
  isWvCharlestonUnit,
  matchCertifiedWinnerForTermEnd,
  mostRecentCaliforniaHandoverOnOrBefore,
  normalizeTermEndIso,
  normalizeTermEndWritten,
  nthWeekdayOfMonth,
  parseRosterHeadingEndYear,
  partitionAuditRosterRowsByTerm,
  resolveBareYearTermEndIso,
  resolveDirectoryCheck,
  resolveDirectoryCheckOnDay,
  resolveSpecialDistrictChangeDay,
  shouldKeepPreviousDirectoryRows,
} from './roster-retention.ts';
import { arHoldPeriod } from '../../sources/state-local-rosters/ar.ts';
import { kyHoldPeriod } from '../../sources/state-local-rosters/ky.ts';
import { txCourtHoldPeriod } from '../../sources/state-local-rosters/tx-courts.ts';
import { leagueFallback } from './municipal-mayors.ts';
import { districtHoldings, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import type { ListedHolderRow, RosterHolding } from '../s09-local.ts';
import type { DirectoryHolder, StoredDirectories } from './state.ts';
import { jurisdiction as rowJurisdiction, office as rowOffice } from '../../bundle/testing/rows.ts';

/** The names held back because their term is over, with the office each was listed for. */
const termOver = (listed: readonly ListedHolderRow[]) =>
  listed.flatMap((row) => (row.reason === 'term_over' ? [[row.office_key, row.name]] : []));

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

  it('evaluates statutory turnover by term end, post-term dating, 60-day hold, and expiry', () => {
    expect(evaluateRosterTurnover({ termEnd: null, today: '2027-01-10' })).toEqual({
      status: 'current',
      reason: 'in_term',
    });
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-01-03', asOf: '2026-09-01' }),
    ).toEqual({ status: 'current', reason: 'in_term' });
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-01-04', asOf: '2026-09-01' }),
    ).toEqual({ status: 'held', termEndedOn: '2027-01-03' });
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-03-04', asOf: null }),
    ).toEqual({ status: 'held', termEndedOn: '2027-01-03' });
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-03-05', asOf: '2026-09-01' }),
    ).toEqual({ status: 'expired' });
    // An edition dated after term end is immediately current and stays current past day 60.
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-01-06', asOf: '2027-01-05' }),
    ).toEqual({ status: 'current', reason: 'dated_after_term_end' });
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-03-10', asOf: '2027-01-05' }),
    ).toEqual({ status: 'current', reason: 'dated_after_term_end' });
    // A future asOf date cannot bypass the post-term hold.
    expect(
      evaluateRosterTurnover({ termEnd: '2027-01-03', today: '2027-01-04', asOf: '2027-01-05' }),
    ).toEqual({ status: 'held', termEndedOn: '2027-01-03' });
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

  it('computes California statutory Dec 4 special-district and Dec 11 school-board handover dates', () => {
    expect(nthWeekdayOfMonth(2026, 12, 5, 1)).toBe('2026-12-04');
    expect(nthWeekdayOfMonth(2026, 12, 5, 2)).toBe('2026-12-11');
    expect(nthWeekdayOfMonth(2026, 2, 5, 5)).toBeNull();

    // First Friday in December (Cal. Elections Code §§ 10507, 10554)
    expect(californiaSpecialDistrictHandoverDate(2024)).toBe('2024-12-06');
    expect(californiaSpecialDistrictHandoverDate(2026)).toBe('2026-12-04');
    expect(californiaSpecialDistrictHandoverDate(2028)).toBe('2028-12-01');
    expect(californiaHandoverDate(2026, 'special_district')).toBe('2026-12-04');

    // Second Friday in December (Cal. Education Code § 5017)
    expect(californiaSchoolBoardHandoverDate(2024)).toBe('2024-12-13');
    expect(californiaSchoolBoardHandoverDate(2026)).toBe('2026-12-11');
    expect(californiaSchoolBoardHandoverDate(2028)).toBe('2028-12-08');
    expect(californiaHandoverDate(2026, 'school_board')).toBe('2026-12-11');

    // Imprecise year / December term ends map to statutory handover day, never Dec 31.
    expect(californiaTermEndBoundary('2026', 'special_district')).toBe('2026-12-04');
    expect(californiaTermEndBoundary('2026-12', 'special_district')).toBe('2026-12-04');
    expect(californiaTermEndBoundary('2026-12-04', 'special_district')).toBe('2026-12-04');
    expect(californiaTermEndBoundary('2026', 'school_board')).toBe('2026-12-11');
    expect(californiaTermEndBoundary('2026-12', 'school_board')).toBe('2026-12-11');
    expect(californiaTermEndBoundary('2026-12-11', 'school_board')).toBe('2026-12-11');
    expect(californiaTermEndBoundary('2026-06', 'school_board')).toBe('2026-06-30');

    // Most recent even-year handover relative to run day
    expect(mostRecentCaliforniaHandoverOnOrBefore('2026-12-03', 'special_district')).toBe(
      '2024-12-06',
    );
    expect(mostRecentCaliforniaHandoverOnOrBefore('2026-12-04', 'special_district')).toBe(
      '2026-12-04',
    );
    expect(mostRecentCaliforniaHandoverOnOrBefore('2026-12-05', 'school_board')).toBe('2024-12-13');
    expect(mostRecentCaliforniaHandoverOnOrBefore('2026-12-11', 'school_board')).toBe('2026-12-11');
    expect(mostRecentCaliforniaHandoverOnOrBefore('2027-01-09', 'school_board')).toBe('2026-12-11');
  });

  it('guards California Dec 4 special-district and Dec 11 school-board term boundaries strictly', () => {
    // Special district: Dec 4, 2026 boundary
    for (const end of ['2026', '2026-12', '2026-12-04']) {
      expect(
        evaluateCaliforniaTermGuard({
          category: 'special_district',
          today: '2026-12-04',
          termEnd: end,
          readOn: '2026-11-20',
        }),
        `sd on handover ${end}`,
      ).toEqual({ allow: true, effectiveTermEnd: '2026-12-04' });

      expect(
        evaluateCaliforniaTermGuard({
          category: 'special_district',
          today: '2026-12-05',
          termEnd: end,
          readOn: '2026-12-05',
        }),
        `sd after handover ${end}`,
      ).toEqual({
        allow: false,
        reason: 'term_ended',
        effectiveTermEnd: '2026-12-04',
        handoverDate: '2026-12-04',
      });
    }

    // School board: still current on Dec 5 (after Dec 4), current on Dec 11, ended on Dec 12.
    for (const end of ['2026', '2026-12', '2026-12-11']) {
      expect(
        evaluateCaliforniaTermGuard({
          category: 'school_board',
          today: '2026-12-05',
          termEnd: end,
          readOn: '2026-12-05',
        }),
        `school on Dec 5 ${end}`,
      ).toEqual({ allow: true, effectiveTermEnd: '2026-12-11' });

      expect(
        evaluateCaliforniaTermGuard({
          category: 'school_board',
          today: '2026-12-11',
          termEnd: end,
          readOn: '2026-12-11',
        }),
        `school on Dec 11 ${end}`,
      ).toEqual({ allow: true, effectiveTermEnd: '2026-12-11' });

      expect(
        evaluateCaliforniaTermGuard({
          category: 'school_board',
          today: '2026-12-12',
          termEnd: end,
          readOn: '2026-12-12',
        }),
        `school on Dec 12 ${end}`,
      ).toEqual({
        allow: false,
        reason: 'term_ended',
        effectiveTermEnd: '2026-12-11',
        handoverDate: '2026-12-11',
      });
    }

    // Pre-handover undated lists without post-handover proof are blocked after Dec 4 / Dec 11.
    expect(
      evaluateCaliforniaTermGuard({
        category: 'special_district',
        today: '2026-12-05',
        termEnd: null,
        listMadeOn: '2026-11-20',
        readOn: '2026-12-26',
      }),
    ).toEqual({
      allow: false,
      reason: 'pre_handover_without_proof',
      effectiveTermEnd: null,
      handoverDate: '2026-12-04',
    });

    expect(
      evaluateCaliforniaTermGuard({
        category: 'school_board',
        today: '2026-12-12',
        termEnd: null,
        listMadeOn: '2026-07-07',
        readOn: '2026-12-26',
      }),
    ).toEqual({
      allow: false,
      reason: 'pre_handover_without_proof',
      effectiveTermEnd: null,
      handoverDate: '2026-12-11',
    });

    // Post-handover proof allows current undated rosters, and 2028/2030 seats on pre-handover lists survive.
    expect(
      evaluateCaliforniaTermGuard({
        category: 'school_board',
        today: '2026-12-26',
        termEnd: null,
        listMadeOn: '2026-12-15',
        readOn: '2026-12-26',
      }),
    ).toEqual({ allow: true, effectiveTermEnd: null });

    expect(
      evaluateCaliforniaTermGuard({
        category: 'school_board',
        today: '2026-12-26',
        termEnd: '2028-12',
        listMadeOn: '2026-07-07',
        readOn: '2026-12-26',
      }),
    ).toEqual({ allow: true, effectiveTermEnd: '2028-12-08' });
  });

  it('enforces seat-by-seat county list date guards and refuses unchanged post-election editions', () => {
    // An April 2025 list rejects seats voted on in November 2025 while keeping seats running to 2027.
    expect(
      evaluateCountyListSeatGuard({
        today: '2026-01-15',
        listMadeOn: '2025-04-15',
        seatLastElectionDate: '2025-11-04',
        termEnd: null,
      }),
    ).toEqual({ allow: false, reason: 'voted_after_list_made', effectiveTermEnd: null });

    expect(
      evaluateCountyListSeatGuard({
        today: '2026-03-10',
        listMadeOn: '2026-03-01',
        seatLastElectionDate: '2023-11-07',
        termEnd: '2027-12-31',
      }),
    ).toEqual({ allow: true, effectiveTermEnd: '2027-12-31' });

    // No holder with a printed term end before today passes, and notBefore holds early loads.
    expect(
      evaluateCountyListSeatGuard({
        today: '2027-01-09',
        listMadeOn: '2026-06-01',
        termEnd: '2026-12-31',
      }),
    ).toEqual({ allow: false, reason: 'term_ended', effectiveTermEnd: '2026-12-31' });

    expect(
      evaluateCountyListSeatGuard({
        today: '2027-01-08',
        listMadeOn: '2027-01-05',
        notBefore: '2027-01-11',
        termEnd: '2028-12-31',
      }),
    ).toEqual({ allow: false, reason: 'before_not_before', effectiveTermEnd: '2028-12-31' });

    // An unchanged edition after a November vote is refused until names update or re-election is confirmed.
    expect(
      isUnchangedEditionAfterElection({
        bodyVoted: true,
        previousEditionNames: ['Alice One', 'Bob Two', 'Cara Three'],
        currentEditionNames: ['cara three', 'Alice One', 'Bob Two'],
      }),
    ).toBe(true);
    expect(
      isUnchangedEditionAfterElection({
        bodyVoted: true,
        previousEditionNames: ['Alice One', 'Bob Two', 'Cara Three'],
        currentEditionNames: ['Alice One', 'Dana Four', 'Cara Three'],
      }),
    ).toBe(false);
    expect(
      isUnchangedEditionAfterElection({
        bodyVoted: true,
        previousEditionNames: ['Alice One', 'Bob Two'],
        currentEditionNames: ['Alice One', 'Bob Two'],
        allIncumbentsConfirmedReelected: true,
      }),
    ).toBe(false);
  });

  it('drops ended Dec 4 special-district and Dec 11 school-board rows in placeDirectoryRows while keeping 2028 seats', () => {
    const fireUnit = rowJurisdiction('census:143238', {
      state: 'CA',
      kind: 'special_district',
      name: 'Weaverville Fire Protect Dist',
      parent_key: 'state:CA',
      population: null,
      census_active: true,
      website: null,
    });
    const fireOffice = rowOffice('ca-weaverville-fire-protect-dist', {
      jurisdiction_key: fireUnit.source_key,
      district_key: 'county_approx:census:143238',
      office_type_id: 'special-district-other',
      title: 'Weaverville Fire Protect Dist',
      placeholder: false,
      seats: 5,
      body_size: 5,
      term_years: 4,
      partisan: false,
    });
    const schoolUnit = rowJurisdiction('census:178377', {
      state: 'CA',
      kind: 'school_district',
      name: 'Stockton Unified School District',
      parent_key: 'state:CA',
      population: 200000,
      census_active: true,
      website: null,
    });
    const schoolOffice = rowOffice('ca-stockton-unified-school-district-governing-board-member', {
      jurisdiction_key: schoolUnit.source_key,
      district_key: 'tiger:unsd:0638010',
      office_type_id: 'school-board',
      title: 'Stockton Unified School District Governing Board Member',
      placeholder: false,
      seats: 7,
      body_size: 7,
      term_years: 4,
      partisan: false,
    });
    const makeCaRow = (overrides: Partial<DirectoryHolder>): DirectoryHolder => ({
      directory: 'ca-fixture-county-list',
      unit_name: fireUnit.name,
      unit_kind: 'special_district',
      office_title: 'Director',
      body_name: 'Board of Directors',
      role: 'member',
      seat: null,
      name: 'Alex Pine',
      first: 'Alex',
      middle: null,
      last: 'Pine',
      suffix: null,
      term_start: null,
      term_end: '2026',
      body_size: null,
      term_years: 4,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: 'https://elections.fixture.ca.gov/list',
      quote: 'Alex Pine, Director, Term 2022-2026',
      read_on: '2026-12-05',
      ...overrides,
    });

    const rows: DirectoryHolder[] = [
      // Special district ended Dec 4 (printed as year-only 2026)
      makeCaRow({ name: 'Alex Pine', first: 'Alex', last: 'Pine', term_end: '2026' }),
      // Special district ended Dec 4 (printed as 2026-12)
      makeCaRow({ name: 'Blair Oak', first: 'Blair', last: 'Oak', term_end: '2026-12' }),
      // Special district pre-handover undated row
      makeCaRow({
        name: 'Casey Cedar',
        first: 'Casey',
        last: 'Cedar',
        term_end: null,
        as_of: '2026-11-15',
      }),
      // Special district continuing term to 2028 -> kept
      makeCaRow({ name: 'Devon Birch', first: 'Devon', last: 'Birch', term_end: '2028-12-01' }),
      // School board ended Dec 11 (printed as 2026-12) -> kept on Dec 5, dropped on Dec 12
      makeCaRow({
        unit_name: schoolUnit.name,
        unit_kind: 'school_district',
        office_title: 'Trustee',
        body_name: 'Board of Education',
        name: 'Elena Maple',
        first: 'Elena',
        last: 'Maple',
        term_end: '2026-12',
      }),
      // School board pre-handover undated row (Madera July 2026 pattern) -> kept on Dec 5, dropped on Dec 12
      makeCaRow({
        unit_name: schoolUnit.name,
        unit_kind: 'school_district',
        office_title: 'Trustee',
        body_name: 'Board of Education',
        name: 'Frank Willow',
        first: 'Frank',
        last: 'Willow',
        term_end: null,
        as_of: '2026-07-07',
      }),
      // School board continuing term to 2028 -> always kept
      makeCaRow({
        unit_name: schoolUnit.name,
        unit_kind: 'school_district',
        office_title: 'Trustee',
        body_name: 'Board of Education',
        name: 'Grace Aspen',
        first: 'Grace',
        last: 'Aspen',
        term_end: '2028',
      }),
    ];

    const shared = {
      outcomes: { 'ca-fixture-county-list': 'ok' },
      units: [fireUnit, schoolUnit],
      offices: [
        {
          slug: fireOffice.slug,
          jurisdictionKey: fireUnit.source_key,
          officeTypeId: fireOffice.office_type_id,
          seats: 5,
          label: null,
        },
        {
          slug: schoolOffice.slug,
          jurisdictionKey: schoolUnit.source_key,
          officeTypeId: schoolOffice.office_type_id,
          seats: 7,
          label: null,
        },
      ],
      records: new Map([
        [fireOffice.slug, fireOffice],
        [schoolOffice.slug, schoolOffice],
      ]),
    };

    // Dec 5, 2026: special district Dec 4 terms & undated pre-Dec-4 row are dropped, while
    // school board Dec 11 terms remain active until Dec 11.
    const dec5 = placeDirectoryRows({
      ...shared,
      rows,
      checkedAt: '2026-12-05T12:00:00.000Z',
      today: '2026-12-05',
    });
    expect(dec5.holdings.map((h) => h.name).sort()).toEqual([
      'Devon Birch',
      'Elena Maple',
      'Frank Willow',
      'Grace Aspen',
    ]);
    expect(termOver(dec5.listed)).toEqual([
      [fireOffice.slug, 'Alex Pine'],
      [fireOffice.slug, 'Blair Oak'],
      [fireOffice.slug, 'Casey Cedar'],
    ]);

    // Dec 12, 2026: school board Dec 11 term and July 2026 undated row are also dropped;
    // only 2028 seats on both boards remain seated.
    const dec12 = placeDirectoryRows({
      ...shared,
      rows: rows.map((r) => ({ ...r, read_on: '2026-12-12' })),
      checkedAt: '2026-12-12T12:00:00.000Z',
      today: '2026-12-12',
    });
    expect(dec12.holdings.map((h) => h.name).sort()).toEqual(['Devon Birch', 'Grace Aspen']);
    expect(termOver(dec12.listed).map(([slug]) => slug)).toContain(schoolOffice.slug);

    // Special-district links also filter ended Dec 4 terms in districtHoldings.
    const sdLinks = [
      {
        unitKey: fireUnit.source_key,
        officeSlug: fireOffice.slug,
        seatLabel: null,
        holder: {
          source: 'co-dola' as const,
          state: 'CO' as const,
          district_id: '1001',
          district_name: fireUnit.name,
          full_name: 'Alex Pine',
          first_name: 'Alex',
          middle_name: null,
          last_name: 'Pine',
          suffix: null,
          title: 'Director',
          seat: null,
          term_start: '2022-12-02',
          term_end: '2026-12-04',
          selection: 'elected' as const,
          report_year: 2026,
          source_url: 'https://elections.fixture.ca.gov/sd',
          quote: 'Alex Pine, Director, term ends Dec 4, 2026',
          read_on: '2026-12-05',
        },
      },
      {
        unitKey: fireUnit.source_key,
        officeSlug: fireOffice.slug,
        seatLabel: null,
        holder: {
          source: 'co-dola' as const,
          state: 'CO' as const,
          district_id: '1001',
          district_name: fireUnit.name,
          full_name: 'Devon Birch',
          first_name: 'Devon',
          middle_name: null,
          last_name: 'Birch',
          suffix: null,
          title: 'Director',
          seat: null,
          term_start: '2024-12-06',
          term_end: '2028-12-01',
          selection: 'elected' as const,
          report_year: 2026,
          source_url: 'https://elections.fixture.ca.gov/sd',
          quote: 'Devon Birch, Director, term ends Dec 1, 2028',
          read_on: '2026-12-05',
        },
      },
    ];
    expect(
      districtHoldings(sdLinks, '2026-12-05T12:00:00.000Z', '2026-12-05').map((h) => h.name),
    ).toEqual(['Devon Birch']);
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

    // Pre-election edition row filter: holds seats up in the last vote and undated rows,
    // while keeping staggered seats whose term extends beyond the handover window.
    const sampleRows = [
      { id: 'up-dec', termEnd: '2026-12-31' },
      { id: 'up-jan', termEnd: '2027-01-04' },
      { id: 'undated', termEnd: null },
      { id: 'staggered-2028', termEnd: '2028-12-31' },
    ];
    expect(
      filterRowsForStaleDirectoryEdition(sampleRows, '2026-03-30', '2026-11-03').map((r) => r.id),
    ).toEqual(['staggered-2028']);
    expect(
      filterRowsForStaleDirectoryEdition(sampleRows, '2026-12-01', '2026-11-03').map((r) => r.id),
    ).toEqual(['up-dec', 'up-jan', 'undated', 'staggered-2028']);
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

  it('clears term-ended marks for re-elected incumbents via certified results or refreshed lists and expires only stale rows at 60 days', () => {
    // 1. Newly observed undated officer after term end stays current on Jan 5 AND March 5.
    expect(
      evaluateRosterTurnover({
        termEnd: '2026-12-31',
        today: '2027-01-05',
        firstSeenOn: '2027-01-04',
        readOn: '2027-01-05',
      }),
    ).toEqual({ status: 'current', reason: 'observed_after_term_end' });
    expect(
      evaluateRosterTurnover({
        termEnd: '2026-12-31',
        today: '2027-03-05',
        firstSeenOn: '2027-01-04',
        readOn: '2027-03-05',
      }),
    ).toEqual({ status: 'current', reason: 'observed_after_term_end' });

    // 2. Re-elected incumbent first seen before term end, confirmed by certified Nov result:
    // clears "term ended" on Jan 5 and stays active past March 5.
    const winners = indexCertifiedWinnersByOffice([
      {
        office_key: 'ar-arkansas-county-judge',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Eddie Best', party: 'republican', votes: 3200, winner: true },
          { name: 'Dana Challenger', party: 'democratic', votes: 1800, winner: false },
        ],
      },
      // Old 2022 result must NOT confirm a 2026-12-31 term end.
      {
        office_key: 'ar-old-cycle-judge',
        election_date: '2022-11-08',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Old Holder', party: null, votes: 1000, winner: true }],
      },
    ]);
    expect(
      certifiedWinnerMatchesHolder(
        { first: 'Eddie', middle: null, last: 'Best', suffix: null },
        { first: 'Eddie', middle: 'L.', last: 'Best', suffix: null },
      ),
    ).toBe(true);
    expect(
      matchCertifiedWinnerForTermEnd({
        officeKey: 'ar-arkansas-county-judge',
        termEnd: '2026-12-31',
        holder: { first: 'Eddie', middle: null, last: 'Best', suffix: null },
        certifiedWinners: winners,
      }),
    ).toBe('confirmed');
    expect(
      matchCertifiedWinnerForTermEnd({
        officeKey: 'ar-arkansas-county-judge',
        termEnd: '2026-12-31',
        holder: { first: 'Former', middle: null, last: 'Judge', suffix: null },
        certifiedWinners: winners,
      }),
    ).toBe('contradicted');
    expect(
      matchCertifiedWinnerForTermEnd({
        officeKey: 'ar-old-cycle-judge',
        termEnd: '2026-12-31',
        holder: { first: 'Old', middle: null, last: 'Holder', suffix: null },
        certifiedWinners: winners,
      }),
    ).toBe('none');

    for (const day of ['2027-01-05', '2027-03-05']) {
      expect(
        evaluateRosterTurnover({
          termEnd: '2026-12-31',
          today: day,
          firstSeenOn: '2026-12-28',
          readOn: '2026-12-28',
          confirmedByResult: true,
        }),
        day,
      ).toEqual({ status: 'current', reason: 'confirmed_by_result' });
    }

    // 3. Re-elected incumbent on a refreshed post-term state list still printed after term end
    // loses "term ended" on Jan 5 and stays active past March 5.
    expect(
      isDirectoryListRefreshedAfter({
        termEnd: '2026-12-31',
        today: '2027-01-05',
        rows: [
          { first_seen_on: '2026-12-28', read_on: '2027-01-05' },
          { first_seen_on: '2027-01-05', read_on: '2027-01-05' },
        ],
      }),
    ).toBe(true);
    expect(
      isDirectoryListRefreshedAfter({
        termEnd: '2026-12-31',
        today: '2027-01-05',
        rows: [{ first_seen_on: '2026-12-28', read_on: '2027-01-05' }],
        editionChangedOn: '2027-01-04',
      }),
    ).toBe(true);
    expect(
      isDirectoryListRefreshedAfter({
        termEnd: '2026-12-31',
        today: '2027-01-05',
        rows: [{ first_seen_on: '2026-12-28', read_on: '2027-01-05' }],
      }),
    ).toBe(false);

    for (const day of ['2027-01-05', '2027-03-05']) {
      expect(
        evaluateRosterTurnover({
          termEnd: '2026-12-31',
          today: day,
          firstSeenOn: '2026-12-28',
          readOn: '2027-01-05',
          listRefreshedAfterTermEnd: true,
        }),
        day,
      ).toEqual({ status: 'current', reason: 'refreshed_list' });
    }

    // 4. Defeated incumbent contradicted by a certified Nov result cannot clear via refreshed list.
    expect(
      evaluateRosterTurnover({
        termEnd: '2026-12-31',
        today: '2027-01-05',
        firstSeenOn: '2026-12-28',
        readOn: '2027-01-05',
        contradictedByResult: true,
        listRefreshedAfterTermEnd: true,
      }),
    ).toEqual({ status: 'held', termEndedOn: '2026-12-31' });
    expect(
      evaluateRosterTurnover({
        termEnd: '2026-12-31',
        today: '2027-03-05',
        firstSeenOn: '2026-12-28',
        readOn: '2027-01-05',
        contradictedByResult: true,
        listRefreshedAfterTermEnd: true,
      }),
    ).toEqual({ status: 'expired' });

    // 5. Stale unrefreshed incumbent on an unchanged pre-term list is held on Jan 5 and expires on March 5.
    expect(
      evaluateRosterTurnover({
        termEnd: '2026-12-31',
        today: '2027-01-05',
        firstSeenOn: '2026-12-28',
        readOn: '2027-01-05',
        listRefreshedAfterTermEnd: false,
      }),
    ).toEqual({ status: 'held', termEndedOn: '2026-12-31' });
    expect(
      evaluateRosterTurnover({
        termEnd: '2026-12-31',
        today: '2027-03-05',
        firstSeenOn: '2026-12-28',
        readOn: '2027-03-05',
        listRefreshedAfterTermEnd: false,
      }),
    ).toEqual({ status: 'expired' });

    // 6. Per-row AR, TX, and KY hold-period helpers keep new/confirmed/refreshed rows active on
    // 2027-03-05 while expiring stale unrefreshed rows.
    for (const [label, fn] of [
      ['AR', arHoldPeriod],
      ['TX', txCourtHoldPeriod],
      ['KY', kyHoldPeriod],
    ] as const) {
      expect(fn('2027-01-05'), `${label} stale Jan 5`).toBe(true);
      expect(fn('2027-03-05'), `${label} stale Mar 5`).toBe(false);
      expect(
        fn('2027-03-05', 60, { firstSeenOn: '2027-01-05', readOn: '2027-03-05' }),
        `${label} new officer Mar 5`,
      ).toBe(true);
      expect(
        fn('2027-03-05', 60, {
          firstSeenOn: '2026-12-28',
          readOn: '2026-12-28',
          confirmedByResult: true,
        }),
        `${label} confirmed incumbent Mar 5`,
      ).toBe(true);
      expect(
        fn('2027-03-05', 60, {
          firstSeenOn: '2026-12-28',
          readOn: '2027-01-05',
          listRefreshedAfterTermEnd: true,
        }),
        `${label} refreshed list incumbent Mar 5`,
      ).toBe(true);
    }
  });

  it('resolves bare term-end years to full last-day ISO dates per state and body kind', () => {
    expect(resolveBareYearTermEndIso(2026, 'CA', 'school_district')).toBe('2026-12-11');
    expect(resolveBareYearTermEndIso(2026, 'CA', 'special_district')).toBe('2026-12-04');
    expect(resolveBareYearTermEndIso(2028, 'CA', 'school_district')).toBe('2028-12-08');
    expect(resolveBareYearTermEndIso(2028, 'CA', 'special_district')).toBe('2028-12-01');
    expect(resolveBareYearTermEndIso(2027, 'TX', 'city')).toBe('2027-05-31');
    expect(resolveBareYearTermEndIso(2027, 'TX', 'school_district', '11-30')).toBe('2027-11-30');
    expect(resolveBareYearTermEndIso(2027, 'CO', 'special_district')).toBe('2027-05-31');
    expect(resolveBareYearTermEndIso(2027, 'NJ', 'borough')).toBe('2027-01-07');
    expect(resolveBareYearTermEndIso(2027, 'WI', 'town')).toBe('2027-04-20');
    expect(resolveBareYearTermEndIso(2027, 'OR', 'special_district')).toBe('2027-06-30');
    expect(resolveBareYearTermEndIso(2026, 'MA', 'town')).toBe('2026-06-30');
    expect(resolveBareYearTermEndIso(2026, 'MA', 'township')).toBe('2026-06-30');
    expect(resolveBareYearTermEndIso(2026, 'MA', 'city')).toBe('2026-12-31');
    expect(resolveBareYearTermEndIso(2027, 'ZZ', 'city')).toBeNull();

    // Context-aware normalizeTermEndIso and evaluateLocalTermHold avoid premature Dec 31 holds.
    expect(normalizeTermEndIso('2027', { state: 'TX', unitKind: 'city' })).toBe('2027-05-31');
    expect(normalizeTermEndIso('2026', { state: 'MA', unitKind: 'township' })).toBe('2026-06-30');
    expect(
      evaluateLocalTermHold('2026', '2026-07-15', 60, { state: 'MA', unitKind: 'township' }),
    ).toEqual({
      status: 'held',
      termEndedOn: '2026-06-30',
    });
    expect(
      evaluateLocalTermHold('2026', '2026-12-27', 60, { state: 'MA', unitKind: 'township' }),
    ).toEqual({
      status: 'expired',
    });
    expect(
      evaluateLocalTermHold('2026', '2026-12-27', 60, { state: 'MA', unitKind: 'city' }),
    ).toEqual({
      status: 'current',
    });
    expect(
      evaluateLocalTermHold('2027', '2027-06-15', 60, { state: 'TX', unitKind: 'city' }),
    ).toEqual({
      status: 'held',
      termEndedOn: '2027-05-31',
    });
    expect(
      evaluateLocalTermHold('2027', '2027-08-15', 60, { state: 'TX', unitKind: 'city' }),
    ).toEqual({
      status: 'expired',
    });
  });

  it('schedules county directory refreshes weekly in January and December and on change otherwise', () => {
    // Future effectiveFrom (e.g. Warren NY 2027 edition) defers until 2027-01-01.
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2026-12-27',
        lastReadOn: null,
        effectiveFrom: '2027-01-01',
      }),
    ).toEqual({
      shouldRead: false,
      reason: 'deferred_effective_from',
      nextScheduledReadOn: '2027-01-01',
    });

    // January 6-31 2027 turnover round forces a re-read for any list last read before Jan 6.
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-01-06',
        lastReadOn: '2027-01-03',
      }),
    ).toEqual({
      shouldRead: true,
      reason: 'january_turnover_round',
      nextScheduledReadOn: '2027-01-06',
    });

    // Within January, unchanged lists wait 7 days then re-read weekly.
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-01-10',
        lastReadOn: '2027-01-06',
      }),
    ).toEqual({
      shouldRead: false,
      reason: 'unchanged_skip',
      nextScheduledReadOn: '2027-01-13',
    });
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-01-13',
        lastReadOn: '2027-01-06',
      }),
    ).toEqual({
      shouldRead: true,
      reason: 'december_january_weekly',
      nextScheduledReadOn: '2027-01-13',
    });

    // In February through November, unchanged lists skip until December 1, while changes read immediately.
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-03-15',
        lastReadOn: '2027-01-27',
      }),
    ).toEqual({
      shouldRead: false,
      reason: 'unchanged_skip',
      nextScheduledReadOn: '2027-12-01',
    });
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-03-15',
        lastReadOn: '2027-01-27',
        linkChanged: true,
      }),
    ).toEqual({
      shouldRead: true,
      reason: 'content_changed',
      nextScheduledReadOn: '2027-03-15',
    });

    // In December, weekly cadence resumes automatically.
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-12-08',
        lastReadOn: '2027-12-01',
      }),
    ).toEqual({
      shouldRead: true,
      reason: 'december_january_weekly',
      nextScheduledReadOn: '2027-12-08',
    });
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
    expect(termOver(jan3.listed)).toEqual([]);
    expect(termOver(jan4.listed).map(([, name]) => name)).toEqual(['Becki Ceperley']);
  });

  it('keeps marked Wyoming and Oregon soil rows past day 60 while freshly read within 21 days without a certified successor', () => {
    // Pure helper checks: day 61 stays marked when freshly read within 21 days, drops if stale/carried/no-hold.
    expect(
      evaluateDirectoryTermHold({
        termEnd: '2026',
        today: '2027-03-02',
        readOn: '2027-02-20',
        holdDays: 60,
        carried: false,
      }),
    ).toEqual({ status: 'held', termEndedOn: '2026-12-31', extendedByLiveList: true });
    expect(
      evaluateDirectoryTermHold({
        termEnd: '2026',
        today: '2027-03-02',
        readOn: '2027-02-01',
        holdDays: 60,
        carried: false,
      }),
    ).toEqual({ status: 'expired' });
    expect(
      evaluateDirectoryTermHold({
        termEnd: '2026',
        today: '2027-03-02',
        readOn: '2027-02-20',
        holdDays: 60,
        carried: true,
      }),
    ).toEqual({ status: 'expired' });
    expect(
      evaluateDirectoryTermHold({
        termEnd: '2026',
        today: '2027-03-02',
        readOn: '2027-02-20',
        holdDays: 0,
        carried: false,
      }),
    ).toEqual({ status: 'expired' });
    expect(
      hasCertifiedSuccessorForTermEnd([{ electionDate: '2026-11-03' }], '2026-12-31', '2027-03-02'),
    ).toBe(true);
    expect(
      hasCertifiedSuccessorForTermEnd([{ electionDate: '2022-11-08' }], '2026-12-31', '2027-03-02'),
    ).toBe(false);

    // End-to-end placeDirectoryRows: Wyoming council members printed with 2026 stay marked on Mar 2
    // when freshly read within 21 days; one newly printed 2030 member never clears other rows' marks.
    const wyTown = {
      source_key: 'census:560001',
      kind: 'city' as const,
      name: 'Pineville town',
      state: 'WY',
      census_id: null,
      parent_key: null,
      population: 3000,
      website: 'https://pineville.example.invalid/',
      timezone: 'America/Denver',
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const wyCouncil = {
      slug: 'wy-pineville-town-council',
      title: 'Pineville town Town Council',
      placeholder: false,
    };
    const orDistrict = {
      source_key: 'census:410001',
      kind: 'special_district' as const,
      name: 'Cedar Creek Soil and Water Conservation District',
      state: 'OR',
      census_id: null,
      parent_key: null,
      population: null,
      website: 'https://cedarcreekswcd.example.invalid/',
      timezone: 'America/Los_Angeles',
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const orBoard = {
      slug: 'or-cedar-creek-swcd-board',
      title: 'Cedar Creek Soil and Water Conservation District Board of Directors',
      placeholder: false,
    };
    const makeRow = (
      directory: string,
      unitName: string,
      unitKind: 'town' | 'special_district',
      officeTitle: string,
      name: string,
      termEnd: string,
      readOn: string,
      seat: string | null = null,
    ) => {
      const [first = '', last = ''] = name.split(' ');
      return {
        directory,
        unit_name: unitName,
        unit_kind: unitKind,
        office_title: officeTitle,
        body_name: unitKind === 'special_district' ? 'Board of Directors' : 'Town Council',
        seat,
        name,
        first,
        middle: null,
        last,
        suffix: null,
        role: null,
        term_start: null,
        term_end: termEnd,
        term_years: null,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: 'https://example.invalid/roster',
        quote: `${unitName} | ${officeTitle} | ${name} | ${termEnd}`,
        read_on: readOn,
      };
    };

    const wyRowsFresh = [
      makeRow(
        'wy-wam-municipal',
        'Pineville',
        'town',
        'Councilmember',
        'Avery Pine',
        '2026',
        '2027-02-20',
      ),
      makeRow(
        'wy-wam-municipal',
        'Pineville',
        'town',
        'Councilmember',
        'Jordan Spruce',
        '2030',
        '2027-02-20',
      ),
    ];
    const wyCommon = {
      units: [wyTown],
      offices: [
        {
          slug: wyCouncil.slug,
          jurisdictionKey: wyTown.source_key,
          officeTypeId: 'city-council',
          seats: 4,
          label: null,
        },
      ],
      records: new Map([[wyCouncil.slug, wyCouncil]]),
      outcomes: { 'wy-wam-municipal': 'ok' },
      checkedAt: '2027-03-02T06:00:00.000Z',
      today: '2027-03-02',
    };

    const mar2Fresh = placeDirectoryRows({ ...wyCommon, rows: wyRowsFresh });
    expect(mar2Fresh.holdings.map((h) => [h.name, h.termEndedOn ?? null])).toEqual([
      ['Avery Pine', '2026-12-31'],
      ['Jordan Spruce', null],
    ]);

    // When a certified winner took the seat in November 2026, the past-day-60 marked row drops.
    const mar2WithWinner = placeDirectoryRows({
      ...wyCommon,
      rows: wyRowsFresh,
      winnerSeats: new Map([
        [wyCouncil.slug, [{ nameKey: 'morgan cedar', suffix: null, electionDate: '2026-11-03' }]],
      ]),
    });
    expect(mar2WithWinner.holdings.map((h) => h.name)).toEqual(['Jordan Spruce']);

    // When the list was not re-read within 21 days, the past-day-60 row drops on March 2.
    const mar2Stale = placeDirectoryRows({
      ...wyCommon,
      rows: [
        makeRow(
          'wy-wam-municipal',
          'Pineville',
          'town',
          'Councilmember',
          'Avery Pine',
          '2026',
          '2027-02-01',
        ),
        makeRow(
          'wy-wam-municipal',
          'Pineville',
          'town',
          'Councilmember',
          'Jordan Spruce',
          '2030',
          '2027-02-01',
        ),
      ],
    });
    expect(mar2Stale.holdings.map((h) => h.name)).toEqual(['Jordan Spruce']);

    // Oregon soil directors' terms end Jan 1 by law: marked on 2027-01-01 and kept marked on Mar 2.
    const orRow = makeRow(
      'or-oda-swcd-directors',
      'Cedar Creek Soil and Water Conservation District',
      'special_district',
      'Director',
      'Taylor Alder',
      '2026',
      '2027-01-01',
      'Zone 1',
    );
    const orCommon = {
      units: [orDistrict],
      offices: [
        {
          slug: orBoard.slug,
          jurisdictionKey: orDistrict.source_key,
          officeTypeId: 'soil-water-conservation-board',
          seats: 5,
          label: null,
        },
      ],
      records: new Map([[orBoard.slug, orBoard]]),
      outcomes: { 'or-oda-swcd-directors': 'ok' },
    };
    const orJan1 = placeDirectoryRows({
      ...orCommon,
      rows: [orRow],
      checkedAt: '2027-01-01T06:00:00.000Z',
      today: '2027-01-01',
    });
    expect(orJan1.holdings).toHaveLength(1);
    expect(orJan1.holdings[0]?.termEndedOn).toBe('2026-12-31');

    const orMar2 = placeDirectoryRows({
      ...orCommon,
      rows: [{ ...orRow, read_on: '2027-02-25' }],
      checkedAt: '2027-03-02T06:00:00.000Z',
      today: '2027-03-02',
    });
    expect(orMar2.holdings).toHaveLength(1);
    expect(orMar2.holdings[0]?.termEndedOn).toBe('2026-12-31');
  });
});
