import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  STATUTORY_NOTICE_PORTALS,
  classifyStatutoryNotice,
  extractStatutoryNoticeOfficials,
  findStatutoryNoticePortalByUrl,
} from './statutory-notices.ts';

describe('STATUTORY_NOTICE_PORTALS and notice classifier', () => {
  it('registers all 12 statewide public-notice portals and matches portal URLs', () => {
    expect(STATUTORY_NOTICE_PORTALS).toHaveLength(12);
    expect(STATUTORY_NOTICE_PORTALS.map((p) => p.state)).toEqual([
      'UT',
      'SD',
      'MO',
      'KS',
      'NE',
      'IL',
      'MN',
      'OH',
      'WI',
      'ID',
      'NY',
      'PA',
    ]);
    expect(
      findStatutoryNoticePortalByUrl('https://www.utah.gov/pmn/sitemap/notice/987654.html')?.id,
    ).toBe('utah-pmn');
    expect(findStatutoryNoticePortalByUrl('https://www.utah.gov/other/page.html')).toBeNull();
    expect(findStatutoryNoticePortalByUrl('https://kansaspublicnotices.com/notice/123')?.id).toBe(
      'ks-public-notices',
    );
  });

  it('classifies only the seven high-signal statutory notice types and rejects low-signal notices', () => {
    expect(classifyStatutoryNotice('Notice of Non-Election', 'Candidates deemed elected.')).toBe(
      'non_election',
    );
    expect(
      classifyStatutoryNotice('Official Canvass of Municipal Election', 'Abstract of votes'),
    ).toBe('official_canvass');
    expect(classifyStatutoryNotice('Revenue Neutral Rate Resolution', 'Roll call vote')).toBe(
      'revenue_neutral_rate',
    );
    expect(
      classifyStatutoryNotice('Invitation to Bid - Culvert Repair', 'Sealed bids due Friday.'),
    ).toBeNull();
    expect(
      classifyStatutoryNotice('Notice of Foreclosure Sale', 'Trustee sale on courthouse steps.'),
    ).toBeNull();
  });
});

describe('extractStatutoryNoticeOfficials', () => {
  it('extracts winners from Utah PMN Official Canvass notices and excludes defeated candidates', () => {
    const result = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.utah.gov/pmn/sitemap/notice/901122.html',
        title: 'Official Canvass - Municipal General Election',
        entityName: 'City of Moab',
        state: 'UT',
        county: 'Grand County',
        publishedDate: '2025-11-20',
        body: `
          OFFICIAL CANVASS OF MUNICIPAL GENERAL ELECTION

          Mayor (1 seat)
          Candidate                Votes     Status
          Joette Langianese        1,245     Elected
          Kent Green               892       Not Elected

          City Council At-Large (2 seats)
          Candidate                Votes
          Kaitlin Myers            1,310
          Colin Topper             1,105
          Miles Loftin             740
        `,
      },
      { lastElectionDate: '2025-11-04' },
    );

    expect(result.acceptedNotice).toBe(true);
    expect(result.noticeType).toBe('official_canvass');
    expect(result.countyKey).toBe('UT:grand');
    expect(result.jurisdictionScopeKey).toBe('UT:grand:city-of-moab');
    expect(result.records.map((r) => [r.office, r.name, r.votesReceived])).toEqual([
      ['Mayor', 'Joette Langianese', 1245],
      ['City Council At-Large', 'Kaitlin Myers', 1310],
      ['City Council At-Large', 'Colin Topper', 1105],
    ]);
    expect(result.records.some((r) => r.name === 'Kent Green')).toBe(false);
    expect(result.records.some((r) => r.name === 'Miles Loftin')).toBe(false);
  });

  it('parses Kansas Revenue Neutral Rate roll-call notices: rejects surname-only unless uniquely joined', () => {
    const surnameOnlyNotice = {
      url: 'https://www.kansaspublicnotices.com/notice/rnr-2026-44',
      title: 'Revenue Neutral Rate Resolution No. 2026-14',
      entityName: 'Douglas County',
      state: 'KS',
      county: 'Douglas County',
      publishedDate: '2026-09-12',
      body: `
        RESOLUTION TO EXCEED THE REVENUE NEUTRAL RATE
        Board of County Commissioners roll call vote:
        Voting Aye: Smith, Jones, Brown
        Voting Nay: Miller
      `,
    };

    // Without knownCandidates, every surname-only token MUST be rejected
    const withoutKnown = extractStatutoryNoticeOfficials(surnameOnlyNotice, {
      lastElectionDate: '2024-11-05',
    });
    expect(withoutKnown.acceptedNotice).toBe(true);
    expect(withoutKnown.records).toEqual([]);
    expect(withoutKnown.counts.surnameOnlyRejected).toBe(4);
    expect(withoutKnown.rejectedCandidates.every((r) => r.reason === 'surname_only_rejected')).toBe(
      true,
    );

    // With explicit knownCandidates: unique matches resolve, ambiguous surnames stay rejected!
    const withKnown = extractStatutoryNoticeOfficials(surnameOnlyNotice, {
      lastElectionDate: '2024-11-05',
      knownCandidates: [
        'Alice Smith',
        'David Smith', // ambiguous surname!
        'Robert Jones',
        'Elena Brown',
        'Karen Miller',
      ],
    });
    expect(withKnown.records.map((r) => [r.name, r.votePosition, r.nameResolution])).toEqual([
      ['Robert Jones', 'aye', 'known_candidate_join'],
      ['Elena Brown', 'aye', 'known_candidate_join'],
      ['Karen Miller', 'nay', 'known_candidate_join'],
    ]);
    expect(withKnown.rejectedCandidates).toContainEqual({
      rawText: 'Aye: Smith',
      reason: 'surname_only_ambiguous',
    });

    // Full-name Kansas RNR notice works directly without knownCandidates
    const fullNameRnr = extractStatutoryNoticeOfficials(
      {
        ...surnameOnlyNotice,
        body: `
          Board of County Commissioners roll call vote:
          Voting Aye: Shannon Reid, Patrick Kelly, Karen Willey
          Voting Nay: Gene Dorsey
        `,
      },
      { lastElectionDate: '2024-11-05' },
    );
    expect(fullNameRnr.records).toHaveLength(4);
    expect(fullNameRnr.records.every((r) => r.nameResolution === 'explicit_full_name')).toBe(true);
  });

  it('extracts Missouri and South Dakota Notice of Non-Election officials and strips all residential PII', () => {
    const moNotice = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.mopublicnotices.com/notice/non-election-2026',
        title: 'Notice of Non-Election - Village of Oakview',
        entityName: 'Village of Oakview',
        state: 'MO',
        county: 'Clay County',
        publishedDate: '2026-04-10',
        body: `
          NOTICE OF NON-ELECTION
          Because the number of candidates who filed is equal to the number of positions to be filled,
          no election will be held and the following candidates are declared elected:
          Trustee: Patricia Henderson, residing at 418 Oak Lane, Oakview, MO 64118, (816) 555-0144
          Trustee: Marcus Delgado, PO Box 204, Kansas City, MO 64118, mdelgado@example.net
          Village Clerk-Staff: Susan Harper (District Clerk)
        `,
      },
      { lastElectionDate: '2026-04-07' },
    );

    expect(moNotice.acceptedNotice).toBe(true);
    expect(moNotice.noticeType).toBe('non_election');
    expect(moNotice.records.map((r) => [r.office, r.name])).toEqual([
      ['Trustee', 'Patricia Henderson'],
      ['Trustee', 'Marcus Delgado'],
    ]);
    expect(moNotice.counts.piiTokensStripped).toBeGreaterThanOrEqual(4);
    for (const row of moNotice.records) {
      expect(looksPersonal(row.name)).toBe(false);
      expect(looksPersonal(row.office ?? '')).toBe(false);
      expect(looksPersonal(row.entityName)).toBe(false);
    }

    const sdNotice = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.sdpublicnotices.com/notice/no-election-2026',
        title: 'Notice of No Election - Brookings School District',
        entityName: 'Brookings School District',
        state: 'SD',
        county: 'Brookings',
        publishedDate: '2026-04-20',
        body: `
          NOTICE OF NO ELECTION
          School Board Member - Teresa Binkley
          School Board Member - Wesley Tschetter
        `,
      },
      { lastElectionDate: '2026-04-14' },
    );
    expect(sdNotice.records.map((r) => r.name)).toEqual(['Teresa Binkley', 'Wesley Tschetter']);
  });

  it('requires county + state disambiguation and enforces publishedDate >= lastElectionDate', () => {
    // Missing county must be rejected to prevent namesake township collisions across counties
    const missingCounty = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.publicnoticeillinois.com/notice/100',
        title: 'Oath of Office - Lincoln Township',
        entityName: 'Lincoln Township',
        state: 'IL',
        county: '',
        publishedDate: '2025-05-20',
        body: 'The oath of office was administered to Arthur Bennett as Supervisor.',
      },
      { lastElectionDate: '2025-04-01' },
    );
    expect(missingCounty.acceptedNotice).toBe(false);
    expect(missingCounty.noticeRejectionReason).toBe('missing_county_state_disambiguation');
    expect(missingCounty.records).toEqual([]);

    // Two namesake Lincoln Townships in different counties get distinct jurisdictionScopeKeys
    const loganLincoln = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.publicnoticeillinois.com/notice/101',
        title: 'Oath of Office - Lincoln Township',
        entityName: 'Lincoln Township',
        state: 'IL',
        county: 'Logan County',
        publishedDate: '2025-05-20',
        body: 'The oath of office was administered to Arthur Bennett as Supervisor.',
      },
      { lastElectionDate: '2025-04-01' },
    );
    const ogleLincoln = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.publicnoticeillinois.com/notice/102',
        title: 'Oath of Office - Lincoln Township',
        entityName: 'Lincoln Township',
        state: 'IL',
        county: 'Ogle County',
        publishedDate: '2025-05-20',
        body: 'The oath of office was administered to Rachel Meyer as Supervisor.',
      },
      { lastElectionDate: '2025-04-01' },
    );
    expect(loganLincoln.jurisdictionScopeKey).toBe('IL:logan:lincoln-township');
    expect(ogleLincoln.jurisdictionScopeKey).toBe('IL:ogle:lincoln-township');
    expect(loganLincoln.jurisdictionScopeKey).not.toBe(ogleLincoln.jurisdictionScopeKey);

    // Stale notice published BEFORE lastElectionDate must be rejected
    const staleNotice = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.nepublicnotices.com/notice/old-2024',
        title: 'Incumbent Directors - Platte Valley Irrigation District',
        entityName: 'Platte Valley Irrigation District',
        state: 'NE',
        county: 'Lincoln County',
        publishedDate: '2024-10-15',
        body: 'Incumbent Directors: James Patel, Linda Morales',
      },
      { lastElectionDate: '2024-11-05' },
    );
    expect(staleNotice.acceptedNotice).toBe(false);
    expect(staleNotice.noticeRejectionReason).toBe('stale_before_last_election');
    expect(staleNotice.records).toEqual([]);
  });
});
