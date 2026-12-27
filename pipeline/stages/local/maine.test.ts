import { describe, expect, it } from 'vitest';
import {
  ME_COUNTY_NEW_TERM_START,
  meCertifiedNov2026WinnersByOffice,
  meCountyDirectoryRowAcceptedAfterTurnover,
  meCountyWinnerAgrees,
} from './maine.ts';

describe('Maine county turnover guard', () => {
  const certifiedWinners = meCertifiedNov2026WinnersByOffice([
    {
      office_key: 'me-hancock-sheriff',
      election_date: '2026-11-03',
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'Bagley, Corey L.', party: 'republican', votes: 16905, winner: true },
        { name: 'Dupuis, Dakota D.', party: 'democratic', votes: 14761, winner: false },
      ],
    },
    {
      office_key: 'me-da-district-5',
      election_date: '2026-11-03',
      kind: 'general',
      certified: true,
      candidates: [{ name: 'Lynds, Chelsea R.', party: 'republican', votes: 55558, winner: true }],
    },
    {
      office_key: 'me-york-da-1',
      election_date: '2026-11-03',
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'Slattery, Kathryn M.', party: 'democratic', votes: 85188, winner: true },
      ],
    },
    {
      office_key: 'me-oxford-da-3',
      election_date: '2026-11-03',
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'McLean, Neil E. Jr.', party: 'republican', votes: 72129, winner: true },
      ],
    },
    {
      // Uncertified or primary results must never trigger post-turnover rejection.
      office_key: 'me-uncertified-office',
      election_date: '2026-11-03',
      kind: 'general',
      certified: false,
      candidates: [{ name: 'New, Person', party: null, votes: 1000, winner: true }],
    },
    {
      office_key: 'me-primary-office',
      election_date: '2026-06-09',
      kind: 'primary',
      certified: true,
      candidates: [{ name: 'Primary, Nominee', party: 'democratic', votes: 500, winner: true }],
    },
  ]);

  it('indexes certified Nov 3, 2026 winners across Last, First and First Last formats', () => {
    expect([...certifiedWinners.keys()].sort()).toEqual([
      'me-da-district-5',
      'me-hancock-sheriff',
      'me-oxford-da-3',
      'me-york-da-1',
    ]);
    expect(certifiedWinners.get('me-oxford-da-3')).toEqual([
      { first: 'Neil', middle: 'E.', last: 'McLean', suffix: 'jr' },
    ]);
  });

  it('requires strict first-and-last name agreement without false relative matches', () => {
    const winner = { first: 'Neil', middle: 'E.', last: 'McLean', suffix: 'jr' };
    expect(
      meCountyWinnerAgrees({ first: 'Neil', middle: null, last: 'McLean', suffix: 'Jr.' }, winner),
    ).toBe(true);
    expect(
      meCountyWinnerAgrees(
        { first: 'Neil', middle: 'Edward', last: 'McLean', suffix: 'Jr' },
        winner,
      ),
    ).toBe(true);
    expect(
      meCountyWinnerAgrees({ first: 'Neil', middle: 'E.', last: 'McLean', suffix: 'Sr.' }, winner),
    ).toBe(false);
    expect(
      meCountyWinnerAgrees({ first: 'David', middle: null, last: 'McLean', suffix: null }, winner),
    ).toBe(false);
  });

  it('accepts March 2026 directory rows before Jan 1, 2027 and drops outgoing officers from Jan 1 until a 2027 directory is published', () => {
    const outgoingSheriff = { first: 'Scott', middle: null, last: 'Kane', suffix: null };
    const outgoingDa5 = { first: 'R.', middle: 'Christopher', last: 'Almy', suffix: null };
    const reelectedDa1 = { first: 'Kathryn', middle: null, last: 'Slattery', suffix: null };
    const offCycleSheriff = { first: 'Shawn', middle: null, last: 'Gillen', suffix: null };

    // Before Jan 1, 2027: outgoing holders are still sitting.
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: '2026-12-31',
        asOf: '2026-03-09',
        officeSlug: 'me-hancock-sheriff',
        holder: outgoingSheriff,
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);

    // On Jan 1, 2027 with March 2026 directory: outgoing Sheriff & DA 5 are dropped.
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: ME_COUNTY_NEW_TERM_START,
        asOf: '2026-03-09',
        officeSlug: 'me-hancock-sheriff',
        holder: outgoingSheriff,
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(false);
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: ME_COUNTY_NEW_TERM_START,
        asOf: '2026-01-30',
        officeSlug: 'me-da-district-5',
        holder: outgoingDa5,
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(false);

    // Undated pre-turnover directory rows also cannot override certified winners.
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: '2027-01-15',
        asOf: null,
        officeSlug: 'me-hancock-sheriff',
        holder: outgoingSheriff,
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(false);

    // Re-elected incumbents are confirmed and kept even from the March 2026 directory.
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: ME_COUNTY_NEW_TERM_START,
        asOf: '2026-03-09',
        officeSlug: 'me-york-da-1',
        holder: reelectedDa1,
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);

    // Off-cycle county officers whose seats were NOT up in 2026 are NEVER falsely dropped.
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: ME_COUNTY_NEW_TERM_START,
        asOf: '2026-03-09',
        officeSlug: 'me-aroostook-sheriff',
        holder: offCycleSheriff,
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);

    // Once a verified 2027 directory edition is published (asOf >= 2027-01-01), it is accepted.
    expect(
      meCountyDirectoryRowAcceptedAfterTurnover({
        today: '2027-03-15',
        asOf: '2027-03-10',
        officeSlug: 'me-hancock-sheriff',
        holder: { first: 'Appointed', middle: null, last: 'Successor', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);
  });
});
