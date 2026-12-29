import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { idParseContext } from '../../filings/adapters/id-sos/__fixtures__/zz-parse-context.fixtures.ts';
import { loadParties, loadSources } from '../../lib/data-files.ts';
import { normaliseParty } from '../../lib/party.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import {
  ID_RESULTS_CONTEST_RULES,
  extractIdDistrictSeatLabel,
  idResultsRuleOf,
  parseIdRetainMagistrateTitle,
  resolveOffice,
} from './contest-maps/id.ts';
import {
  ID_CERTIFIED_LABEL,
  ID_ELECTION_FILES,
  ID_RAW_GENERAL_COLUMNS,
  SOURCE,
  SOURCE_IDS,
  canvassWorkbooks,
  parseIdRawRows,
} from './id.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/id');

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

const CANVASS_2022 = '2022_General_Canvass-cut.zip';
const RAW_GENERAL_2024 = 'raw_races_general-2024-11-05-cut.xlsx';
const RAW_PRIMARY_2024 = 'raw_races_primary-2024-05-21-cut.xlsx';

function contest(
  list: readonly ContestTally[],
  name: string,
  place: string | null = null,
): ContestTally {
  const found = list.find(
    (t) => t.contestName === name && (place === null || t.jurisdictionText === place),
  );
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(tally: ContestTally): readonly (readonly [string, number, boolean])[] {
  return tally.candidates.map((c) => [c.name, c.votes, c.writeIn] as const);
}

describe('id-results parse', () => {
  it('parses the certified file', async () => {
    // The 2022 canvass: hand-summed over the counties (the statewide workbook) and the precincts
    // (the legislative workbook); each equals the TOTAL line the sheet prints.
    const canvass = await SOURCE.parse(bytes(CANVASS_2022), '2022-11-08');
    expect(canvass.map((t) => t.contestName)).toEqual([
      'GOVERNOR',
      'LEGISLATIVE DIST 1 ST REP A',
      'LEGISLATIVE DIST 1 ST REP B',
      'LEGISLATIVE DIST 1 ST SEN',
      'LEGISLATIVE DIST 2 ST REP A',
      'LEGISLATIVE DIST 2 ST REP B',
      'LEGISLATIVE DIST 2 ST SEN',
      'UNITED STATES REPRESENTATIVE DISTRICT 1',
      'UNITED STATES REPRESENTATIVE DISTRICT 2',
    ]);
    const house = contest(canvass, 'UNITED STATES REPRESENTATIVE DISTRICT 1');
    expect(votes(house)).toEqual([
      ['Darian Drake', 7280, false],
      ['Kaylee Peterson', 82261, false],
      ['Russ Fulcher', 222901, false],
    ]);
    expect(house).toMatchObject({
      jurisdictionText: null,
      partyText: null,
      magnitude: null,
      electionLabel: 'General Election - November 8, 2022',
    });
    // A seat's title written once over its two candidates' columns.
    expect(votes(contest(canvass, 'LEGISLATIVE DIST 2 ST REP A'))).toEqual([
      ['Heather Scott', 16901, false],
      ['Tom Stroschein', 3633, false],
    ]);
    // A named write-in: `(W/I)` after the name.
    expect(votes(contest(canvass, 'LEGISLATIVE DIST 1 ST SEN'))).toEqual([
      ['Scott Herndon', 13064, false],
      ['Steven R Johnson', 9025, true],
    ]);

    // The 2024 raw race workbook: hand-summed over the precinct rows.
    const raw = await SOURCE.parse(bytes(RAW_GENERAL_2024), '2024-11-05');
    expect(votes(contest(raw, 'United States Representative District 1'))).toEqual([
      ['Brendan J. Gomez', 6933, false],
      ['David D Bot', 3, true],
      ['Kaylee Peterson', 118656, false],
      ['Margot Dupre', 7, true],
      ['Matt Loesby', 9594, false],
      ['Russ Fulcher', 331049, false],
    ]);
    // A county office every county elects under one name is one contest per county.
    const sheriffs = raw.filter((t) => t.contestName === 'County Sheriff');
    expect(sheriffs.map((t) => t.jurisdictionText)).toEqual(['Ada County', 'Adams County']);
    expect(votes(contest(raw, 'County Sheriff', 'Ada County'))).toEqual([
      ['Doug Traubel', 54673, false],
      ['Matthew Clifford', 176227, false],
    ]);
  });

  it('a primary contest carries its party', async () => {
    const list = await SOURCE.parse(bytes(RAW_PRIMARY_2024), '2024-05-21');
    expect(contest(list, 'US Representative District 1 - Republican')).toMatchObject({
      partyText: 'Republican',
      electionLabel: 'Primary Election - May 21, 2024',
      candidates: [
        { name: 'Russ Fulcher', partyText: 'Republican', votes: 109057, writeIn: false },
      ],
    });
    // The judicial races held with the primary are no party's.
    expect(
      contest(list, 'Justice of the Supreme Court - To Succeed: G. Richard Bevan').partyText,
    ).toBeNull();
  });

  it('an unknown header fails', () => {
    const [header, ...body] = readFirstSheetSync(bytes(RAW_GENERAL_2024));
    expect(header).toEqual(ID_RAW_GENERAL_COLUMNS);
    const renamed = [header?.map((cell) => (cell === 'Votes' ? 'Total' : cell)) ?? [], ...body];
    expect(() => parseIdRawRows(renamed, null)).toThrow(ResultsFormatError);
  });

  it('a canvass without a workbook the reader knows fails', () => {
    expect(
      canvassWorkbooks([
        'Canvass Complete/22 Primary Legislative - County.xls',
        'Canvass Complete/22 Primary Turnout.xls',
      ]),
    ).toEqual([]);
    expect(
      canvassWorkbooks([
        '2022_General_Canvass/22 General Statewide - County.xlsx',
        '2022_General_Canvass/22 General Statewide - Precinct.xlsx',
        '2022_General_Canvass/22 General Legislative - County.xls',
        '2022_General_Canvass/22 General Legislative - Precinct.xlsx',
      ]),
    ).toEqual([
      '2022_General_Canvass/22 General Legislative - Precinct.xlsx',
      '2022_General_Canvass/22 General Statewide - County.xlsx',
    ]);
    // An empty archive holds no workbook: refused.
    const emptyZip = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);
    return expect(SOURCE.parse(emptyZip, '2022-11-08')).rejects.toThrow(ResultsFormatError);
  });

  it('party labels are known to data/parties.yaml', async () => {
    const parties = await loadParties();
    const known = new Set(Object.keys(parties.aliases));
    const labels = new Set<string>();
    for (const [file, date] of [
      [CANVASS_2022, '2022-11-08'],
      [RAW_GENERAL_2024, '2024-11-05'],
      [RAW_PRIMARY_2024, '2024-05-21'],
    ] as const) {
      for (const tally of await SOURCE.parse(bytes(file), date)) {
        for (const candidate of tally.candidates) labels.add(candidate.partyText ?? '');
      }
    }
    for (const label of labels) {
      const key = normaliseParty(label, parties);
      expect(key === null || known.has(key), label).toBe(true);
    }
  });
});

describe('id-results source', () => {
  it('lists the canvass and raw race files of 2022 and 2024, the 2024 general among them', async () => {
    expect(await SOURCE.listDates({} as never)).toEqual([
      '2022-05-17',
      '2022-11-08',
      '2024-05-21',
      '2024-11-05',
    ]);
  });

  it('the certified label sets certified for a past election', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'ID', results_host: true });
    expect(entry?.certified_label).toBe(ID_CERTIFIED_LABEL);
    expect(SOURCE).toMatchObject({
      id: 'id-results',
      status: 'export',
      certifiedLabel: ID_CERTIFIED_LABEL,
    });
    // Every listed election is older than PIPE-expand's 400-day window on the day the source was
    // recorded, so a labelled export of it is certified (PIPE-results-state rule 3); its file is on a host of the entry.
    const recorded = Date.parse('2026-12-14T00:00:00Z');
    for (const date of (await SOURCE.listDates({} as never)) ?? []) {
      expect(recorded - Date.parse(`${date}T00:00:00Z`)).toBeGreaterThan(400 * 86_400_000);
      expect(entry?.hosts).toContain(new URL(ID_ELECTION_FILES[date]?.url ?? '').host);
    }
  });
});

// --- the contest map ------------------------------------------------------------------------------

function row(office: string, county: string | null = null, date = '2026-05-19'): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: office,
    district_text: null,
    jurisdiction_text: county,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: date,
    source_url: ID_ELECTION_FILES['2024-11-05']?.url ?? '',
  };
}

/** One case per rule: a contest name as a canvass or raw file writes it and the id-sos fixture's slug. */
const CASES: readonly { rule: string; office: string; county?: string; slug: string }[] = [
  { rule: 'us-senate', office: 'UNITED STATES SENATOR', slug: 'id-idaho-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'US Representative District 2 - Republican',
    slug: 'id-idaho-u-s-representative-congressional-district-2',
  },
  {
    rule: 'statewide',
    office: 'SUPERINTENDENT OF PUBLIC INSTRUCTION',
    slug: 'id-idaho-superintendent-of-public-instruction',
  },
  {
    rule: 'state-senate',
    office: 'LEGISLATIVE DIST 16 ST SEN',
    slug: 'id-idaho-state-senate-district-16',
  },
  {
    rule: 'state-house',
    office: 'State Representative District 1 Seat B',
    slug: 'id-idaho-state-representative-district-1-position-b',
  },
  {
    rule: 'supreme-court',
    office: 'Justice of the Supreme Court - To Succeed: G. Richard Bevan',
    slug: 'id-justice-of-the-idaho-supreme-court',
  },
  {
    rule: 'court-of-appeals',
    office: 'Judge of the Court of Appeals - To Succeed: Fixture Judge',
    slug: 'id-judge-of-the-idaho-court-of-appeals',
  },
  {
    rule: 'district-judge',
    office: 'District Judge District 4 - To Succeed: Fixture Judge',
    slug: 'id-idaho-district-judge-fourth-judicial-district',
  },
  {
    rule: 'county-office',
    office: 'County Sheriff',
    county: 'Ada County',
    slug: 'id-ada-county-sheriff',
  },
  {
    rule: 'county-clerk',
    office: 'Clerk of the District Court',
    county: 'Ada County',
    slug: 'id-ada-county-clerk-of-the-district-court',
  },
  {
    rule: 'precinct-committee',
    office: '101 Precinct Committeeman - Republican',
    county: 'Ada County',
    slug: 'id-ada-county-republican-party-precinct-committeeman',
  },
  {
    rule: 'community-college',
    office: 'College of Western Idaho Board of Trustees Zone 1',
    slug: 'id-college-of-western-idaho-board-of-trustees',
  },
  {
    rule: 'highway-district',
    office: 'Ada County Highway District Commissioner District 1',
    slug: 'id-ada-county-highway-district-board-of-commissioners',
  },
];

const EXTRA_CONTEXT_RULES = [
  'magistrate-retention',
  'municipal-mayor',
  'boise-city-council',
  'municipal-council',
  'school-board',
  'special-district',
] as const;

describe('id contest map', () => {
  it('has one case per rule', () => {
    expect(new Set([...CASES.map((c) => c.rule), ...EXTRA_CONTEXT_RULES])).toEqual(
      new Set(ID_RESULTS_CONTEST_RULES.map((r) => r.id)),
    );
  });

  it('contest names map to offices', () => {
    for (const c of CASES) {
      expect(idResultsRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(resolveOffice(row(c.office, c.county ?? null), idParseContext), c.office).toBe(c.slug);
    }
  });

  it('both forms of a legislative seat place it', () => {
    for (const office of [
      'LEGISLATIVE DIST 1 ST REP A',
      'State Representative District 1 Seat A - Democratic',
    ]) {
      expect(resolveOffice(row(office), idParseContext), office).toBe(
        'id-idaho-state-representative-district-1-position-a',
      );
    }
    expect(resolveOffice(row('State Senator District 1'), idParseContext)).toBe(
      'id-idaho-state-senate-district-1',
    );
    // A commissioner district is a seat of the county's one board.
    expect(resolveOffice(row('County Commissioner District 1', 'Ada County'), idParseContext)).toBe(
      'id-ada-county-board-of-county-commissioners',
    );
    // County Clerk alias and archived Senate class fallback.
    expect(resolveOffice(row('County Clerk', 'Ada County'), idParseContext)).toBe(
      'id-ada-county-clerk-of-the-district-court',
    );
    expect(
      resolveOffice(row('UNITED STATES SENATOR', null, '2022-11-08'), {
        ...idParseContext,
        elections: [],
      }),
    ).toBe('id-idaho-u-s-senator-class-3');
  });

  it('a contest no rule places gets null', () => {
    expect(resolveOffice(row('United States President'), idParseContext)).toBeNull();
    expect(resolveOffice(row('SJR 2 CONSTITUTIONAL AMENDMENT'), idParseContext)).toBeNull();
    // A county office without its county.
    expect(resolveOffice(row('County Sheriff'), idParseContext)).toBeNull();
    // Placeholder magistrate judge must not map.
    expect(resolveOffice(row('Magistrate Judge', 'Ada County'), idParseContext)).toBeNull();
  });

  it('places municipal mayors, Boise council, school board zones, special districts, and judicial variants', () => {
    const localContext = {
      ...idParseContext,
      jurisdictions: [
        ...idParseContext.jurisdictions,
        { key: 'census:999001', kind: 'city' as const, name: 'Boise City city', parentKey: null },
        {
          key: 'census:999002',
          kind: 'school_district' as const,
          name: 'West Ada School District 2',
          parentKey: null,
        },
        {
          key: 'census:999003',
          kind: 'special_district' as const,
          name: 'Eagle Fire Protection District',
          parentKey: null,
        },
      ],
      offices: [
        ...idParseContext.offices,
        {
          slug: 'id-boise-mayor',
          title: 'Boise City city Mayor',
          jurisdictionKey: 'census:999001',
          districtKey: 'tiger:place:1608830',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-boise-council-3',
          title: 'Boise City city Council, District 3',
          jurisdictionKey: 'census:999001',
          districtKey: 'parent_fallback:census:999001:district-3',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-west-ada-zone-2',
          title: 'West Ada School District 2 Board of Trustees, Zone 2',
          jurisdictionKey: 'census:999002',
          districtKey: 'parent_fallback:census:999002:zone-2',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-eagle-fire',
          title: 'Eagle Fire Protection District Board of Commissioners',
          jurisdictionKey: 'census:999003',
          districtKey: 'census:999003',
          officeTypeId: 'fire-district-board',
          seats: 3,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('City of Boise City Mayor'), localContext)).toBe('id-boise-mayor');
    expect(resolveOffice(row('Boise City Council District 3'), localContext)).toBe(
      'id-boise-council-3',
    );
    expect(
      resolveOffice(row('West Ada School District Board of Trustees Zone 2'), localContext),
    ).toBe('id-west-ada-zone-2');
    expect(resolveOffice(row('Eagle Fire Protection District Commissioner'), localContext)).toBe(
      'id-eagle-fire',
    );
    expect(
      resolveOffice(row('4th Judicial District Judge - To Succeed: Fixture Judge'), idParseContext),
    ).toBe('id-idaho-district-judge-fourth-judicial-district');
    expect(
      resolveOffice(row('Precinct 104 Committeeman - Democratic', 'Ada County'), idParseContext),
    ).toBe('id-ada-county-democratic-party-precinct-committeeman');
    expect(
      resolveOffice(
        row('County Commissioner District 1 - 2 Year Term - Republican', 'Ada County'),
        idParseContext,
      ),
    ).toBe('id-ada-county-board-of-county-commissioners');
    // Party before term, ordinal judicial district word, Committeeperson, leading party,
    // Prosecutor alias, `Mayor - City of ...`, and `Trustee Zone N - <District>`.
    expect(
      resolveOffice(
        row('County Commissioner District 1 - Republican - 2 Year Term', 'Ada County'),
        idParseContext,
      ),
    ).toBe('id-ada-county-board-of-county-commissioners');
    expect(
      resolveOffice(
        row('Fourth Judicial District Judge - To Succeed: Synthetic Judge'),
        idParseContext,
      ),
    ).toBe('id-idaho-district-judge-fourth-judicial-district');
    expect(
      resolveOffice(
        row('Republican Precinct Committeeperson Pct 104', 'Ada County'),
        idParseContext,
      ),
    ).toBe('id-ada-county-republican-party-precinct-committeeman');
    expect(resolveOffice(row('Mayor - City of Boise City'), localContext)).toBe('id-boise-mayor');
    expect(resolveOffice(row('Trustee Zone 2 - West Ada School District'), localContext)).toBe(
      'id-west-ada-zone-2',
    );
    // Modeled per-district county commissioner seats match directly, including trailing spaces.
    const districtContext = {
      ...idParseContext,
      offices: [
        ...idParseContext.offices.filter(
          (o) => o.slug !== 'id-ada-county-board-of-county-commissioners',
        ),
        {
          slug: 'id-ada-county-commissioner-district-1',
          title: 'Ada County Commissioner, District 1',
          jurisdictionKey: 'census:162014',
          districtKey: 'parent_fallback:census:162014:district-1',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-ada-county-commissioner-district-2',
          title: 'Ada County Commissioner, District 2',
          jurisdictionKey: 'census:162014',
          districtKey: 'parent_fallback:census:162014:district-2',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(
      resolveOffice(
        row('County Commissioner District 1 - 4 Year Term - Republican ', 'Ada County'),
        districtContext,
      ),
    ).toBe('id-ada-county-commissioner-district-1');
    expect(
      resolveOffice(row('County Commissioner District 2 ', 'Ada County'), districtContext),
    ).toBe('id-ada-county-commissioner-district-2');
  });

  it('places 2026 Ada County Highway District, four community colleges (including Bonneville College District), and Bellevue aldermen', () => {
    const extendedContext = {
      ...idParseContext,
      jurisdictions: [
        ...idParseContext.jurisdictions,
        { key: 'census:1606040', kind: 'city' as const, name: 'Bellevue city', parentKey: null },
      ],
      offices: [
        ...idParseContext.offices,
        {
          slug: 'id-college-of-southern-idaho-board-of-trustees',
          title: 'College of Southern Idaho Board of Trustees',
          jurisdictionKey: 'census:1699083',
          districtKey: 'census:1699083',
          officeTypeId: 'community-college-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'id-bellevue-city-council',
          title: 'Bellevue city Council',
          jurisdictionKey: 'census:1606040',
          districtKey: 'tiger:place:1606040',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
      ],
    };

    // Ada County Highway District variants
    for (const achdTitle of [
      'Ada County Highway District Subdistrict 1',
      'Ada County Highway District Commissioner (County Wide) Subdistrict 2',
      'Highway District Commissioner - Ada County Highway District - Subdistrict 1',
    ]) {
      expect(
        resolveOffice(row(achdTitle, 'Ada County', '2026-11-03'), extendedContext),
        achdTitle,
      ).toBe('id-ada-county-highway-district-board-of-commissioners');
    }

    // Community college zones across all four colleges
    expect(
      resolveOffice(
        row('North Idaho College Trustee Zone 1', 'Kootenai County', '2026-11-03'),
        extendedContext,
      ),
    ).toBe('id-north-idaho-college-district-board-of-trustees');
    expect(
      resolveOffice(
        row('Trustee Zone 2 - College of Western Idaho', null, '2026-11-03'),
        extendedContext,
      ),
    ).toBe('id-college-of-western-idaho-board-of-trustees');
    expect(
      resolveOffice(
        row('College of Southern Idaho District Trustee Zone 5', null, '2026-11-03'),
        extendedContext,
      ),
    ).toBe('id-college-of-southern-idaho-board-of-trustees');
    // Bonneville County prints bare `College District 1/3/5` without naming the college
    for (const bonnTitle of ['College District 1', 'College District 3', 'College District 5']) {
      expect(
        resolveOffice(row(bonnTitle, 'Bonneville County', '2026-11-03'), extendedContext),
        bonnTitle,
      ).toBe('id-college-of-eastern-idaho-board-of-trustees');
      // Never map bare `College District N` outside Bonneville County
      expect(resolveOffice(row(bonnTitle, 'Ada County', '2026-11-03'), extendedContext)).toBeNull();
    }

    // Bellevue aldermen
    for (const bellevueTitle of ['Bellevue Alderman', 'City of Bellevue Aldermen']) {
      expect(
        resolveOffice(row(bellevueTitle, 'Blaine County', '2026-11-03'), extendedContext),
        bellevueTitle,
      ).toBe('id-bellevue-city-council');
    }
  });

  it('parses Retain Magistrate titles onto non-placeholder county magistrate offices and extracts district seat labels', () => {
    expect(parseIdRetainMagistrateTitle('Retain Magistrate Jane Doe')).toBe('Jane Doe');
    expect(parseIdRetainMagistrateTitle('Retain Magistrate Judge John A. Smith')).toBe(
      'John A. Smith',
    );
    expect(
      parseIdRetainMagistrateTitle('Shall Magistrate Judge Riley Mercer be retained in office?'),
    ).toBe('Riley Mercer');
    expect(parseIdRetainMagistrateTitle('Ada County Magistrate Retention - Morgan Vance')).toBe(
      'Morgan Vance',
    );
    expect(parseIdRetainMagistrateTitle('County Sheriff')).toBeNull();

    expect(extractIdDistrictSeatLabel('District Judge, District 4, Seat Ada A')).toBe('Seat Ada A');
    expect(extractIdDistrictSeatLabel('4th Judicial District Judge - Seat Canyon B')).toBe(
      'Seat Canyon B',
    );
    expect(extractIdDistrictSeatLabel('District 4 Judge Seat Ada A')).toBe('Seat Ada A');
    expect(
      extractIdDistrictSeatLabel('District Judge District 4 - To Succeed: Fixture Judge'),
    ).toBeNull();

    expect(
      resolveOffice(row('District 4 Judge Seat Ada A', null, '2026-05-19'), idParseContext),
    ).toBe('id-idaho-district-judge-fourth-judicial-district');

    const withLiveMagistrate = {
      ...idParseContext,
      offices: idParseContext.offices.map((o) =>
        o.title === 'Ada County Magistrate Judge' ? { ...o, placeholder: false, seats: 21 } : o,
      ),
    };
    expect(
      resolveOffice(
        row('Retain Magistrate Riley Mercer', 'Ada County', '2026-11-03'),
        withLiveMagistrate,
      ),
    ).toBe('id-ada-county-magistrate-judge');
  });
});
