import { join } from 'node:path';
import { BOfficeSchema, BResultSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import type { RunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { deriveHolders, seatClaim } from '../../stages/derive/holders.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { tallyToResult } from './aggregate.ts';
import {
  IN_2022_GENERAL_CSV_URL,
  IN_2022_GENERAL_DATE,
  IN_2022_GENERAL_SETTINGS_URL,
  IN_2023_GENERAL_CSV_URL,
  IN_2023_GENERAL_DATE,
  IN_2023_GENERAL_SETTINGS_URL,
  IN_2024_GENERAL_CSV_URL,
  IN_2024_GENERAL_DATE,
  IN_2024_GENERAL_SETTINGS_URL,
  IN_COUNTY_DECLARED_NOTE,
  IN_LIVE_CSV_URL,
  IN_LIVE_SETTINGS_URL,
  IN_UNOPPOSED_PRIMARY_NOTE,
  SOURCE,
  classifyInCertificationScope,
  hasInWinnerMarkVoteConflict,
  inCommitteemanContestKey,
  inListedArchiveDates,
  isAfterInCountyCanvass,
  packDeflateZip,
  parseInCategoryJson,
  parseInCommitteemanOffice,
  parseInElectionDate,
  parseInEnrBundle,
  parseInExport,
  parseInPrecinctCommitteemenCsv,
  resolveInCsvContestName,
  selectInUnopposedMunicipalPrimaryWinners,
  shouldRecheckInCertification,
  validateInSettings,
} from './in.ts';
import type { InEnrCategoryDoc, InEnrSettingsDoc } from './in.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

const IN_FIXTURES_DIR = join(repoRoot(), 'pipeline', 'sources', 'state-results', '__fixtures__');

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
    expect(SOURCE.status).toBe('export');
    expect(SOURCE.backfillListedDates).toBe(true);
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

    // Uncertified 2026 file (`Certified: 'F'`) must remain rejected under strict validation.
    const uncertified2026: InEnrSettingsDoc = {
      Root: {
        CurrentElection: '11/03/2026',
        ElectionType: 'G',
        Certified: 'F',
      },
    };
    expect(() => validateInSettings(uncertified2026, '2026-11-03')).toThrow(ResultsFormatError);
  });

  it('reads county-declared local contests with note when Certified=F after county canvass while keeping state-certified offices strictly gated', async () => {
    const postCanvassSettings: InEnrSettingsDoc = {
      Root: {
        WriteTime: '2026-12-11T14:22:00.000',
        CurrentElection: '11/03/2026',
        ElectionType: 'G',
        Certified: 'F',
        ...(IN_2024_GENERAL_SETTINGS.Root?.PolParties === undefined
          ? {}
          : { PolParties: IN_2024_GENERAL_SETTINGS.Root.PolParties }),
      },
    };
    const electionNightSettings: InEnrSettingsDoc = {
      Root: {
        ...postCanvassSettings.Root,
        WriteTime: '2026-11-04T02:15:00.000',
      },
    };
    const certifiedSettings: InEnrSettingsDoc = {
      Root: {
        ...postCanvassSettings.Root,
        WriteTime: '2027-02-10T10:00:00.000',
        Certified: 'T',
      },
    };

    const mixedLocalAndStateCat: InEnrCategoryDoc = {
      Root: {
        StatewideSummary: {
          Race: [
            {
              OFFICEID: '3001',
              OFFICE_TITLE: 'United States Representative, 4th District',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Alex Harbor', PARTY: 'R', TOTAL: 145000, isWinner: true },
                ],
              },
            },
            {
              OFFICEID: '3002',
              OFFICE_TITLE: 'Prosecuting Attorney Of Allen County, 38th Judicial Circuit',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Jordan Mercer', PARTY: 'R', TOTAL: 98000, isWinner: true },
                ],
              },
            },
            {
              OFFICEID: '3003',
              OFFICE_TITLE: 'Judge Of The Allen Circuit Court, 38th Judicial Circuit',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Taylor Quinlan', PARTY: 'R', TOTAL: 97000, isWinner: true },
                ],
              },
            },
            {
              OFFICEID: '3004',
              OFFICE_TITLE: 'Allen County Council, District 2',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Casey Rowan', PARTY: 'R', TOTAL: 21500, isWinner: true },
                ],
              },
            },
            {
              OFFICEID: '3005',
              OFFICE_TITLE: 'Allen County Clerk of the Circuit Court',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Riley Sutton', PARTY: 'R', TOTAL: 89000, isWinner: true },
                ],
              },
            },
            {
              OFFICEID: '3006',
              OFFICE_TITLE: 'Fort Wayne Community Schools School Board, District 2',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Morgan Kestrel', PARTY: 'N', TOTAL: 14200, isWinner: true },
                ],
              },
            },
            {
              OFFICEID: '3007',
              OFFICE_TITLE: 'Abington Township Trustee',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Devon Alder', PARTY: 'R', TOTAL: 410, isWinner: true },
                ],
              },
            },
            // Jay County assessor person-as-title quirk: OFFICE_TITLE matches the candidate name.
            {
              OFFICEID: '3008',
              OFFICE_TITLE: 'Pat Holloway',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Pat Holloway', PARTY: 'R', TOTAL: 6100, isWinner: true },
                ],
              },
            },
            // Winner-mark vs vote-count discrepancy: lower-vote candidate marked winner -> held.
            {
              OFFICEID: '3009',
              OFFICE_TITLE: 'Advance Town Council Member',
              NumofSeats: '1',
              Candidates: {
                Candidate: [
                  { NAME_ON_BALLOT: 'Quinn Linden', PARTY: 'R', TOTAL: 185, isWinner: false },
                  { NAME_ON_BALLOT: 'Avery Briar', PARTY: 'D', TOTAL: 140, isWinner: true },
                ],
              },
            },
          ],
        },
        OfficeCategory: {
          OFFICECATEGORYID: '1099',
          OFFICE_CATEGORY_NAME: 'Mixed Races',
          Regions: {
            Region: [
              {
                MAP_JURISDICTION_TYPE: 'Locality',
                MAP_JURISDICTION_NAME: 'Allen',
                Races: {
                  Race: [
                    { OFFICEID: '3002' },
                    { OFFICEID: '3003' },
                    { OFFICEID: '3004' },
                    { OFFICEID: '3005' },
                    { OFFICEID: '3006' },
                  ],
                },
              },
              {
                MAP_JURISDICTION_TYPE: 'Locality',
                MAP_JURISDICTION_NAME: 'Wayne',
                Races: { Race: { OFFICEID: '3007' } },
              },
              {
                MAP_JURISDICTION_TYPE: 'Locality',
                MAP_JURISDICTION_NAME: 'Jay',
                Races: { Race: { OFFICEID: '3008' } },
              },
              {
                MAP_JURISDICTION_TYPE: 'Locality',
                MAP_JURISDICTION_NAME: 'Boone',
                Races: { Race: { OFFICEID: '3009' } },
              },
            ],
          },
        },
      },
    };

    expect(isAfterInCountyCanvass('2026-11-03', '2026-12-11T14:22:00.000')).toBe(true);
    expect(isAfterInCountyCanvass('2026-11-03', '2026-11-04T02:15:00.000')).toBe(false);
    expect(isAfterInCountyCanvass('2026-11-03', null)).toBe(false);

    // Election-night Certified=F is rejected even for local races.
    expect(() =>
      parseInEnrBundle(
        { settings: electionNightSettings, categories: [mixedLocalAndStateCat] },
        '2026-11-03',
      ),
    ).toThrow(ResultsFormatError);

    // Post-canvass Certified=F reads ONLY county-declared local contests with explicit note.
    const pending = parseInEnrBundle(
      { settings: postCanvassSettings, categories: [mixedLocalAndStateCat] },
      '2026-11-03',
    );
    expect(pending.settings.certified).toBe(false);
    expect(pending.settings.certificationStatus).toBe('county_declared_pending_state_mark');
    expect(shouldRecheckInCertification(pending.settings)).toBe(true);
    expect(pending.tallies.map((t) => t.contestName)).toEqual([
      'Abington Township Trustee',
      'Advance Town Council Member',
      'Allen County Clerk of the Circuit Court',
      'Allen County Council, District 2',
      'Fort Wayne Community Schools School Board, District 2',
    ]);
    for (const t of pending.tallies) {
      expect(t.certificationNote).toBe(IN_COUNTY_DECLARED_NOTE);
    }
    // Winner-mark conflict contest is held; valid local contests are not held.
    expect(
      pending.tallies.find((t) => t.contestName === 'Advance Town Council Member')?.holdWinner,
    ).toBe(true);
    expect(
      pending.tallies.find((t) => t.contestName === 'Allen County Council, District 2')?.holdWinner,
    ).toBeUndefined();

    // Once Certified flips to 'T', state-certified races are accepted, note clears, and daily re-check stops.
    const finalParsed = parseInEnrBundle(
      { settings: certifiedSettings, categories: [mixedLocalAndStateCat] },
      '2026-11-03',
    );
    expect(finalParsed.settings.certified).toBe(true);
    expect(shouldRecheckInCertification(finalParsed.settings)).toBe(false);
    // 8 valid races (person-as-title race #3008 is still skipped).
    expect(finalParsed.tallies).toHaveLength(8);
    expect(finalParsed.tallies.every((t) => t.certificationNote === undefined)).toBe(true);
    expect(finalParsed.tallies.some((t) => t.contestName.includes('Prosecuting Attorney'))).toBe(
      true,
    );

    // SOURCE.certifiedStored stays false while Certified=F (daily recheck) and flips true when Certified=T.
    const stored: StoredExport = {
      date: '2026-11-03',
      objectKey: 'datasets/in-results-20261103/2026-12-29/2026General.zip',
      url: 'https://enr.indianavoters.in.gov/site/data/settings.json',
      sha256: '1'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-29T00:00:00Z',
    };
    const pendingZip = storedZip([
      { name: 'settings.json', data: Buffer.from(JSON.stringify(postCanvassSettings), 'utf8') },
      {
        name: 'OffCatC_1099_A.json',
        data: Buffer.from(JSON.stringify(mixedLocalAndStateCat), 'utf8'),
      },
    ]);
    const finalZip = storedZip([
      { name: 'settings.json', data: Buffer.from(JSON.stringify(certifiedSettings), 'utf8') },
      {
        name: 'OffCatC_1099_A.json',
        data: Buffer.from(JSON.stringify(mixedLocalAndStateCat), 'utf8'),
      },
    ]);
    expect(await SOURCE.certifiedStored?.(stored, pendingZip)).toBe(false);
    expect(await SOURCE.certifiedStored?.(stored, finalZip)).toBe(true);

    // Scope classifier sanity checks.
    expect(classifyInCertificationScope('United States Senator')).toBe('state');
    expect(classifyInCertificationScope('Indiana State Senator, District 12')).toBe('state');
    expect(
      classifyInCertificationScope('Prosecuting Attorney Of Adams County, 26th Judicial Circuit'),
    ).toBe('state');
    expect(classifyInCertificationScope('Judge, Carmel City Court')).toBe('state');
    expect(classifyInCertificationScope('Allen County Clerk of the Circuit Court')).toBe('local');
    expect(classifyInCertificationScope('Warren County Council, District 1')).toBe('local');
    expect(classifyInCertificationScope('Unknown Mystery Heading')).toBe('unknown');

    // Direct winner-mark conflict detector checks.
    expect(
      hasInWinnerMarkVoteConflict(
        [
          { name: 'One', partyText: 'Republican', votes: 100, writeIn: false, isWinner: false },
          { name: 'Two', partyText: 'Democratic', votes: 80, writeIn: false, isWinner: false },
        ],
        1,
      ),
    ).toBe(true);
  });

  it('selects May 2, 2023 municipal primary unopposed nominees ONLY when November 2023 general has no contest for that office', () => {
    const primary2023 = parseInEnrBundle(
      {
        settings: {
          Root: {
            CurrentElection: '05/02/2023',
            ElectionType: 'P',
            Certified: 'T',
            ...(IN_2024_GENERAL_SETTINGS.Root?.PolParties === undefined
              ? {}
              : { PolParties: IN_2024_GENERAL_SETTINGS.Root.PolParties }),
          },
        },
        categories: [
          {
            Root: {
              StatewideSummary: {
                Race: [
                  // Unopposed single-party municipal nominee with NO November contest -> TAKEN.
                  {
                    OFFICEID: '4001',
                    OFFICE_TITLE: 'Winona Lake Town Clerk-Treasurer',
                    NumofSeats: '1',
                    Candidates: {
                      Candidate: [
                        { NAME_ON_BALLOT: 'Robin Alder', PARTY: 'R', TOTAL: 412, isWinner: true },
                      ],
                    },
                  },
                  // Office WITH a November 2023 general contest -> SKIPPED.
                  {
                    OFFICEID: '4002',
                    OFFICE_TITLE: 'Carmel Mayor',
                    NumofSeats: '1',
                    Candidates: {
                      Candidate: [
                        { NAME_ON_BALLOT: 'Casey Mercer', PARTY: 'R', TOTAL: 8200, isWinner: true },
                      ],
                    },
                  },
                  // Two parties fielded candidates in the primary -> SKIPPED even if absent from stub general.
                  {
                    OFFICEID: '4003',
                    OFFICE_TITLE: 'Lapel Town Clerk-Treasurer',
                    NumofSeats: '1',
                    Candidates: {
                      Candidate: [
                        { NAME_ON_BALLOT: 'Jordan Briar', PARTY: 'R', TOTAL: 205, isWinner: true },
                        { NAME_ON_BALLOT: 'Taylor Sutton', PARTY: 'D', TOTAL: 144, isWinner: true },
                      ],
                    },
                  },
                ],
              },
              OfficeCategory: {
                OFFICECATEGORYID: '1040',
                OFFICE_CATEGORY_NAME: 'Municipal Primary',
                Regions: {
                  Region: [
                    {
                      MAP_JURISDICTION_TYPE: 'Locality',
                      MAP_JURISDICTION_NAME: 'Kosciusko',
                      Races: { Race: { OFFICEID: '4001' } },
                    },
                    {
                      MAP_JURISDICTION_TYPE: 'Locality',
                      MAP_JURISDICTION_NAME: 'Hamilton',
                      Races: { Race: { OFFICEID: '4002' } },
                    },
                    {
                      MAP_JURISDICTION_TYPE: 'Locality',
                      MAP_JURISDICTION_NAME: 'Madison',
                      Races: { Race: { OFFICEID: '4003' } },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
      '2023-05-02',
    ).tallies;

    const general2023 = parseInEnrBundle(
      {
        settings: {
          Root: {
            CurrentElection: '11/07/2023',
            ElectionType: 'G',
            Certified: 'T',
            ...(IN_2024_GENERAL_SETTINGS.Root?.PolParties === undefined
              ? {}
              : { PolParties: IN_2024_GENERAL_SETTINGS.Root.PolParties }),
          },
        },
        categories: [
          {
            Root: {
              StatewideSummary: {
                Race: [
                  {
                    OFFICEID: '5001',
                    OFFICE_TITLE: 'Carmel Mayor',
                    NumofSeats: '1',
                    Candidates: {
                      Candidate: [
                        {
                          NAME_ON_BALLOT: 'Casey Mercer',
                          PARTY: 'R',
                          TOTAL: 12000,
                          isWinner: true,
                        },
                        {
                          NAME_ON_BALLOT: 'Morgan Vance',
                          PARTY: 'D',
                          TOTAL: 9500,
                          isWinner: false,
                        },
                      ],
                    },
                  },
                ],
              },
              OfficeCategory: {
                OFFICECATEGORYID: '1041',
                OFFICE_CATEGORY_NAME: 'Municipal General',
                Regions: {
                  Region: [
                    {
                      MAP_JURISDICTION_TYPE: 'Locality',
                      MAP_JURISDICTION_NAME: 'Hamilton',
                      Races: { Race: { OFFICEID: '5001' } },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
      '2023-11-07',
    ).tallies;

    const selected = selectInUnopposedMunicipalPrimaryWinners({
      primaryTallies: primary2023,
      generalTallies: general2023,
    });
    expect(selected).toHaveLength(1);
    expect(selected[0]?.contestName).toBe('Winona Lake Town Clerk-Treasurer');
    expect(selected[0]?.partyText).toBe('Republican');
    expect(selected[0]?.certificationNote).toBe(IN_UNOPPOSED_PRIMARY_NOTE);
    expect(selected[0]?.candidates[0]?.name).toBe('Robin Alder');
  });

  it('qualifies bare Indiana township titles using OFFICE_CATEGORY_NAME so trustee and board stay distinct', () => {
    const settings = validateInSettings(IN_2024_GENERAL_SETTINGS, '2024-11-05');
    const trusteeCat: InEnrCategoryDoc = {
      Root: {
        StatewideSummary: {
          Race: {
            OFFICEID: '3101',
            OFFICE_TITLE: 'Union Township',
            NumofSeats: '1',
            Candidates: {
              Candidate: { NAME_ON_BALLOT: 'Alex Example', PARTY: 'R', TOTAL: 412 },
            },
          },
        },
        OfficeCategory: {
          OFFICECATEGORYID: '1040',
          OFFICE_CATEGORY_NAME: 'Township Trustee',
          Regions: {
            Region: {
              MAP_JURISDICTION_TYPE: 'Locality',
              MAP_JURISDICTION_NAME: 'Porter',
              Races: { Race: { OFFICEID: '3101' } },
            },
          },
        },
      },
    };
    const boardCat: InEnrCategoryDoc = {
      Root: {
        StatewideSummary: {
          Race: {
            OFFICEID: '3102',
            OFFICE_TITLE: 'Union Township',
            NumofSeats: '3',
            Candidates: {
              Candidate: { NAME_ON_BALLOT: 'Blair Sample', PARTY: 'R', TOTAL: 390 },
            },
          },
        },
        OfficeCategory: {
          OFFICECATEGORYID: '1041',
          OFFICE_CATEGORY_NAME: 'Township Board',
          Regions: {
            Region: {
              MAP_JURISDICTION_TYPE: 'Locality',
              MAP_JURISDICTION_NAME: 'Porter',
              Races: { Race: { OFFICEID: '3102' } },
            },
          },
        },
      },
    };
    const trusteeTallies = parseInCategoryJson(trusteeCat, settings);
    const boardTallies = parseInCategoryJson(boardCat, settings);
    expect(trusteeTallies[0]?.contestName).toBe('Union Township Trustee');
    expect(boardTallies[0]?.contestName).toBe('Union Township Board');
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

function makeTestRunContext(
  responses: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly etag?: string }>,
  today = '2026-12-27',
): { readonly ctx: RunContext; readonly requested: string[] } {
  const bucket = createMemoryBucket();
  const requested: string[] = [];
  const fetcher: Fetcher = {
    async fetch(request) {
      requested.push(request.url);
      const hit = responses.get(request.url);
      if (hit === undefined) {
        return {
          kind: 'error',
          status: 404,
          reason: 'http_status',
          finalUrl: request.url,
          retryable: false,
        };
      }
      if (request.conditional?.etag !== undefined && request.conditional.etag === hit.etag) {
        return { kind: 'not_modified', finalUrl: request.url };
      }
      const cacheKey = `cache/${String(requested.length)}`;
      const written = await bucket.putBytes(cacheKey, hit.bytes, 'application/octet-stream');
      return {
        kind: 'ok',
        status: 200,
        finalUrl: request.url,
        cacheKey,
        sha256: written.sha256,
        bytes: written.bytes,
        contentType: 'application/octet-stream',
        etag: hit.etag ?? null,
        lastModified: null,
      };
    },
    download() {
      return Promise.reject(new Error('unexpected download'));
    },
    stream() {
      return Promise.reject(new Error('unexpected stream'));
    },
  };
  return {
    requested,
    ctx: fixtureContext({
      bucket,
      fetcher,
      log: captureLogger().log,
      now: new Date(`${today}T14:00:00.000Z`),
      runId: 'test-in-archives',
    }),
  };
}

describe('Indiana 2022, 2023, and 2024 certified general archive feeds', () => {
  it('lists the three official certified archive dates prior to today and enriches bare CSV office titles', () => {
    expect(inListedArchiveDates('2026-12-27')).toEqual([
      IN_2022_GENERAL_DATE,
      IN_2023_GENERAL_DATE,
      IN_2024_GENERAL_DATE,
    ]);
    expect(resolveInCsvContestName('Mayor', 'Evansville', 'Vanderburgh', 'Mayor')).toBe(
      'Mayor Of Evansville',
    );
    expect(
      resolveInCsvContestName('City Clerk Or Clerk/treasurer', 'North Vernon', 'Jennings', '.'),
    ).toBe('North Vernon City Clerk-Treasurer');
    expect(resolveInCsvContestName('County Coroner', 'Vermillion', 'Vermillion', 'Coroner')).toBe(
      'Vermillion County Coroner',
    );
    expect(resolveInCsvContestName('Judge, Town Court', 'Lowell', 'Lake', 'Lowell Judge')).toBe(
      'Lowell Town Judge',
    );
    // Numeric district codes and 'Marion' must never overwrite City-County Council or Indianapolis Mayor.
    expect(
      resolveInCsvContestName(
        'City-County Or City Common Council Member',
        '014',
        'Marion',
        'City-County Council, District 14',
      ),
    ).toBe('City-County Council, District 14');
    expect(resolveInCsvContestName('Mayor', 'Marion', 'Marion', 'Mayor Of Indianapolis')).toBe(
      'Mayor Of Indianapolis',
    );
  });

  it('parses real 2022, 2023, and 2024 official archive fixtures with Certified=T and Winner rules', async () => {
    const [s2022, csv2022, s2023, csv2023, s2024, csv2024] = await Promise.all([
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2022-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2022-general-excerpt.csv')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2023-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2023-general-excerpt.csv')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2024-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2024-general-excerpt.csv')),
    ]);

    // 2022 General: 4-year coroner, 6-year single & multi-county circuit judges, Marion small claims,
    // and same-name Center Township Trustee in Clinton and Starke kept separate.
    const zip2022 = packDeflateZip([
      { name: '2022General/settings.json', data: s2022.bytes },
      { name: '2022General/AllOfficeResults.csv', data: csv2022.bytes },
    ]);
    const parsed2022 = await parseInExport(zip2022, IN_2022_GENERAL_DATE);
    expect(parsed2022.settings.certified).toBe(true);
    expect(parsed2022.settings.electionDate).toBe(IN_2022_GENERAL_DATE);
    expect(
      parsed2022.tallies
        .find((t) => t.contestName === 'Blackford County Coroner')
        ?.candidates.some((c) => c.isWinner === true),
    ).toBe(true);
    const dearbornJudge = parsed2022.tallies.find((t) =>
      t.contestName.includes('Dearborn/ohio Circuit Court'),
    );
    expect(dearbornJudge?.jurisdictionText).toBeNull();
    expect(dearbornJudge?.candidates.some((c) => c.isWinner === true)).toBe(true);
    const centerTrustees = parsed2022.tallies.filter(
      (t) => t.contestName === 'Center Township Trustee',
    );
    expect(centerTrustees.map((t) => t.jurisdictionText).sort()).toEqual(['Clinton', 'Starke']);
    expect(centerTrustees.every((t) => t.candidates.filter((c) => c.isWinner).length === 1)).toBe(
      true,
    );

    // 2023 General: Indianapolis Mayor & City-County Council districts, bare municipal titles,
    // multi-county Batesville City Judge, 0-vote unopposed Berne Mayor, and held Austin tie.
    const zip2023 = packDeflateZip([
      { name: '2023General/settings.json', data: s2023.bytes },
      { name: '2023General/AllOfficeResults.csv', data: csv2023.bytes },
    ]);
    const parsed2023 = await parseInExport(zip2023, IN_2023_GENERAL_DATE);
    expect(parsed2023.settings.certified).toBe(true);
    expect(
      parsed2023.tallies
        .find((t) => t.contestName === 'Mayor Of Indianapolis')
        ?.candidates.find((c) => c.isWinner === true)?.name,
    ).toBe('Joe Hogsett');
    for (const dist of [1, 14, 25]) {
      const council = parsed2023.tallies.find(
        (t) => t.contestName === `City-County Council, District ${String(dist)}`,
      );
      expect(council?.jurisdictionText).toBe('Marion');
      expect(council?.candidates.filter((c) => c.isWinner === true)).toHaveLength(1);
    }
    expect(parsed2023.tallies.find((t) => t.contestName === 'Mayor Of Evansville')).toBeDefined();
    expect(
      parsed2023.tallies.find((t) => t.contestName === 'North Vernon City Clerk-Treasurer'),
    ).toBeDefined();
    const batesville = parsed2023.tallies.find((t) => t.contestName === 'Batesville City Judge');
    expect(batesville?.jurisdictionText).toBeNull();
    expect(batesville?.candidates.find((c) => c.isWinner === true)?.votes).toBe(250);
    expect(parsed2023.tallies.find((t) => t.contestName === 'Lowell Town Judge')).toBeDefined();
    const berne = parsed2023.tallies.find((t) => t.contestName === 'Mayor Of Berne');
    expect(berne?.candidates.find((c) => c.isWinner === true)?.votes).toBe(0);
    const austin = parsed2023.tallies.find(
      (t) => t.contestName === 'Austin City Common Council, District 3',
    );
    expect(austin?.holdWinner).toBe(true);

    // 2024 General: coroners (including Vermillion bare 'Coroner'), lone-candidate-no-Yes judges
    // promoted, contested no-Yes judge held, and Hammond vote-order contradiction held.
    const zip2024 = packDeflateZip([
      { name: '2024General/settings.json', data: s2024.bytes },
      { name: '2024General/AllOfficeResults.csv', data: csv2024.bytes },
    ]);
    const parsed2024 = await parseInExport(zip2024, IN_2024_GENERAL_DATE);
    expect(parsed2024.settings.certified).toBe(true);
    expect(parsed2024.tallies.find((t) => t.contestName === 'Adams County Coroner')).toBeDefined();
    expect(
      parsed2024.tallies.find((t) => t.contestName === 'Vermillion County Coroner'),
    ).toBeDefined();
    const clark5 = parsed2024.tallies.find((t) =>
      t.contestName.includes('Clark Circuit Court, 4th Judicial Circuit, No. 5'),
    );
    expect(clark5?.holdWinner).toBeUndefined();
    expect(clark5?.candidates.filter((c) => c.isWinner === true)).toHaveLength(1);
    const warrick1 = parsed2024.tallies.find((t) =>
      t.contestName.includes('Warrick Superior Court, No. 1'),
    );
    expect(warrick1?.candidates.filter((c) => c.isWinner === true)).toHaveLength(1);
    const clark4 = parsed2024.tallies.find((t) =>
      t.contestName.includes('Clark Circuit Court, 4th Judicial Circuit, No. 4'),
    );
    expect(clark4?.holdWinner).toBe(true);
    const hammond = parsed2024.tallies.find(
      (t) => t.contestName === 'Hammond School Board, At Large',
    );
    expect(hammond?.holdWinner).toBe(true);
  });

  it('fetches and stores certified 2022/2023/2024 ZIP exports and refuses uncertified 2026 settings', async () => {
    const [s2022, csv2022, s2023, csv2023, s2024, csv2024] = await Promise.all([
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2022-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2022-general-excerpt.csv')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2023-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2023-general-excerpt.csv')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2024-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2024-general-excerpt.csv')),
    ]);
    const uncertified2026 = Buffer.from(
      JSON.stringify({
        Root: { CurrentElection: '11/03/2026', ElectionType: 'G', Certified: 'F' },
      }),
      'utf8',
    );

    const responses = new Map<string, { readonly bytes: Uint8Array; readonly etag?: string }>([
      [IN_2022_GENERAL_SETTINGS_URL, { bytes: s2022.bytes }],
      [IN_2022_GENERAL_CSV_URL, { bytes: csv2022.bytes, etag: '"in-2022"' }],
      [IN_2023_GENERAL_SETTINGS_URL, { bytes: s2023.bytes }],
      [IN_2023_GENERAL_CSV_URL, { bytes: csv2023.bytes, etag: '"in-2023"' }],
      [IN_2024_GENERAL_SETTINGS_URL, { bytes: s2024.bytes }],
      [IN_2024_GENERAL_CSV_URL, { bytes: csv2024.bytes, etag: '"in-2024"' }],
      [IN_LIVE_SETTINGS_URL, { bytes: uncertified2026 }],
    ]);

    const { ctx } = makeTestRunContext(responses);
    expect(await SOURCE.listDates(ctx)).toEqual([
      IN_2022_GENERAL_DATE,
      IN_2023_GENERAL_DATE,
      IN_2024_GENERAL_DATE,
    ]);

    for (const date of [IN_2022_GENERAL_DATE, IN_2023_GENERAL_DATE, IN_2024_GENERAL_DATE]) {
      const stored = await SOURCE.fetchDate(ctx, date, null);
      expect(stored, date).not.toBeNull();
      if (stored === null) throw new Error(`expected stored export for ${date}`);
      const raw = await ctx.bucket.getBytes(stored.objectKey);
      expect(raw, date).not.toBeNull();
      if (raw === null) throw new Error(`expected stored bytes for ${date}`);
      expect(await SOURCE.certifiedStored?.(stored, raw), date).toBe(true);
      const tallies = await SOURCE.parse(raw, date);
      expect(tallies.length, date).toBeGreaterThan(0);
      // Conditional refetch with matching ETag returns null without overwriting.
      expect(await SOURCE.fetchDate(ctx, date, stored)).toBeNull();
    }

    // Uncertified 2026 General (`Certified: "F"` without a post-canvass WriteTime) must NOT be downloaded or stored.
    expect(await SOURCE.fetchDate(ctx, '2026-11-03', null)).toBeNull();
  });

  it('fetches and stores post-canvass Certified=F 2026 General exports for county-declared local winners while keeping state contests gated', async () => {
    const postCanvassSettings = Buffer.from(
      JSON.stringify({
        Root: {
          CurrentElection: '11/03/2026',
          ElectionType: 'G',
          Certified: 'F',
          WriteTime: '2026-12-11T20:03:08.07',
          PolParties: IN_2024_GENERAL_SETTINGS.Root?.PolParties,
        },
      }),
      'utf8',
    );
    const electionNightSettings = Buffer.from(
      JSON.stringify({
        Root: {
          CurrentElection: '11/03/2026',
          ElectionType: 'G',
          Certified: 'F',
          WriteTime: '2026-11-04T02:15:00.00',
          PolParties: IN_2024_GENERAL_SETTINGS.Root?.PolParties,
        },
      }),
      'utf8',
    );
    const csv2026 = Buffer.from(
      [
        'JurisdictionName,ReportingCountyName,Office,OfficeCategory,NameonBallot,PoliticalParty,Winner,NumberofOfficeSeats,TotalVotes',
        'Statewide,Marion,Secretary of State,Secretary of State,Candidate StateA,R,Yes,1,120000',
        'Statewide,Marion,Secretary of State,Secretary of State,Candidate StateB,D,No,1,95000',
        'District 12,Allen,State Senator District 12,State Senator,Candidate SenA,R,Yes,1,32000',
        'Allen,Allen,Judge of the Allen Circuit Court,"Judge, Circuit Court",Candidate JudgeA,R,Yes,1,45000',
        'Allen,Allen,Prosecuting Attorney of Allen County,Prosecuting Attorney,Candidate ProsA,R,Yes,1,44000',
        'Allen,Allen,Allen County Council District 2,County Council Member,Candidate LocalA,R,Yes,1,18400',
        'Allen,Allen,Allen County Council District 2,County Council Member,Candidate LocalB,D,No,1,14200',
        'Wayne Township,Allen,Wayne Township Trustee,Township Trustee,Candidate TwpA,D,Yes,1,9800',
        'Fort Wayne Community Schools,Allen,Fort Wayne Community Schools Board District 2,School Board Member,Candidate SchA,NP,Yes,1,11500',
      ].join('\n'),
      'utf8',
    );

    // Election-night Certified=F (WriteTime before 13-day county canvass window) is still refused.
    const nightRun = makeTestRunContext(
      new Map([
        [IN_LIVE_SETTINGS_URL, { bytes: electionNightSettings }],
        [IN_LIVE_CSV_URL, { bytes: csv2026 }],
      ]),
    );
    expect(await SOURCE.fetchDate(nightRun.ctx, '2026-11-03', null)).toBeNull();

    // Post-canvass Certified=F (WriteTime 2026-12-11) stores the ZIP and emits ONLY local contests.
    const postCanvassRun = makeTestRunContext(
      new Map([
        [IN_LIVE_SETTINGS_URL, { bytes: postCanvassSettings }],
        [IN_LIVE_CSV_URL, { bytes: csv2026, etag: '"in-2026-dec11"' }],
      ]),
    );
    const stored = await SOURCE.fetchDate(postCanvassRun.ctx, '2026-11-03', null);
    expect(stored).not.toBeNull();
    if (stored === null) throw new Error('expected stored export for post-canvass 2026-11-03');
    const raw = await postCanvassRun.ctx.bucket.getBytes(stored.objectKey);
    if (raw === null) throw new Error('expected stored ZIP bytes');

    // certifiedStored stays false while Certified === 'F' so daily checks keep running until 'T'.
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(false);

    const tallies = await SOURCE.parse(raw, '2026-11-03');
    expect(tallies.map((t) => t.contestName)).toEqual([
      'Allen County Council District 2',
      'Fort Wayne Community Schools Board District 2',
      'Wayne Township Trustee',
    ]);
    for (const tally of tallies) {
      expect(tally.certificationNote).toBe(IN_COUNTY_DECLARED_NOTE);
    }
    // State-certified offices (statewide, legislative, judicial, prosecutor) stay strictly excluded.
    expect(
      tallies.some((t) =>
        /secretary of state|state senator|circuit court|prosecuting attorney/iu.test(t.contestName),
      ),
    ).toBe(false);
  });

  it('enforces the statutory term-end guard: no 2022 4-year winner sits actively after 2027-01-01 while 2022 6-year judges, 2023 municipal, and 2024 winners stay seated', async () => {
    const [s2022, csv2022, s2023, csv2023, s2024, csv2024] = await Promise.all([
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2022-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2022-general-excerpt.csv')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2023-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2023-general-excerpt.csv')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2024-general-settings.json')),
      readSavedSample(join(IN_FIXTURES_DIR, 'in-2024-general-excerpt.csv')),
    ]);

    const parsed2022 = await parseInExport(
      packDeflateZip([
        { name: '2022General/settings.json', data: s2022.bytes },
        { name: '2022General/AllOfficeResults.csv', data: csv2022.bytes },
      ]),
      IN_2022_GENERAL_DATE,
    );
    const parsed2023 = await parseInExport(
      packDeflateZip([
        { name: '2023General/settings.json', data: s2023.bytes },
        { name: '2023General/AllOfficeResults.csv', data: csv2023.bytes },
      ]),
      IN_2023_GENERAL_DATE,
    );
    const parsed2024 = await parseInExport(
      packDeflateZip([
        { name: '2024General/settings.json', data: s2024.bytes },
        { name: '2024General/AllOfficeResults.csv', data: csv2024.bytes },
      ]),
      IN_2024_GENERAL_DATE,
    );

    const jan1Rule: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const mkOffice = (slug: string, title: string, officeTypeId: string, termYears: number) =>
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        title,
        jurisdiction_key: 'state:IN',
        district_key: 'tiger:state:18',
        office_type_id: officeTypeId,
        placeholder: false,
        seats: 1,
        body_size: null,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: termYears,
        term_limit_terms: null,
        partisan: true,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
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
      });

    const mkResult = (
      tally: (typeof parsed2022.tallies)[number],
      slug: string,
      date: string,
      url: string,
    ) => {
      const built = tallyToResult({
        tally,
        officeSlug: slug,
        electionDate: date,
        kind: 'general',
        party: null,
        magnitude: 1,
        officeSeats: 1,
        electionKey: null,
        turnoutClass:
          date === IN_2023_GENERAL_DATE
            ? 'odd_year_general'
            : date === IN_2024_GENERAL_DATE
              ? 'presidential_general'
              : 'midterm_general',
        certified: true,
        sourceUrl: url,
        checkedAt: '2026-12-27T14:00:00.000Z',
      });
      if ('skipped' in built) throw new Error(`unexpected skip: ${built.skipped}`);
      return BResultSchema.parse(built);
    };

    const findTally = (
      tallies: readonly (typeof parsed2022.tallies)[number][],
      predicate: (t: (typeof parsed2022.tallies)[number]) => boolean,
      label: string,
    ) => {
      const found = tallies.find(predicate);
      if (found === undefined) throw new Error(`missing expected fixture tally: ${label}`);
      return found;
    };

    const coroner2022 = mkResult(
      findTally(
        parsed2022.tallies,
        (t) => t.contestName === 'Blackford County Coroner',
        'Blackford County Coroner',
      ),
      'in-blackford-county-coroner',
      IN_2022_GENERAL_DATE,
      IN_2022_GENERAL_CSV_URL,
    );
    const judge2022 = mkResult(
      findTally(
        parsed2022.tallies,
        (t) => t.contestName.includes('Bartholomew Circuit Court'),
        'Bartholomew Circuit Court',
      ),
      'in-bartholomew-circuit-court-judge',
      IN_2022_GENERAL_DATE,
      IN_2022_GENERAL_CSV_URL,
    );
    const indyCouncil2023 = mkResult(
      findTally(
        parsed2023.tallies,
        (t) => t.contestName === 'City-County Council, District 14',
        'City-County Council, District 14',
      ),
      'in-indianapolis-city-county-council-district-14',
      IN_2023_GENERAL_DATE,
      IN_2023_GENERAL_CSV_URL,
    );
    const coroner2024 = mkResult(
      findTally(
        parsed2024.tallies,
        (t) => t.contestName === 'Adams County Coroner',
        'Adams County Coroner',
      ),
      'in-adams-county-coroner',
      IN_2024_GENERAL_DATE,
      IN_2024_GENERAL_CSV_URL,
    );
    const judge2024 = mkResult(
      findTally(
        parsed2024.tallies,
        (t) => t.contestName.includes('Bartholomew Superior Court, No. 1'),
        'Bartholomew Superior Court No. 1',
      ),
      'in-bartholomew-superior-court-no-1-judge',
      IN_2024_GENERAL_DATE,
      IN_2024_GENERAL_CSV_URL,
    );

    // Direct seatClaim guard: 2022 4-year office ends 2027-01-01 (active on 2026-12-31, expired on 2027-01-01).
    expect(seatClaim(coroner2022, [coroner2022], jan1Rule, 4, '2026-12-31')).toEqual({
      state: 'seated',
      from: '2023-01-01',
      to: '2027-01-01',
      basis: 'cited_term_start',
    });
    expect(seatClaim(coroner2022, [coroner2022], jan1Rule, 4, '2027-01-01')).toEqual({
      state: 'expired',
    });
    // 2022 6-year Circuit Judge stays seated through 2029-01-01.
    expect(seatClaim(judge2022, [judge2022], jan1Rule, 6, '2027-01-02')).toEqual({
      state: 'seated',
      from: '2023-01-01',
      to: '2029-01-01',
      basis: 'cited_term_start',
    });

    const offices = [
      mkOffice('in-blackford-county-coroner', 'Blackford County Coroner', 'county-row-other', 4),
      mkOffice(
        'in-bartholomew-circuit-court-judge',
        'Judge, Bartholomew Circuit Court',
        'trial-judge',
        6,
      ),
      mkOffice(
        'in-indianapolis-city-county-council-district-14',
        'Indianapolis City-County Council, District 14',
        'city-council',
        4,
      ),
      mkOffice('in-adams-county-coroner', 'Adams County Coroner', 'county-row-other', 4),
      mkOffice(
        'in-bartholomew-superior-court-no-1-judge',
        'Judge, Bartholomew Superior Court No. 1',
        'trial-judge',
        6,
      ),
    ];
    const termStarts = new Map(offices.map((o) => [o.slug, jan1Rule] as const));

    const derived = deriveHolders({
      today: '2027-03-15',
      state: 'IN',
      offices,
      termStarts,
      results: [coroner2022, judge2022, indyCouncil2023, coroner2024, judge2024],
      resultsCheckedAt: '2026-12-27T14:00:00.000Z',
      datasetOf: () => 'in-results',
      holders: [],
      people: new Map(),
    });

    const byOffice = new Map(derived.officeholders.map((h) => [h.office_key, h]));
    // 2022 4-year office is NOT seated after its term expired on 2027-01-01.
    expect(byOffice.has('in-blackford-county-coroner')).toBe(false);
    // 2022 6-year judge, 2023 Indianapolis City-County Council, and 2024 coroner/judge stay seated with exact term_end.
    expect(byOffice.get('in-bartholomew-circuit-court-judge')).toMatchObject({
      since: '2023-01-01',
      term_end: '2029-01-01',
    });
    expect(byOffice.get('in-indianapolis-city-county-council-district-14')).toMatchObject({
      since: '2024-01-01',
      term_end: '2028-01-01',
    });
    expect(byOffice.get('in-adams-county-coroner')).toMatchObject({
      since: '2025-01-01',
      term_end: '2029-01-01',
    });
    expect(byOffice.get('in-bartholomew-superior-court-no-1-judge')).toMatchObject({
      since: '2025-01-01',
      term_end: '2031-01-01',
    });
  });
});
