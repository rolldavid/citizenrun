import type { Tx } from '@citizenrun/db';
import { EASE_WEIGHTS, scoreOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadScoringBatch, primaryElectsNext } from './offices-inputs.ts';

// D-1016 A3: an office whose next electing contest set holds a primary that elects outright is
// scored on that primary, with no party. The fixture is a California county supervisor seat: its
// June primary elects a candidate with a majority, and the November general is held only when none
// has one. Every row is made up.

const NOW = new Date('2026-02-01T18:00:00.000Z');
const OFFICE_ID = '00000000-0000-7000-8000-000000000001';
const PRIMARY_ID = '00000000-0000-7000-8000-000000000002';
const GENERAL_ID = '00000000-0000-7000-8000-000000000003';

function officeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: OFFICE_ID,
    office_type_id: 'county-commission',
    partisan: false,
    placeholder: false,
    seats: 1,
    has_known_seats: true,
    body_size: 5,
    seats_up_next: 3,
    vacant_seats_up_next: null,
    term_years: 4,
    electorate: null,
    signatures_required: null,
    filing_fee_cents: null,
    next_election_id: null,
    signatures_meta: null,
    fee_meta: null,
    vacancy_meta: null,
    district_population: 400_000,
    population_18: 300_000,
    lean: -3.2,
    lean_basis: 'precinct',
    geometry_quality: 'exact',
    lean_meta: null,
    population18_meta: null,
    jurisdiction_population: 2_000_000,
    timezone: 'America/Los_Angeles',
    jurisdiction_state: 'CA',
    electorate_kind: 'public',
    level: 'local',
    state: 'CA',
    pay_annual_cents: null,
    pay_kind: null,
    pay_max_annual_cents: null,
    hours_per_week: null,
    record_activity: null,
    pay_amount_meta: null,
    pay_annual_meta: null,
    pay_max_meta: null,
    registered_voters: null,
    ...overrides,
  };
}

function electionRow(
  id: string,
  date: string,
  kind: 'primary' | 'general',
  electsOutright: boolean | null,
  filingDeadline: string | null,
): Record<string, unknown> {
  return {
    id,
    office_id: OFFICE_ID,
    election_date: date,
    election_date_meta: null,
    kind,
    party: null,
    filing_opens: null,
    filing_deadline: filingDeadline,
    filing_deadline_time: null,
    deadline_conflict: null,
    window_tracks: null,
    turnout_class: kind === 'primary' ? 'primary' : 'midterm_general',
    elects_outright: electsOutright,
    track_id: null,
    closes_on_meta: null,
    track_source_url: null,
    track_checked_at: null,
  };
}

/** A transaction that answers loadScoringBatch's six reads in their order: offices, elections, results, holders, powers and the money read. */
function fakeTx(office: Record<string, unknown>, elections: Record<string, unknown>[]): Tx {
  const answers: Record<string, unknown>[][] = [[office], elections, [], [], [], []];
  const execute = (): Promise<Record<string, unknown>[]> => Promise.resolve(answers.shift() ?? []);
  return { execute } as unknown as Tx;
}

async function scored(
  office: Record<string, unknown>,
  primaryElects: boolean | null,
): Promise<{
  primaryElects: boolean | undefined;
  decidedIn: string | null;
  scored: string | null;
}> {
  const tx = fakeTx(office, [
    electionRow(PRIMARY_ID, '2026-06-02', 'primary', primaryElects, '2026-03-06'),
    electionRow(GENERAL_ID, '2026-11-03', 'general', false, null),
  ]);
  const batch = await loadScoringBatch(tx, {
    afterId: null,
    limit: 10,
    now: NOW,
    votesModels: null,
  });
  const entry = batch.inputs.get(OFFICE_ID);
  if (entry === undefined) {
    throw new Error('No entry for the office.');
  }
  const scores = scoreOffice(entry.input, EASE_WEIGHTS, NOW);
  return {
    primaryElects: entry.input.primaryElects,
    decidedIn: scores.decidedIn,
    scored: scores.scoredElectionId,
  };
}

describe('the score input of an office whose primary elects outright', () => {
  it('gives a California supervisor seat primary, scored on its June primary', async () => {
    expect(await scored(officeRow(), true)).toEqual({
      primaryElects: true,
      decidedIn: 'primary',
      scored: PRIMARY_ID,
    });
  });

  it('leaves the seat general when its primary does not elect, or the rules gave no value', async () => {
    for (const elects of [false, null]) {
      expect(await scored(officeRow(), elects)).toEqual({
        primaryElects: undefined,
        decidedIn: 'general',
        scored: GENERAL_ID,
      });
    }
  });

  it('scores a partisan office with a strong lean on its party-less electing primary', async () => {
    expect(await scored(officeRow({ partisan: true, lean: 22 }), true)).toEqual({
      primaryElects: true,
      decidedIn: 'primary',
      scored: PRIMARY_ID,
    });
  });
});

describe('primaryElectsNext', () => {
  const row = (
    date: string,
    kind: 'primary' | 'general' | 'special' | 'primary_runoff',
    electsOutright: boolean | null,
  ) => ({ election_date: date, kind, elects_outright: electsOutright });

  it('is true when the first electing contest from today is a primary that elects outright', () => {
    expect(
      primaryElectsNext(
        [row('2026-11-03', 'general', false), row('2026-06-02', 'primary', true)],
        '2026-02-01',
      ),
    ).toBe(true);
    expect(primaryElectsNext([row('2026-06-02', 'primary', true)], '2026-06-02')).toBe(true);
  });

  it('is false once that primary has passed and the general is next', () => {
    expect(
      primaryElectsNext(
        [
          row('2026-06-02', 'primary', true),
          row('2026-11-03', 'general', false),
          row('2030-06-04', 'primary', true),
        ],
        '2026-06-03',
      ),
    ).toBe(false);
  });

  it('is false for a primary that does not elect, an unknown value, and other kinds', () => {
    expect(primaryElectsNext([row('2026-06-02', 'primary', false)], '2026-02-01')).toBe(false);
    expect(primaryElectsNext([row('2026-06-02', 'primary', null)], '2026-02-01')).toBe(false);
    expect(primaryElectsNext([row('2026-06-02', 'special', true)], '2026-02-01')).toBe(false);
    expect(primaryElectsNext([row('2026-06-02', 'primary_runoff', true)], '2026-02-01')).toBe(
      false,
    );
    expect(primaryElectsNext([], '2026-02-01')).toBe(false);
  });
});
