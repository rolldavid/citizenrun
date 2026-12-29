import { describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import {
  SOURCE,
  inCommitteemanContestKey,
  parseInCategoryJson,
  parseInCommitteemanOffice,
  parseInElectionDate,
  parseInEnrBundle,
  parseInExport,
  parseInPrecinctCommitteemenCsv,
  validateInSettings,
} from './in.ts';
import type { InEnrCategoryDoc, InEnrSettingsDoc } from './in.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

// Mirrors Indiana ENR `2024General/settings.json` with Certified="T".
const IN_2024_GENERAL_SETTINGS: InEnrSettingsDoc = {
  Root: {
    WriteTime: '2025-04-17T18:32:33.447',
    CurrentElection: '11/05/2024',
    ElectionType: 'G',
    Certified: 'T',
    PolParties: {
      PolParty: [
        { POLITICALPARTYID: '1017', PARTY_NAME: 'Democratic', PARTY_ABBREV: 'D' },
        { POLITICALPARTYID: '1018', PARTY_NAME: 'Republican', PARTY_ABBREV: 'R' },
        { POLITICALPARTYID: '1012', PARTY_NAME: 'Libertarian', PARTY_ABBREV: 'L' },
        { POLITICALPARTYID: '1006', PARTY_NAME: 'Independent', PARTY_ABBREV: 'I' },
        { POLITICALPARTYID: '1019', PARTY_NAME: 'Non Partisan', PARTY_ABBREV: 'N' },
      ],
    },
  },
};

// Mirrors `2024General/OffCatC_1006_A.json` (single Race object, named write-in `(W/I)`).
const IN_2024_SENATE_CAT: InEnrCategoryDoc = {
  Root: {
    StatewideSummary: {
      Race: {
        OFFICEID: '1409',
        OFFICE_TITLE: 'United States Senator From Indiana, Class 1',
        NumofSeats: '1',
        Candidates: {
          Candidate: [
            {
              NAME_ON_BALLOT: 'Jim Banks',
              POLITICALPARTYID: '1018',
              PARTY: 'R',
              TOTAL: 1659416,
            },
            {
              NAME_ON_BALLOT: 'Valerie McCray',
              POLITICALPARTYID: '1017',
              PARTY: 'D',
              TOTAL: 1097061,
            },
            {
              NAME_ON_BALLOT: 'Andrew Horning',
              POLITICALPARTYID: '1012',
              PARTY: 'L',
              TOTAL: 73233,
            },
            {
              NAME_ON_BALLOT: 'Phillip D. Beachy (Phil) (W/I)',
              POLITICALPARTYID: '1006',
              PARTY: 'I',
              TOTAL: 168,
            },
          ],
        },
      },
    },
    OfficeCategory: {
      OFFICECATEGORYID: '1006',
      OFFICE_CATEGORY_NAME: 'US Senator',
      Regions: {
        Region: [
          {
            MAP_JURISDICTION_TYPE: 'Locality',
            MAP_JURISDICTION_NAME: 'Adams',
            Races: { Race: { OFFICEID: '1409' } },
          },
          {
            MAP_JURISDICTION_TYPE: 'Locality',
            MAP_JURISDICTION_NAME: 'Allen',
            Races: { Race: { OFFICEID: '1409' } },
          },
        ],
      },
    },
  },
};

// Mirrors `2024General/OffCatC_1020_A.json` (single-county Circuit Court Judge).
const IN_2024_CIRCUIT_JUDGE_CAT: InEnrCategoryDoc = {
  Root: {
    StatewideSummary: {
      Race: [
        {
          OFFICEID: '1501',
          OFFICE_TITLE: 'Judge Of The Adams Circuit Court, 26th Judicial Circuit',
          NumofSeats: '1',
          Candidates: {
            Candidate: {
              NAME_ON_BALLOT: 'Chad E. Kukelhan',
              POLITICALPARTYID: '1018',
              PARTY: 'R',
              TOTAL: 10542,
            },
          },
        },
      ],
    },
    OfficeCategory: {
      OFFICECATEGORYID: '1020',
      OFFICE_CATEGORY_NAME: 'Judge, Circuit Court',
      Regions: {
        Region: [
          {
            MAP_JURISDICTION_TYPE: 'Locality',
            MAP_JURISDICTION_NAME: 'Adams',
            Races: {
              Race: {
                OFFICEID: '1501',
                Jurisdiction: { JURISDICTION_TYPE: 'Locality', JURISDICTION_NAME: 'Adams' },
              },
            },
          },
        ],
      },
    },
  },
};

// Mirrors `2026Primary/settings.json` and `OffCatC_1005_A.json` (both D and R inside one Race).
const IN_2026_PRIMARY_SETTINGS: InEnrSettingsDoc = {
  Root: {
    CurrentElection: '05/05/2026',
    ElectionType: 'P',
    Certified: 'T',
    PolParties: {
      PolParty: [
        { POLITICALPARTYID: '1019', PARTY_NAME: 'Democratic', PARTY_ABBREV: 'D' },
        { POLITICALPARTYID: '1020', PARTY_NAME: 'Republican', PARTY_ABBREV: 'R' },
      ],
    },
  },
};

const IN_2026_PRIMARY_HOUSE_CAT: InEnrCategoryDoc = {
  Root: {
    StatewideSummary: {
      Race: [
        {
          OFFICEID: '9118',
          OFFICE_TITLE: 'United States Representative, First District',
          NumofSeats: '1',
          Candidates: {
            Candidate: [
              {
                NAME_ON_BALLOT: 'Frank J. Mrvan',
                POLITICALPARTYID: '1019',
                PARTY: 'D',
                TOTAL: 42519,
              },
              {
                NAME_ON_BALLOT: 'LaVetta Sparks-Wade',
                POLITICALPARTYID: '1019',
                PARTY: 'D',
                TOTAL: 10467,
              },
              {
                NAME_ON_BALLOT: 'Barb Regnitz',
                POLITICALPARTYID: '1020',
                PARTY: 'R',
                TOTAL: 13007,
              },
              {
                NAME_ON_BALLOT: 'James Kent (Jim) Schenke',
                POLITICALPARTYID: '1020',
                PARTY: 'R',
                TOTAL: 8562,
              },
            ],
          },
        },
      ],
    },
  },
};

describe('Indiana ENR strict Certified === T gate', () => {
  it('accepts Certified === "T" (including BOM-prefixed JSON) and parses election dates', () => {
    expect(parseInElectionDate('11/05/2024')).toBe('2024-11-05');
    expect(parseInElectionDate('05/05/2026')).toBe('2026-05-05');
    expect(parseInElectionDate('invalid')).toBeNull();

    const bomSettings = Buffer.from('\uFEFF' + JSON.stringify(IN_2024_GENERAL_SETTINGS), 'utf8');
    const validated = validateInSettings(bomSettings, '2024-11-05');
    expect(validated.electionDate).toBe('2024-11-05');
    expect(validated.electionType).toBe('G');
    expect(validated.certified).toBe(true);
  });

  it('rejects any payload where Certified !== "T" or election date mismatches', () => {
    for (const badFlag of ['F', '', 'true', 'Yes', 'Unofficial', null, undefined, true, false]) {
      const badSettings: InEnrSettingsDoc = {
        Root: {
          ...IN_2024_GENERAL_SETTINGS.Root,
          Certified: badFlag,
        },
      };
      expect(() => validateInSettings(badSettings, '2024-11-05')).toThrow(ResultsFormatError);
      expect(() =>
        parseInEnrBundle({ settings: badSettings, categories: [IN_2024_SENATE_CAT] }, '2024-11-05'),
      ).toThrow(ResultsFormatError);
    }

    // Matching Certified="T" but wrong election date is also rejected.
    expect(() => validateInSettings(IN_2024_GENERAL_SETTINGS, '2022-11-08')).toThrow(
      ResultsFormatError,
    );
  });
});

describe('Indiana ENR results parser', () => {
  it('parses 2024 General statewide, write-in, and single-county judicial races', () => {
    const { tallies } = parseInEnrBundle(
      {
        settings: IN_2024_GENERAL_SETTINGS,
        categories: [IN_2024_SENATE_CAT, IN_2024_CIRCUIT_JUDGE_CAT],
      },
      '2024-11-05',
    );
    expect(tallies).toHaveLength(2);

    const senate = tallies.find((t) => t.contestName.includes('United States Senator'));
    expect(senate).toEqual({
      contestName: 'United States Senator From Indiana, Class 1',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2024 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Andrew Horning', partyText: 'Libertarian', votes: 73233, writeIn: false },
        { name: 'Jim Banks', partyText: 'Republican', votes: 1659416, writeIn: false },
        { name: 'Phillip D. Beachy (Phil)', partyText: 'Independent', votes: 168, writeIn: true },
        { name: 'Valerie McCray', partyText: 'Democratic', votes: 1097061, writeIn: false },
      ],
      writeInTotal: 0,
    });

    const judge = tallies.find((t) => t.contestName.includes('Adams Circuit Court'));
    expect(judge?.jurisdictionText).toBe('Adams');
    expect(judge?.candidates).toEqual([
      { name: 'Chad E. Kukelhan', partyText: 'Republican', votes: 10542, writeIn: false },
    ]);
  });

  it('splits 2026 Primary races cleanly into separate per-party contests', () => {
    const settings = validateInSettings(IN_2026_PRIMARY_SETTINGS, '2026-05-05');
    const tallies = parseInCategoryJson(IN_2026_PRIMARY_HOUSE_CAT, settings);
    expect(tallies).toHaveLength(2);

    const dem = tallies.find((t) => t.partyText === 'Democratic');
    const rep = tallies.find((t) => t.partyText === 'Republican');
    expect(dem?.candidates).toEqual([
      { name: 'Frank J. Mrvan', partyText: 'Democratic', votes: 42519, writeIn: false },
      { name: 'LaVetta Sparks-Wade', partyText: 'Democratic', votes: 10467, writeIn: false },
    ]);
    expect(rep?.candidates).toEqual([
      { name: 'Barb Regnitz', partyText: 'Republican', votes: 13007, writeIn: false },
      { name: 'James Kent (Jim) Schenke', partyText: 'Republican', votes: 8562, writeIn: false },
    ]);
  });

  it('parses a zipped Indiana ENR package and returns false from certifiedStored when uncertified', async () => {
    const zipBytes = storedZip([
      {
        name: '2024General/settings.json',
        data: Buffer.from('\uFEFF' + JSON.stringify(IN_2024_GENERAL_SETTINGS), 'utf8'),
      },
      {
        name: '2024General/OffCatC_1006_A.json',
        data: Buffer.from(JSON.stringify(IN_2024_SENATE_CAT), 'utf8'),
      },
    ]);

    const parsed = await parseInExport(zipBytes, '2024-11-05');
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.contestName).toBe('United States Senator From Indiana, Class 1');

    const stored: StoredExport = {
      date: '2024-11-05',
      objectKey: 'datasets/in-results-20241105/2026-12-23/2024General.zip',
      url: 'https://enr.indianavoters.in.gov/archive/2024General/data/settings.json',
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-23T00:00:00Z',
    };
    expect(await SOURCE.certifiedStored?.(stored, zipBytes)).toBe(true);

    const uncertifiedBytes = storedZip([
      {
        name: '2024General/settings.json',
        data: Buffer.from(
          JSON.stringify({ Root: { ...IN_2024_GENERAL_SETTINGS.Root, Certified: 'F' } }),
          'utf8',
        ),
      },
      {
        name: '2024General/OffCatC_1006_A.json',
        data: Buffer.from(JSON.stringify(IN_2024_SENATE_CAT), 'utf8'),
      },
    ]);

    await expect(SOURCE.parse(uncertifiedBytes, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    expect(await SOURCE.certifiedStored?.(stored, uncertifiedBytes)).toBe(false);
    expect(SOURCE.status).toBe('terms');
  });

  it('propagates explicit isWinner flags from Indiana ENR JSON candidates and rejects uncertified 2026 payloads', () => {
    const settings2023: InEnrSettingsDoc = {
      Root: {
        CurrentElection: '11/07/2023',
        ElectionType: 'G',
        Certified: 'T',
        ...(IN_2024_GENERAL_SETTINGS.Root?.PolParties === undefined
          ? {}
          : { PolParties: IN_2024_GENERAL_SETTINGS.Root.PolParties }),
      },
    };
    const municipalCat: InEnrCategoryDoc = {
      Root: {
        StatewideSummary: {
          Race: [
            {
              OFFICEID: '2101',
              OFFICE_TITLE: 'Mayor Of Carmel',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  {
                    NAME_ON_BALLOT: 'Casey Sample',
                    POLITICALPARTYID: '1018',
                    PARTY: 'R',
                    TOTAL: 13840,
                    isWinner: true,
                  },
                  {
                    NAME_ON_BALLOT: 'Morgan Fixture',
                    POLITICALPARTYID: '1017',
                    PARTY: 'D',
                    TOTAL: 10201,
                    isWinner: false,
                  },
                ],
              },
            },
            {
              OFFICEID: '2102',
              OFFICE_TITLE: 'Advance Town Council Member',
              NumofSeats: '3',
              Candidates: {
                Candidate: [
                  {
                    NAME_ON_BALLOT: 'Alex Example',
                    PARTY: 'R',
                    TOTAL: 92,
                    IS_WINNER: 'Yes',
                  },
                  {
                    NAME_ON_BALLOT: 'Jordan Sample',
                    PARTY: 'D',
                    TOTAL: 41,
                    IS_WINNER: 'No',
                  },
                ],
              },
            },
          ],
        },
        OfficeCategory: {
          OFFICECATEGORYID: '1037',
          OFFICE_CATEGORY_NAME: 'Town Council',
          Regions: {
            Region: [
              {
                MAP_JURISDICTION_TYPE: 'Locality',
                MAP_JURISDICTION_NAME: 'Hamilton',
                Races: { Race: { OFFICEID: '2101' } },
              },
              {
                MAP_JURISDICTION_TYPE: 'Locality',
                MAP_JURISDICTION_NAME: 'Boone',
                Races: { Race: { OFFICEID: '2102' } },
              },
            ],
          },
        },
      },
    };

    const { tallies } = parseInEnrBundle(
      { settings: settings2023, categories: [municipalCat] },
      '2023-11-07',
    );
    expect(tallies).toHaveLength(2);
    const mayor = tallies.find((t) => t.contestName === 'Mayor Of Carmel');
    expect(mayor?.candidates).toEqual([
      {
        name: 'Casey Sample',
        partyText: 'Republican',
        votes: 13840,
        writeIn: false,
        isWinner: true,
      },
      {
        name: 'Morgan Fixture',
        partyText: 'Democratic',
        votes: 10201,
        writeIn: false,
        isWinner: false,
      },
    ]);
    const townCouncil = tallies.find((t) => t.contestName === 'Advance Town Council Member');
    expect(townCouncil?.jurisdictionText).toBe('Boone');
    expect(townCouncil?.candidates).toEqual([
      { name: 'Alex Example', partyText: 'Republican', votes: 92, writeIn: false, isWinner: true },
      {
        name: 'Jordan Sample',
        partyText: 'Democratic',
        votes: 41,
        writeIn: false,
        isWinner: false,
      },
    ]);

    // Uncertified 2026 file (`Certified: 'F'`) must remain rejected.
    const uncertified2026: InEnrSettingsDoc = {
      Root: {
        CurrentElection: '11/03/2026',
        ElectionType: 'G',
        Certified: 'F',
      },
    };
    expect(() => validateInSettings(uncertified2026, '2026-11-03')).toThrow(ResultsFormatError);
  });
});

describe('Indiana streaming primary AllOfficeResults.csv Precinct Committeeman parser', () => {
  it('parses county spellings, typos, and prefers JurisdictionName precinct labels when distinct', () => {
    expect(
      parseInCommitteemanOffice(
        'First Ward A Democratic Precinct Committeeman, Vigo County',
        'Vigo',
        '01-A',
      ),
    ).toEqual({ county: 'Vigo', precinctLabel: '01-A', altPrecinctLabel: 'First Ward A' });

    expect(
      parseInCommitteemanOffice(
        'Aboite O Repubilcan Precinct Committeeman, Allen Count',
        'Allen',
        'Aboite O',
      ),
    ).toEqual({ county: 'Allen', precinctLabel: 'Aboite O', altPrecinctLabel: null });

    expect(parseInCommitteemanOffice('Boone County Precinct Committeeman, Union 2')).toEqual({
      county: 'Boone',
      precinctLabel: 'Union 2',
      altPrecinctLabel: null,
    });

    expect(
      parseInCommitteemanOffice('592 Republican Precinct Committeeman, Allen County 1/29/2024'),
    ).toEqual({ county: 'Allen', precinctLabel: '592', altPrecinctLabel: null });

    // Omitted county with no fallback must not guess.
    expect(parseInCommitteemanOffice('Precinct 01 Republican Precinct Committeeman')).toBeNull();
  });

  it('streams certified primary CSVs, deduplicates split-precinct rows, and rejects uncertified payloads', async () => {
    const csv2024 = [
      '"Election","JurisdictionName","ReportingCountyName","DataEntryJurisdictionName","DataEntryLevelName","Office","OfficeCategory","BallotOrder","NameonBallot","PoliticalParty","Winner","NumberofOfficeSeats","TotalVotes"',
      // Non-committeeman row must be ignored without entering contest state.
      '"2024 Primary Election","Statewide","Adams","Berne A","Precinct","US President","US President","10","Alex Sample","Republican","Yes","1","194"',
      // Split precinct repeating rows across localities: 3 rows for one winner collapse to 1 winner with summed votes.
      '"2024 Primary Election","Adams","Adams","Berne A","Precinct","Berne C Precinct Committeeman","Precinct Committeeman","1","Jordan Ellis","Republican","Yes","1","0"',
      '"2024 Primary Election","Adams","Adams","Berne B","Precinct","Berne C Precinct Committeeman","Precinct Committeeman","1","Jordan Ellis","Republican","Yes","1","0"',
      '"2024 Primary Election","Adams","Adams","Berne C","Precinct","Berne C Precinct Committeeman","Precinct Committeeman","1","Jordan Ellis","Republican","Yes","1","243"',
      // Contested precinct: winner kept, loser excluded from winners but recorded in certifiedCandidateKeys.
      '"2024 Primary Election","D 03","Lake","Cl 03","Precinct","D 03 Republican Precinct Committeeman, Lake County","Precinct Committeeman","1","Morgan Reed","Republican","Yes","1","0"',
      '"2024 Primary Election","D 03","Lake","D 03","Precinct","D 03 Republican Precinct Committeeman, Lake County","Precinct Committeeman","1","Morgan Reed","Republican","Yes","1","89"',
      '"2024 Primary Election","D 03","Lake","D 03","Precinct","D 03 Republican Precinct Committeeman, Lake County","Precinct Committeeman","2","Casey Vance","Republican","No","1","41"',
      // Tie/zero-winner contest still enters certifiedContestKeys so a lone filer can never override it.
      '"2024 Primary Election","Center 01","Boone","Center 01","Precinct","Precinct Committeeman Center 1","Precinct Committeeman","1","Taylor Brooks","Republican","No","1","50"',
      // Personal contact data in ballot name is rejected.
      '"2024 Primary Election","Center 02","Boone","Center 02","Precinct","Precinct Committeeman Center 2","Precinct Committeeman","1","bad@example.com","Republican","Yes","1","12"',
    ].join('\n');

    await expect(
      parseInPrecinctCommitteemenCsv(csv2024, { electionDate: '2024-05-07', certified: false }),
    ).rejects.toThrow(ResultsFormatError);

    const parsed = await parseInPrecinctCommitteemenCsv(csv2024, {
      electionDate: '2024-05-07',
      certified: true,
    });

    expect(parsed.rowsScanned).toBe(9);
    expect(parsed.committeemanRows).toBe(8);
    expect(parsed.splitRowsDeduplicated).toBe(3);
    expect(parsed.skippedPersonal).toBe(1);
    expect(parsed.winners).toHaveLength(2);
    expect(parsed.winners[0]).toMatchObject({
      county: 'Adams',
      party: 'Republican',
      precinctLabel: 'Berne C',
      nameOnBallot: 'Jordan Ellis',
      totalVotes: 243,
      sourceRows: 3,
    });
    expect(parsed.winners[1]).toMatchObject({
      county: 'Lake',
      party: 'Republican',
      precinctLabel: 'D 03',
      nameOnBallot: 'Morgan Reed',
      totalVotes: 89,
      sourceRows: 2,
    });
    expect(
      parsed.certifiedContestKeys.has(inCommitteemanContestKey('Boone', 'Republican', 'Center 1')),
    ).toBe(true);
  });

  it('handles Dyer D-prefix codes, typos, county-stem precincts, comma lists, and JurisdictionName collisions', async () => {
    expect(parseInCommitteemanOffice('D 02 Democratic Precinct Committeeman, Lake County')).toEqual(
      { county: 'Lake', precinctLabel: 'D 02', altPrecinctLabel: null },
    );
    expect(
      parseInCommitteemanOffice('French Democratic Precinct Committeeman, Admas County'),
    ).toEqual({ county: 'Adams', precinctLabel: 'French', altPrecinctLabel: null });
    expect(
      parseInCommitteemanOffice('Jefferson 1 Republican Precicnt Committeeman, Dubois County'),
    ).toEqual({ county: 'Dubois', precinctLabel: 'Jefferson 1', altPrecinctLabel: null });
    expect(
      parseInCommitteemanOffice(
        'Center 1 Democratic Precinct Committeeman, Porter Countycommitteeman, Porter County',
        'Porter',
        'Cen 01',
      ),
    ).toEqual({ county: 'Porter', precinctLabel: 'Cen 01', altPrecinctLabel: 'Center 1' });
    expect(
      parseInCommitteemanOffice(
        'Verm. 1 Republican Precinct Committeeman',
        'Vermillion',
        'Vermillion 01',
      ),
    ).toEqual({
      county: 'Vermillion',
      precinctLabel: 'Vermillion 01',
      altPrecinctLabel: 'Verm. 1',
    });
    expect(
      parseInCommitteemanOffice(
        'Fugit Republican Precinct Committeeman, Decatur County',
        'Decatur',
        'Fugit Township,saltcreek Township',
      ),
    ).toEqual({ county: 'Decatur', precinctLabel: 'Fugit', altPrecinctLabel: null });
    expect(
      parseInCommitteemanOffice(
        'Madison Township 1 Republican Precinct Committeeman, Jefferson County',
        'Jefferson',
        'Madison 1',
      ),
    ).toEqual({
      county: 'Jefferson',
      precinctLabel: 'Madison Township 1',
      altPrecinctLabel: 'Madison 1',
    });

    const csv = [
      '"Election","JurisdictionName","ReportingCountyName","DataEntryJurisdictionName","DataEntryLevelName","Office","OfficeCategory","BallotOrder","NameonBallot","PoliticalParty","Winner","NumberofOfficeSeats","TotalVotes"',
      // Floyd collision: two distinct Offices share JurisdictionName `Georgetown 2` -> split cleanly.
      '"2024 Primary Election","Georgetown 2","Floyd","Floyd","County","Georgetown 2 Republican Precinct Committeeman, Floyd County","Precinct Committeeman","1","Casey One","Republican","Yes","1","125"',
      '"2024 Primary Election","Georgetown 2","Floyd","Floyd","County","Georgetown 3 Republican Precinct Committeeman, Floyd County","Precinct Committeeman","1","Casey Two","Republican","Yes","1","0"',
      // Cass zero-vote county-level mismatch: J=`Adams` vs O=`Boone` -> prefers `Boone`.
      '"2024 Primary Election","Adams","Cass","Cass","County","Boone Republican Precinct Committeeman, Cass County","Precinct Committeeman","1","Morgan Three","Republican","Yes","1","0"',
      // Lake copy-pasted Office across distinct JurisdictionNames with real votes -> preserves `Ec 17` and `Ec 23`.
      '"2026 Primary Election","Ec 17","Lake","Ec 17","Precinct","Ec 17 Democratic Precinct Committeeman","Precinct Committeeman","1","Robin Four","Democratic","Yes","1","96"',
      '"2026 Primary Election","Ec 23","Lake","Ec 23","Precinct","Ec 17 Democratic Precinct Committeeman","Precinct Committeeman","1","Taylor Five","Democratic","Yes","1","119"',
    ].join('\n');

    const parsed = await parseInPrecinctCommitteemenCsv(csv, {
      electionDate: '2024-05-07',
      certified: true,
    });
    expect(parsed.winners.map((w) => `${w.county}|${w.precinctLabel}|${w.nameOnBallot}`)).toEqual([
      'Cass|Boone|Morgan Three',
      'Floyd|Georgetown 2|Casey One',
      'Floyd|Georgetown 3|Casey Two',
      'Lake|Ec 17|Robin Four',
      'Lake|Ec 23|Taylor Five',
    ]);
  });
});
