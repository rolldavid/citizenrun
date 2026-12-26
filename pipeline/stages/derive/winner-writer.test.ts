import { describe, expect, it } from 'vitest';
import { office } from '../../bundle/testing/rows.ts';
import { parseNyUncontestedList } from '../../sources/state-local-rosters/ny-uncontested.ts';
import type { UnopposedWinnerRecord } from '../../sources/state-local-rosters/unopposed-winners.ts';
import { BResultSchema } from '@citizenrun/shared';
import { mergeUnifiedWinnersIntoResults } from './winner-writer.ts';

const CHECKED_AT = '2026-12-25T12:00:00.000Z';
const SOURCE_URL = 'https://www.monroecounty.gov/files/elections/2026-primary-designations.csv';

function makeWinner(overrides: Partial<UnopposedWinnerRecord> = {}): UnopposedWinnerRecord {
  return {
    path: 'set_subtraction',
    state: 'NY',
    jurisdiction: 'Monroe County',
    officeTitle: 'County Committee Member',
    seat: 'AD 137 ED 012',
    electionDate: '2026-06-23',
    candidateName: 'Jordan Rivera',
    holder: {
      full: 'Jordan Rivera',
      first: 'Jordan',
      middle: null,
      last: 'Rivera',
      suffix: null,
      nickname: null,
    },
    party: 'democratic',
    magnitude: 2,
    statusFlag: 'DEEMED_ELECTED_NY_6_160',
    sourceFormat: 'set-subtraction',
    statutoryBasis: 'N.Y. Election Law § 6-160(2)',
    sourceUrl: SOURCE_URL,
    quote:
      'Monroe County democratic primary 2026-06-23 uncontested under N.Y. Election Law § 6-160(2).',
    ...overrides,
  };
}

describe('unified winner writer for Stage 10a', () => {
  it('converts verified NY 6-160 uncontested party winners into certified null-vote BResult rows', () => {
    const csv = [
      'County,Party,Office,AD,ED,Seats,Candidate,Status',
      'Monroe County,Democratic,County Committee Member,137,012,2,Jordan Rivera,Certified',
      'Monroe County,Democratic,County Committee Member,137,012,2,Casey Patel,Certified',
    ].join('\n');
    const parsed = parseNyUncontestedList(csv, {
      county: 'Monroe County',
      electionDate: '2026-06-23',
      certificationDate: '2026-05-05',
      snapshotDate: '2026-05-10',
      sourceUrl: SOURCE_URL,
    });
    const committeeOffice = office('ny-monroe-dem-cc-ad137-ed012', {
      title: 'Monroe County Democratic County Committee Member, AD 137 ED 012',
      jurisdiction_key: 'county:36055',
      office_type_id: 'party-committee',
      seats: 2,
    });

    const merged = mergeUnifiedWinnersIntoResults({
      state: 'NY',
      offices: [committeeOffice],
      results: [],
      winners: parsed.partyWinners.map((winner) => ({ winner })),
      checkedAt: CHECKED_AT,
      jurisdictionNames: new Map([['county:36055', 'Monroe County']]),
    });

    expect(merged.skipped).toEqual([]);
    expect(merged.added).toHaveLength(1);
    expect(merged.added[0]).toMatchObject({
      source_key: 'ny-monroe-dem-cc-ad137-ed012|2026-06-23|primary|democratic',
      office_key: 'ny-monroe-dem-cc-ad137-ed012',
      election_date: '2026-06-23',
      kind: 'primary',
      party: 'democratic',
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      certified: true,
      candidates: [
        { name: 'Casey Patel', party: 'democratic', votes: 0, winner: true },
        { name: 'Jordan Rivera', party: 'democratic', votes: 0, winner: true },
      ],
    });
  });

  it('enforces ballot precedence, placeholder refusal, winner-guard, seat caps, and PII blocks', () => {
    const ballotOffice = office('ny-monroe-cc-1', {
      title: 'County Committee Member, AD 137 ED 001',
      jurisdiction_key: 'county:36055',
      seats: 1,
    });
    const placeholderOffice = office('ny-monroe-cc-placeholder', {
      title: 'County Committee Member, AD 137 ED 002',
      jurisdiction_key: 'county:36055',
      placeholder: true,
      seats: 1,
    });
    const singleSeatOffice = office('ny-monroe-cc-3', {
      title: 'County Committee Member, AD 137 ED 003',
      jurisdiction_key: 'county:36055',
      seats: 1,
    });
    const existingBallot = BResultSchema.parse({
      source_key: 'ny-monroe-cc-1|2026-06-23|primary|democratic',
      office_key: 'ny-monroe-cc-1',
      election_key: null,
      election_date: '2026-06-23',
      kind: 'primary',
      party: 'democratic',
      turnout_class: 'primary',
      total_votes: 120,
      winner_votes: 75,
      margin_votes: 30,
      contested: true,
      candidates: [
        { name: 'Ballot Winner', party: 'democratic', votes: 75, winner: true },
        { name: 'Runner Up', party: 'democratic', votes: 45, winner: false },
      ],
      certified: true,
      source_url: SOURCE_URL,
      checked_at: CHECKED_AT,
    });

    const merged = mergeUnifiedWinnersIntoResults({
      state: 'NY',
      offices: [ballotOffice, placeholderOffice, singleSeatOffice],
      results: [existingBallot],
      winners: [
        // Shadowed by existing certified ballot result
        { officeSlug: ballotOffice.slug, winner: makeWinner({ candidateName: 'Jordan Rivera' }) },
        // Refused placeholder office
        {
          officeSlug: placeholderOffice.slug,
          winner: makeWinner({ candidateName: 'Casey Patel' }),
        },
        // Refused suspicious winner name (precinct / digit)
        {
          officeSlug: singleSeatOffice.slug,
          winner: makeWinner({ candidateName: 'Precinct 12 Total' }),
        },
        // Refused PII in winner name
        {
          officeSlug: singleSeatOffice.slug,
          winner: makeWinner({ candidateName: 'alice@example.com' }),
        },
        // Two winners for a 1-seat office -> exceeds_office_seats
        {
          officeSlug: singleSeatOffice.slug,
          winner: makeWinner({ candidateName: 'Morgan Lee', seat: 'AD 137 ED 003' }),
        },
        {
          officeSlug: singleSeatOffice.slug,
          winner: makeWinner({ candidateName: 'Taylor Brooks', seat: 'AD 137 ED 003' }),
        },
      ],
      checkedAt: CHECKED_AT,
    });

    expect(merged.added).toEqual([]);
    expect(merged.results).toEqual([existingBallot]);
    expect(merged.skipped.map((s) => s.reason)).toEqual([
      'ballot_result_precedence',
      'placeholder_office',
      'suspicious_winner_name',
      'pii_in_winner_name',
      'exceeds_office_seats',
      'exceeds_office_seats',
    ]);
  });

  it('refuses a name winning three distinct offices in the same county scope via winner-guard', () => {
    const o1 = office('ny-cc-1', { title: 'Committee 1', jurisdiction_key: 'county:36055' });
    const o2 = office('ny-cc-2', { title: 'Committee 2', jurisdiction_key: 'county:36055' });
    const o3 = office('ny-cc-3', { title: 'Committee 3', jurisdiction_key: 'county:36055' });

    const merged = mergeUnifiedWinnersIntoResults({
      state: 'NY',
      offices: [o1, o2, o3],
      results: [],
      winners: [
        {
          officeSlug: o1.slug,
          winner: makeWinner({ candidateName: 'Ballots Cast', seat: '1' }),
        },
        {
          officeSlug: o1.slug,
          winner: makeWinner({ candidateName: 'Repeated Header', seat: '1' }),
        },
        {
          officeSlug: o2.slug,
          winner: makeWinner({ candidateName: 'Repeated Header', seat: '2' }),
        },
        {
          officeSlug: o3.slug,
          winner: makeWinner({ candidateName: 'Repeated Header', seat: '3' }),
        },
      ],
      checkedAt: CHECKED_AT,
    });

    expect(merged.added).toEqual([]);
    expect(merged.skipped.filter((s) => s.reason === 'suspicious_winner_name')).toHaveLength(1);
    expect(merged.skipped.filter((s) => s.reason === 'repeated_scoped_winner')).toHaveLength(3);
  });
});
