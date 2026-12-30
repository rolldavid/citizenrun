import { describe, expect, it } from 'vitest';
import { BResultSchema, NO_WINNER_SEAT_TEXT } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BResult } from '@citizenrun/shared';
import {
  classifyPrecinctCommitteeContest,
  derivePrecinctCommitteeNoWinnerSeats,
  evaluatePrecinctCommitteeElectionSummary,
} from './precinct-no-winner.ts';
import type { PrecinctContestInput } from './precinct-no-winner.ts';
import { evaluateSeatStates } from './vacancies.ts';

const CHECKED = '2026-05-27T12:00:00.000Z';
const JEFFERSON_URL = 'https://example.test/pa-jefferson-2026-05-19-summary.pdf';

function makePrecinctOffice(slug: string, seats = 1): BOffice {
  return {
    source_key: slug,
    slug,
    jurisdiction_key: 'party:PA:42065:democratic',
    district_key: `tiger:vtd:${slug}`,
    office_type_id: 'party-precinct-committee',
    title: slug,
    placeholder: false,
    seats,
    body_size: seats,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 2,
    term_limit_terms: null,
    partisan: true,
    party_selection: 'primary_ballot',
    electorate: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_annual_cents: null,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  };
}

describe('precinct-committee no-winner classification (PA, WA, OR)', () => {
  it('synthetic Jefferson County PA 76-seat scenario: 1 write-in winner >= 10 votes and 75 "No one won this seat" rows (never vacant)', () => {
    const contests: PrecinctContestInput[] = [];

    // Seat 1: named write-in crosses PA 10-vote statutory threshold -> winner!
    contests.push({
      state: 'PA',
      officeKey: 'pa-jefferson-dem-committee-precinct-01',
      seats: 1,
      voteDate: '2026-05-19',
      sourceUrl: JEFFERSON_URL,
      checkedAt: CHECKED,
      entries: [
        { name: 'Taylor Brooks', votes: 14, writeIn: true },
        { name: 'Casey Jordan', votes: 3, writeIn: true },
      ],
    });

    // Seats 2..51 (50 seats): write-in names received 1..9 votes (< 10 threshold) -> No one won this seat!
    for (let i = 2; i <= 51; i += 1) {
      const votes = ((i - 2) % 9) + 1;
      contests.push({
        state: 'PA',
        officeKey: `pa-jefferson-dem-committee-precinct-${String(i).padStart(2, '0')}`,
        seats: 1,
        voteDate: '2026-05-19',
        sourceUrl: JEFFERSON_URL,
        checkedAt: CHECKED,
        entries: [{ name: `Sample Writein ${String(i)}`, votes, writeIn: true }],
      });
    }

    // Seats 52..76 (25 seats): zero candidates ran and zero write-ins -> No one won this seat!
    for (let i = 52; i <= 76; i += 1) {
      contests.push({
        state: 'PA',
        officeKey: `pa-jefferson-dem-committee-precinct-${String(i).padStart(2, '0')}`,
        seats: 1,
        voteDate: '2026-05-19',
        sourceUrl: JEFFERSON_URL,
        checkedAt: CHECKED,
        entries: [],
      });
    }

    const res = evaluatePrecinctCommitteeElectionSummary(contests);
    expect(res.summary).toEqual({
      totalContests: 76,
      totalSeats: 76,
      seatsWon: 1,
      writeInWinners: 1,
      seatsNoWinner: 75,
      noCandidatesRan: 25,
      writeInBelowThreshold: 50,
    });
    expect(res.winners).toEqual([
      {
        officeKey: 'pa-jefferson-dem-committee-precinct-01',
        seatLabel: null,
        name: 'Taylor Brooks',
        votes: 14,
        writeIn: true,
        voteDate: '2026-05-19',
      },
    ]);
    expect(res.noWinnerOutcomes).toHaveLength(75);
    expect(res.seatStates).toHaveLength(75);
    for (const row of res.seatStates) {
      expect(row.state).toBe('no_winner');
      expect(row.effective_on).toBe('2026-05-19');
      expect(row.vacant_as_of).toBeNull();
      expect(row.quote).toBe(`${NO_WINNER_SEAT_TEXT} (2026-05-19)`);
      expect(row.quote?.toLowerCase()).not.toContain('vacant');
    }
  });

  it('applies Oregon 3-vote write-in threshold and Washington zero-filer no-winner rule cleanly', () => {
    const orWon = classifyPrecinctCommitteeContest({
      state: 'OR',
      officeKey: 'or-columbia-dem-pcp-01',
      seats: 1,
      voteDate: '2026-05-19',
      sourceUrl: 'https://example.test/or-columbia-pcp.pdf',
      checkedAt: CHECKED,
      entries: [{ name: 'Morgan Ellis', votes: 3, writeIn: true }],
    });
    expect(orWon.winners).toHaveLength(1);
    expect(orWon.noWinner).toBeNull();

    const orBelow = classifyPrecinctCommitteeContest({
      state: 'OR',
      officeKey: 'or-columbia-dem-pcp-02',
      seats: 1,
      voteDate: '2026-05-19',
      sourceUrl: 'https://example.test/or-columbia-pcp.pdf',
      checkedAt: CHECKED,
      entries: [{ name: 'Morgan Ellis', votes: 2, writeIn: true }],
    });
    expect(orBelow.winners).toEqual([]);
    expect(orBelow.noWinner).toMatchObject({
      text: 'No one won this seat',
      voteDate: '2026-05-19',
      reason: 'write_in_below_threshold',
    });
    expect(orBelow.noWinner?.seatState.state).toBe('no_winner');
    expect(orBelow.noWinner?.seatState.vacant_as_of).toBeNull();

    const waEmpty = classifyPrecinctCommitteeContest({
      state: 'WA',
      officeKey: 'wa-clallam-dem-pco-101',
      seats: 1,
      voteDate: '2026-08-04',
      sourceUrl: 'https://example.test/wa-pco-2026.csv',
      checkedAt: '2026-08-20T12:00:00.000Z',
      entries: [],
    });
    expect(waEmpty.winners).toEqual([]);
    expect(waEmpty.noWinner).toMatchObject({
      text: 'No one won this seat',
      quote: 'No one won this seat (2026-08-04)',
      reason: 'no_candidates_ran',
    });
    expect(waEmpty.noWinner?.seatState.state).toBe('no_winner');
    expect(waEmpty.noWinner?.seatState.vacant_as_of).toBeNull();
  });

  it('Stage 10 derivation records no_winner for unheld PA/WA/OR precinct seats and skips seats filled by post-vote appointments', () => {
    const offices = [
      makePrecinctOffice('pa-jefferson-dem-committee-precinct-02'),
      makePrecinctOffice('pa-jefferson-dem-committee-precinct-03'),
    ];
    const results: BResult[] = [
      BResultSchema.parse({
        source_key: 'res:pa-02:2026-05-19',
        office_key: 'pa-jefferson-dem-committee-precinct-02',
        election_key: null,
        election_date: '2026-05-19',
        kind: 'primary',
        party: 'democratic',
        turnout_class: 'primary',
        total_votes: 4,
        winner_votes: null,
        margin_votes: null,
        contested: false,
        certified: true,
        source_url: JEFFERSON_URL,
        checked_at: CHECKED,
        candidates: [{ name: 'Write-In', votes: 4, winner: false, party: 'democratic' }],
      }),
      BResultSchema.parse({
        source_key: 'res:pa-03:2026-05-19',
        office_key: 'pa-jefferson-dem-committee-precinct-03',
        election_key: null,
        election_date: '2026-05-19',
        kind: 'primary',
        party: 'democratic',
        turnout_class: 'primary',
        total_votes: 0,
        winner_votes: null,
        margin_votes: null,
        contested: false,
        certified: true,
        source_url: JEFFERSON_URL,
        checked_at: CHECKED,
        candidates: [],
      }),
    ];
    // Precinct 03 has a current sitting holder (appointed by county chair after the primary).
    const appointedHolder: BOfficeholder = {
      source_key: 'pa-jefferson-dem-committee-precinct-03|p:chair-appointee|',
      office_key: 'pa-jefferson-dem-committee-precinct-03',
      person_key: 'p:chair-appointee',
      seat_label: null,
      since: '2026-07-01',
      until: null,
      term_end: '2028-05-15',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    };

    const derived = derivePrecinctCommitteeNoWinnerSeats({
      state: 'PA',
      today: '2026-12-30',
      offices,
      results,
      currentHolders: [appointedHolder],
      resultsCheckedAt: CHECKED,
    });

    expect(derived.count).toBe(1);
    expect(derived.seatStates).toHaveLength(1);
    expect(derived.seatStates[0]).toMatchObject({
      office_key: 'pa-jefferson-dem-committee-precinct-02',
      state: 'no_winner',
      effective_on: '2026-05-19',
      vacant_as_of: null,
      quote: 'No one won this seat (2026-05-19)',
    });

    // Verify evaluateSeatStates keeps `no_winner` strictly out of vacantOfficeSlugs/emptySeatByOffice.
    const evaluated = evaluateSeatStates({
      today: '2026-12-30',
      offices,
      knownVacancies: [],
      legistarVacancies: [],
      stage6Vacancies: [],
      seatEvents: [
        {
          office_key: 'pa-jefferson-dem-committee-precinct-02',
          seat_label: null,
          state: 'no_winner',
          effective_on: '2026-05-19',
          vacant_until: null,
          vacant_seats_count: null,
          person_key: null,
          person_name: null,
          source: 'precinct-election-summary',
          basis: 'precinct_committee_write_in_below_threshold',
          source_url: JEFFERSON_URL,
          quote: 'No one won this seat (2026-05-19)',
          checked_at: CHECKED,
        },
      ],
      currentHolders: [appointedHolder],
      people: new Map(),
    });
    expect(evaluated.vacantOfficeSlugs.size).toBe(0);
    expect(evaluated.emptySeatByOffice.size).toBe(0);
    expect(evaluated.seatStates).toHaveLength(1);
    expect(evaluated.seatStates[0]?.state).toBe('no_winner');
    expect(evaluated.seatStates[0]?.vacant_as_of).toBeNull();
  });
});
