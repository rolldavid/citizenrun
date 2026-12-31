import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { parseWiCountyCombinedCandidateList } from './parse.ts';

describe('Wisconsin county combined April candidate list parser', () => {
  it('parses towns, villages, cities, and school districts from one county candidate listing', () => {
    const syntheticCountyList = `
      PINECREST COUNTY CLERK
      April 6, 2027 Spring Election - Candidate Listing

      Town of Freedom
      Town Board Chairperson (Vote for 1)
      Alex Fixture | 100 Birch Road, Freedom, WI 53951
      Town Supervisor 1
      Vote for not more than 2
      Jordan Example | example@example.test
      Taylor Sample | (608) 555-0114

      Village of Prairiebrook
      Village President
      Vote for 1
      Morgan Placeholder

      City of Baraboo
      Mayor
      Vote for 1
      Casey Fixture

      Pinecrest Area School District
      School Board Member
      Vote for 3
      Riley Example
      Devon Sample
    `;

    const result = parseWiCountyCombinedCandidateList({
      text: syntheticCountyList,
      countyName: 'Sauk County',
      sourceUrl: 'https://sauk.example.wi.us/2027aprilcandidatelisting.pdf',
      targetYear: 2027,
    });

    expect(result.status).toBe('ok');
    expect(result.electionYear).toBe(2027);
    expect(result.electionDate).toBe('2027-04-06');
    expect(result.jurisdictionsCovered).toBe(4);
    expect(result.strippedPiiCount).toBe(3);
    expect(result.entries).toHaveLength(7);

    // Town of Freedom is disambiguated with Sauk County in its unitKey.
    expect(result.entries[0]).toMatchObject({
      jurisdictionKind: 'town',
      jurisdictionName: 'Town of Freedom',
      unitKey: 'wi:town:freedom:sauk',
      officeTitle: 'Town Board Chairperson',
      voteFor: 1,
      candidateName: 'Alex Fixture',
    });
    expect(result.entries[1]?.voteFor).toBe(2);
    expect(result.entries[3]).toMatchObject({
      jurisdictionKind: 'village',
      jurisdictionName: 'Village of Prairiebrook',
      officeTitle: 'Village President',
      candidateName: 'Morgan Placeholder',
    });
    expect(result.entries[4]).toMatchObject({
      jurisdictionKind: 'city',
      jurisdictionName: 'City of Baraboo',
      officeTitle: 'Mayor',
      candidateName: 'Casey Fixture',
    });
    expect(result.entries[5]).toMatchObject({
      jurisdictionKind: 'school_district',
      jurisdictionName: 'Pinecrest Area School District',
      voteFor: 3,
      candidateName: 'Riley Example',
    });

    expectNoPersonalData(result.parseResult.rows.map((r) => r.row));
  });

  it('rejects stale spring election candidate lists from prior years', () => {
    const staleList = `
      PINECREST COUNTY CLERK
      April 1, 2025 Spring Election - Candidate Listing
      Town of Freedom
      Town Board Chairperson
      Alex Fixture
    `;
    const result = parseWiCountyCombinedCandidateList({
      text: staleList,
      countyName: 'Sauk County',
      sourceUrl: 'https://sauk.example.wi.us/2025aprilcandidatelisting.pdf',
      targetYear: 2027,
    });

    expect(result.status).toBe('stale_election');
    expect(result.electionYear).toBe(2025);
    expect(result.entries).toEqual([]);
    expect(result.parseResult.rows).toEqual([]);
  });
});
