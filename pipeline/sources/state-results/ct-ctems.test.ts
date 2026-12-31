import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { tallyToResult } from './aggregate.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext, ResultContestSource } from './contest.ts';
import {
  extractCtemsTownBallotLines,
  isCtemsOfficial,
  parseCtemsElections,
  parseCtemsPayload,
  parseCtemsVersion,
  sanitizeCtemsElectionData,
  sanitizeCtemsLookup,
} from './ct-ctems.ts';

function toBytes(value: unknown): Uint8Array {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

const SAMPLE_RAW_LOOKUP = {
  election: {
    ID: '108',
    NM: '11/03/2026 -- November 2026 State Election',
    DT: '11/03/2026',
    ET: 'G',
    EC: 'SE',
    P: '',
    DNM: '2026 General Election',
  },
  townIds: {
    '75': 'Lyme',
    '163': 'Windham',
  },
  officeList: [
    {
      '19663': {
        ID: '19663',
        NM: 'Governor and Lieutenant Governor',
        OT: 'SW',
        OO: '1',
        DT: '',
        D: '0',
      },
    },
    {
      '19666': {
        ID: '19666',
        NM: 'Representative in Congress 1',
        OT: 'C',
        OO: '2',
        DT: 'Connecticut 01',
        D: '1',
      },
    },
    {
      '19825': {
        ID: '19825',
        NM: 'State Senator 1',
        OT: 'S',
        OO: '7',
        DT: 'Connecticut 01',
        D: '1',
      },
    },
    {
      '19674': {
        ID: '19674',
        NM: 'State Representative 1',
        OT: 'A',
        OO: '43',
        DT: 'Connecticut 01',
        D: '1',
      },
    },
    {
      '19864': {
        ID: '19864',
        NM: 'Judge of Probate 03',
        OT: 'PD',
        OO: '200',
        DT: 'Connecticut 03',
        D: '3',
      },
    },
    {
      '19934': {
        ID: '19934',
        NM: 'Registrar of Voters',
        OT: 'SM',
        OO: '252',
        DT: '',
        D: '0',
      },
    },
  ],
  partyIds: {
    '1': { CD: 'D', NM: 'Democratic Party', P: '250' },
    '2': { CD: 'R', NM: 'Republican Party', P: '251' },
    '3': { CD: 'WF', NM: 'Working Families Party', P: '252' },
    '4': { CD: 'IND', NM: 'Independent Party', P: '253' },
    '5': { CD: 'G', NM: 'Green Party', P: '254' },
    '1026': { CD: 'WI', NM: 'Write In', P: '274' },
  },
  candidateIds: {
    '101': {
      NM: 'Fixture Alpha',
      FN: 'Fixture',
      LN: 'Alpha',
      MN: '',
      P: '1',
      AD: '123 Private Street, Fixturetown, CT 06000',
      CO: '0',
    },
    '102': {
      NM: 'Fixture Alpha',
      FN: 'Fixture',
      LN: 'Alpha',
      MN: '',
      P: '3',
      AD: '123 Private Street, Fixturetown, CT 06000',
      CO: '0',
    },
    '103': {
      NM: 'Fixture Beta',
      FN: 'Fixture',
      LN: 'Beta',
      MN: '',
      P: '2',
      AD: '456 Private Lane, Fixturetown, CT 06001',
      CO: '0',
    },
    '104': {
      NM: 'Fixture Writein',
      FN: 'Fixture',
      LN: 'Writein',
      MN: '',
      P: '1026',
      AD: '789 Private Road, Fixturetown, CT 06002',
      CO: '0',
    },
    '201': {
      NM: 'Fixture Registrar Dem',
      P: '1',
      AD: '10 Home Ave, Lyme, CT 06371',
    },
    '202': {
      NM: 'Fixture Registrar Rep',
      P: '2',
      AD: '20 Home Ave, Lyme, CT 06371',
    },
    '203': {
      NM: 'Fixture Registrar Rep',
      P: '4',
      AD: '20 Home Ave, Lyme, CT 06371',
    },
  },
};

const SAMPLE_RAW_ELECTION_DATA = {
  reports: { IR: 'True', IO: 'True' },
  townStatus: {
    '75': { TS: '( Official Results )', PR: '1 of 1 (100.00%)' },
    '163': { TS: '( Official Results )', PR: '4 of 4 (100.00%)' },
  },
  townVotes: {
    '75': {
      '19934': [{ '201': { V: '600' } }, { '202': { V: '500' } }, { '203': { V: '40' } }],
    },
  },
  stateVotes: {
    '19663': [
      { '101': { V: '742,430' } },
      { '102': { V: '29,820' } },
      { '103': { V: '496,466' } },
      { '104': { V: '28' } },
    ],
    '19666': [{ '101': { V: '120,000' } }, { '103': { V: '80,000' } }],
    '19825': [{ '101': { V: '25,000' } }, { '103': { V: '15,000' } }],
    '19674': [{ '101': { V: '5,000' } }, { '103': { V: '3,000' } }],
    '19864': [{ '101': { V: '12,000' } }, { '103': { V: '9,000' } }],
    '19934': [{ '201': { V: '600' } }, { '202': { V: '500' } }, { '203': { V: '40' } }],
  },
};

describe('CTEMS public results parser', () => {
  it('parses Elections.json dates and Version.json strings', () => {
    const elections = parseCtemsElections(
      toBytes([
        { ID: '108', Name: '11/03/2026 -- November 2026 State Election', DefaultElection: 'Y' },
        { ID: '111', Name: '08/11/2026 -- Democratic Primary', DefaultElection: 'N' },
      ]),
    );
    expect(elections).toEqual([
      { id: '111', date: '2026-08-11', label: 'Democratic Primary' },
      { id: '108', date: '2026-11-03', label: 'November 2026 State Election' },
    ]);
    expect(parseCtemsVersion(toBytes({ Version: 62835 }))).toBe('62835');
  });

  it('strips candidate home addresses (AD) and unused personal fields during sanitization', () => {
    const sanitized = sanitizeCtemsLookup(SAMPLE_RAW_LOOKUP);
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain('Private Street');
    expect(serialized).not.toContain('Home Ave');
    expect(serialized).not.toContain('"AD"');
    expect(sanitized.candidateIds['101']).toEqual({ NM: 'Fixture Alpha', P: '1' });
  });

  it('sums cross-endorsed candidates across party lines, keeps primary party, and resolves all CTEMS office types', () => {
    const bundle = {
      format: 'ctems-sanitized-v1',
      elections: [
        {
          electionId: '108',
          version: '62835',
          lookup: sanitizeCtemsLookup(SAMPLE_RAW_LOOKUP),
          electionData: sanitizeCtemsElectionData(SAMPLE_RAW_ELECTION_DATA),
        },
      ],
    };
    const bytes = toBytes(bundle);
    expect(isCtemsOfficial(bytes)).toBe(true);

    const tallies = parseCtemsPayload(bytes);
    expect(tallies).toHaveLength(6);

    const gov = tallies.find((t) => t.contestName === 'Governor and Lieutenant Governor');
    expect(gov?.candidates).toEqual([
      {
        name: 'Fixture Alpha',
        partyText: 'Democratic Party',
        votes: 772250,
        writeIn: false,
        ballotLines: [
          {
            candidateId: '101',
            partyCode: 'D',
            partyName: 'Democratic Party',
            votes: 742430,
            writeIn: false,
          },
          {
            candidateId: '102',
            partyCode: 'WF',
            partyName: 'Working Families Party',
            votes: 29820,
            writeIn: false,
          },
        ],
      },
      {
        name: 'Fixture Beta',
        partyText: 'Republican Party',
        votes: 496466,
        writeIn: false,
        ballotLines: [
          {
            candidateId: '103',
            partyCode: 'R',
            partyName: 'Republican Party',
            votes: 496466,
            writeIn: false,
          },
        ],
      },
      {
        name: 'Fixture Writein',
        partyText: null,
        votes: 28,
        writeIn: true,
        ballotLines: [
          {
            candidateId: '104',
            partyCode: 'WI',
            partyName: 'Write In',
            votes: 28,
            writeIn: true,
          },
        ],
      },
    ]);

    const reg = tallies.find((t) => t.contestName === 'Registrar of Voters');
    expect(reg).toMatchObject({
      contestName: 'Registrar of Voters',
      jurisdictionText: 'Lyme',
      districtText: 'Lyme',
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(reg?.candidates).toEqual([
      {
        name: 'Fixture Registrar Dem',
        partyText: 'Democratic Party',
        votes: 600,
        writeIn: false,
        ballotLines: [
          {
            candidateId: '201',
            partyCode: 'D',
            partyName: 'Democratic Party',
            votes: 600,
            writeIn: false,
          },
        ],
      },
      {
        name: 'Fixture Registrar Rep',
        partyText: 'Republican Party',
        votes: 540,
        writeIn: false,
        ballotLines: [
          {
            candidateId: '202',
            partyCode: 'R',
            partyName: 'Republican Party',
            votes: 500,
            writeIn: false,
          },
          {
            candidateId: '203',
            partyCode: 'IND',
            partyName: 'Independent Party',
            votes: 40,
            writeIn: false,
          },
        ],
      },
    ]);

    const parseCtx: ParseContext = {
      state: 'CT',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [
        { key: 'census:090075', kind: 'township', name: 'Lyme town', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'ct-governor',
          title: 'Governor of Connecticut',
          jurisdictionKey: 'state:CT',
          districtKey: 'tiger:state:09',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-us-house-1',
          title: 'U.S. Representative, Congressional District 1',
          jurisdictionKey: 'state:CT',
          districtKey: 'tiger:cd:0901',
          officeTypeId: 'us-house',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-state-senate-1',
          title: 'State Senator, District 1',
          jurisdictionKey: 'state:CT',
          districtKey: 'tiger:sldu:09001',
          officeTypeId: 'state-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-state-house-1',
          title: 'State Representative, District 1',
          jurisdictionKey: 'state:CT',
          districtKey: 'tiger:sldl:09001',
          officeTypeId: 'state-house',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-probate-3',
          title: 'Judge of probate, Tobacco Valley Probate District',
          jurisdictionKey: 'state:CT',
          districtKey: 'tiger:state:09',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-registrar-of-voters-lyme-town',
          title: 'Registrar of voters, Lyme town',
          jurisdictionKey: 'census:090075',
          districtKey: 'census:090075',
          officeTypeId: 'township-officer',
          seats: 2,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const source: ResultContestSource = { id: 'ct-ctems-results', resolver: 'inventory' };
    const emptyInv: InventoryResolveContext = { rules: [], units: [], offices: [] };
    const slugs = tallies
      .map((t) =>
        resolveResultContest(
          'CT',
          t,
          '2026-11-03',
          'https://ctemspublic.tgstg.net/',
          parseCtx,
          source,
          emptyInv,
        ),
      )
      .map((r) => r?.officeSlug);
    expect(slugs.sort()).toEqual([
      'ct-governor',
      'ct-probate-3',
      'ct-registrar-of-voters-lyme-town',
      'ct-state-house-1',
      'ct-state-senate-1',
      'ct-us-house-1',
    ]);
  });

  it('returns false for isCtemsOfficial when IO is false or any town is unofficial', () => {
    const unofficialIo = toBytes({
      format: 'ctems-sanitized-v1',
      elections: [
        {
          electionId: '108',
          version: '1',
          lookup: sanitizeCtemsLookup(SAMPLE_RAW_LOOKUP),
          electionData: sanitizeCtemsElectionData({
            ...SAMPLE_RAW_ELECTION_DATA,
            reports: { IR: 'True', IO: 'False' },
          }),
        },
      ],
    });
    expect(isCtemsOfficial(unofficialIo)).toBe(false);

    const unofficialTown = toBytes({
      format: 'ctems-sanitized-v1',
      elections: [
        {
          electionId: '108',
          version: '1',
          lookup: sanitizeCtemsLookup(SAMPLE_RAW_LOOKUP),
          electionData: sanitizeCtemsElectionData({
            ...SAMPLE_RAW_ELECTION_DATA,
            townStatus: {
              '75': { TS: '( Official Results )' },
              '163': { TS: '( Unofficial Results )' },
            },
          }),
        },
      ],
    });
    expect(isCtemsOfficial(unofficialTown)).toBe(false);
  });

  it('enforces Connecticut Registrar of Voters minority representation (CGS 9-190) for 3-candidate contests', () => {
    const baseInput = {
      officeSlug: 'ct-registrar-of-voters-windham-town',
      electionDate: '2026-11-03',
      kind: 'general' as const,
      party: null,
      magnitude: 2,
      electionKey: null,
      turnoutClass: 'midterm_general' as const,
      certified: true,
      sourceUrl: 'https://ctemspublic.tgstg.net/ng-app/data/election/108/Version.json',
      checkedAt: '2026-12-26T00:00:00.000Z',
    };

    // Standard 3-candidate race (D, R, Green): D and R win.
    const standard = tallyToResult({
      ...baseInput,
      tally: {
        contestName: 'Registrar of Voters',
        jurisdictionText: 'Windham',
        districtText: 'Windham',
        partyText: null,
        electionLabel: 'General',
        magnitude: 2,
        candidates: [
          { name: 'Candidate D', partyText: 'Democratic Party', votes: 3458, writeIn: false },
          { name: 'Candidate R', partyText: 'Republican Party', votes: 1723, writeIn: false },
          { name: 'Candidate G', partyText: 'Green Party', votes: 303, writeIn: false },
        ],
        writeInTotal: 0,
      },
    });
    expect('skipped' in standard).toBe(false);
    if (!('skipped' in standard)) {
      expect((standard.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Candidate D',
        'Candidate R',
      ]);
    }

    // Two same-party top finishers plus an opposing-party third: cannot elect two of the same party.
    const samePartyTopTwo = tallyToResult({
      ...baseInput,
      tally: {
        contestName: 'Registrar of Voters',
        jurisdictionText: 'Windham',
        districtText: 'Windham',
        partyText: null,
        electionLabel: 'General',
        magnitude: 2,
        candidates: [
          { name: 'Candidate D1', partyText: 'Democratic Party', votes: 3000, writeIn: false },
          { name: 'Candidate D2', partyText: 'Democratic Party', votes: 2000, writeIn: false },
          { name: 'Candidate R', partyText: 'Republican Party', votes: 1500, writeIn: false },
        ],
        writeInTotal: 0,
      },
    });
    expect('skipped' in samePartyTopTwo).toBe(false);
    if (!('skipped' in samePartyTopTwo)) {
      expect((samePartyTopTwo.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual(
        ['Candidate D1', 'Candidate R'],
      );
    }

    // Minor-party candidate outpolls a major-party candidate: each major party retains a registrar.
    const minorSecond = tallyToResult({
      ...baseInput,
      tally: {
        contestName: 'Registrar of Voters',
        jurisdictionText: 'Windham',
        districtText: 'Windham',
        partyText: null,
        electionLabel: 'General',
        magnitude: 2,
        candidates: [
          { name: 'Candidate D', partyText: 'Democratic Party', votes: 3000, writeIn: false },
          { name: 'Candidate G', partyText: 'Green Party', votes: 2000, writeIn: false },
          { name: 'Candidate R', partyText: 'Republican Party', votes: 1500, writeIn: false },
        ],
        writeInTotal: 0,
      },
    });
    expect('skipped' in minorSecond).toBe(false);
    if (!('skipped' in minorSecond)) {
      expect((minorSecond.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Candidate D',
        'Candidate G',
        'Candidate R',
      ]);
    }
  });

  it('preserves raw CTEMS publisher ballot lines before fusion consolidation and extracts town ballot lines', () => {
    const sanitizedLookup = sanitizeCtemsLookup(SAMPLE_RAW_LOOKUP);
    const sanitizedData = sanitizeCtemsElectionData(SAMPLE_RAW_ELECTION_DATA);
    const tallies = parseCtemsPayload(
      toBytes({
        electionId: '108',
        version: '62835',
        lookup: sanitizedLookup,
        electionData: sanitizedData,
      }),
    );
    const gov = tallies.find((t) => t.contestName === 'Governor and Lieutenant Governor');
    const alpha = gov?.candidates.find((c) => c.name === 'Fixture Alpha');
    // Fusion total remains unchanged (742,430 + 29,820 = 772,250) while both publisher lines survive.
    expect(alpha?.votes).toBe(772250);
    expect(alpha?.ballotLines).toEqual([
      {
        candidateId: '101',
        partyCode: 'D',
        partyName: 'Democratic Party',
        votes: 742430,
        writeIn: false,
      },
      {
        candidateId: '102',
        partyCode: 'WF',
        partyName: 'Working Families Party',
        votes: 29820,
        writeIn: false,
      },
    ]);

    const townExtracted = extractCtemsTownBallotLines({
      lookup: sanitizedLookup,
      electionData: sanitizedData,
    });
    expect(townExtracted.lines).toHaveLength(3);
    const mixedRep = townExtracted.keys.find((k) => k.normalizedName === 'fixture registrar rep');
    expect(mixedRep?.isMixedNamedParties).toBe(true);
    expect(mixedRep?.namedPartyCodes).toEqual(['IND', 'R']);
    expect(mixedRep?.totalVotes).toBe(540);
    expect(mixedRep?.ballotLines).toHaveLength(2);
  });
});
