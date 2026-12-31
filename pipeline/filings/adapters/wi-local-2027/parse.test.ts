import { BOfficeholderSchema } from '@citizenrun/shared';
import type { BOfficeholder } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  EAU_CLAIRE_OFFICE_SLUG,
  NEENAH_EXPECTED_DISTRICTS,
  NEENAH_EXPECTED_SEATS,
  NEENAH_OFFICE_SLUG,
  applyNoncandidacyGuard,
  parseEauClaireCandidateTracker,
  parseNeenahCandidateFilings,
  parseNeenahCouncilRoster,
} from './parse.ts';

function sampleHolder(overrides: Partial<BOfficeholder> = {}): BOfficeholder {
  return BOfficeholderSchema.parse({
    source_key: 'wi-eau-claire-city-common-council|person:d4-incumbent',
    office_key: EAU_CLAIRE_OFFICE_SLUG,
    person_key: 'person:d4-incumbent',
    seat_label: 'District 4',
    since: '2025-04-15',
    until: '2027-04-20',
    seat_up_next: true,
    not_running: null,
    term_limited: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: {},
    ...overrides,
  });
}

describe('Wisconsin 2027 municipal filing parsers and noncandidacy term guard', () => {
  it('Neenah: parses all 9 seats across 3 districts with staggered April 2027–2029 expirations and flags ambiguous districtless noncandidacy', () => {
    const rosterHtml = `
      <table>
        <tr><td><strong>Alice Bennett</strong><br/>1st Aldermanic District – Term Expiration: April 2027</td></tr>
        <tr><td><strong>Brian Carter</strong><br/>1st Aldermanic District – Term Expiration: April 2028</td></tr>
        <tr><td><strong>Clara Diaz</strong><br/>1st Aldermanic District – Term Expiration: April 2029</td></tr>
        <tr><td><strong>Daniel Evans</strong><br/>2nd Aldermanic District – Term Expiration: April 2027</td></tr>
        <tr><td><strong>Evelyn Foster</strong><br/>2nd Aldermanic District – Term Expiration: April 2028</td></tr>
        <tr><td><strong>Frank Grant</strong><br/>2nd Aldermanic District – Term Expiration: April 2029</td></tr>
        <tr><td><strong>Grace Hayes</strong><br/>3rd Aldermanic District – Term Expiration: April 2027</td></tr>
        <tr><td><strong>Henry Ingram</strong><br/>3rd Aldermanic District – Term Expiration: April 2028</td></tr>
        <tr><td><strong>Irene Jensen</strong><br/>3rd Aldermanic District – Term Expiration: April 2029</td></tr>
      </table>
    `;

    const roster = parseNeenahCouncilRoster(rosterHtml);
    expect(roster.seatCount).toBe(NEENAH_EXPECTED_SEATS);
    expect(roster.districtCount).toBe(NEENAH_EXPECTED_DISTRICTS);
    expect(roster.cohortsByDistrict.get(1)).toEqual(['2027-04', '2028-04', '2029-04']);
    expect(roster.cohortsByDistrict.get(2)).toEqual(['2027-04', '2028-04', '2029-04']);
    expect(roster.cohortsByDistrict.get(3)).toEqual(['2027-04', '2028-04', '2029-04']);

    const filings = parseNeenahCandidateFilings(
      [
        {
          district: '2',
          candidateName: 'Daniel Evans',
          kind: 'declared',
          filedOn: '12/10/2026',
          papersSubmittedOn: '12/22/2026',
        },
        {
          district: '3',
          candidateName: 'Grace Hayes',
          kind: 'declared',
          filedOn: '12/11/2026',
        },
        // Noncandidacy notice omits district and includes an extra middle initial: held for review!
        {
          district: null,
          candidateName: 'Alice M. Bennett (I)',
          kind: 'noncandidacy',
          filedOn: '12/18/2026',
        },
      ],
      { rosterSeats: roster.seats },
    );

    expect(filings.errors).toBe(0);
    expect(filings.rows).toHaveLength(2);
    expect(filings.rows.map((r) => [r.row.name, r.row.district_text, r.officeHint])).toEqual([
      ['Daniel Evans', 'District 2', NEENAH_OFFICE_SLUG],
      ['Grace Hayes', 'District 3', NEENAH_OFFICE_SLUG],
    ]);
    expect(filings.noncandidacyNotices).toHaveLength(1);
    expect(filings.noncandidacyNotices[0]).toMatchObject({
      district: null,
      incumbentName: 'Alice M. Bennett',
      noticeDate: '2026-12-18',
      requiresIdentityReview: true,
    });
  });

  it('Eau Claire: separates incumbents, approved/pending filings, and ensures Notification of Noncandidacy NEVER ends a sitting term early', () => {
    const tracker = parseEauClaireCandidateTracker([
      {
        kind: 'incumbent',
        district: '4',
        incumbentName: 'Incumbent: Morgan Kellerman',
        noncandidacyDate: '12/12/2026',
      },
      {
        kind: 'incumbent',
        district: '1',
        incumbentName: 'Incumbent: Nadia Lindholm',
        noncandidacyDate: null,
      },
      {
        kind: 'candidate',
        district: '1',
        candidateName: 'Nadia Lindholm',
        status: 'Approved',
        filedOn: '12/08/2026',
        papersSubmittedOn: '12/19/2026',
      },
      {
        kind: 'candidate',
        district: '4',
        candidateName: 'Oscar Delgado',
        status: 'Pending',
        filedOn: '12/16/2026',
      },
    ]);

    expect(tracker.errors).toBe(0);
    expect(tracker.incumbents).toHaveLength(2);
    expect(tracker.rows).toHaveLength(2);
    expect(tracker.rows.map((r) => [r.row.name, r.row.status, r.row.district_text])).toEqual([
      ['Nadia Lindholm', 'qualified', 'District 1'],
      ['Oscar Delgado', 'filed', 'District 4'],
    ]);
    expect(tracker.noncandidacyNotices).toHaveLength(1);
    expect(tracker.noncandidacyNotices[0]).toMatchObject({
      district: '4',
      incumbentName: 'Morgan Kellerman',
      noticeDate: '2026-12-12',
      requiresIdentityReview: false,
    });

    // CRITICAL GUARD: On December 29, 2026 (after the December 12 noncandidacy notice, before
    // April 2027 term end), Morgan Kellerman MUST remain seated until 2027-04-20 with not_running: true.
    const d4Holder = sampleHolder({
      source_key: `${EAU_CLAIRE_OFFICE_SLUG}|person:d4`,
      person_key: 'person:d4',
      seat_label: 'District 4',
      until: '2027-04-20',
    });
    const d1Holder = sampleHolder({
      source_key: `${EAU_CLAIRE_OFFICE_SLUG}|person:d1`,
      person_key: 'person:d1',
      seat_label: 'District 1',
      until: '2027-04-20',
    });

    const outcomes = applyNoncandidacyGuard({
      today: '2026-12-29',
      holders: [d4Holder, d1Holder],
      personNamesByKey: new Map([
        ['person:d4', 'Morgan Kellerman'],
        ['person:d1', 'Nadia Lindholm'],
      ]),
      notices: tracker.noncandidacyNotices,
    });

    expect(outcomes[0]).toMatchObject({
      termPreserved: true,
      markedNotRunning: true,
    });
    expect(outcomes[0]?.holder.not_running).toBe(true);
    // Sitting term end date MUST NOT be truncated to the notice date (2026-12-12) or today (2026-12-29)!
    expect(outcomes[0]?.holder.until).toBe('2027-04-20');

    expect(outcomes[1]).toMatchObject({
      termPreserved: true,
      markedNotRunning: false,
    });
    expect(outcomes[1]?.holder.not_running).toBeNull();
    expect(outcomes[1]?.holder.until).toBe('2027-04-20');
  });
});
