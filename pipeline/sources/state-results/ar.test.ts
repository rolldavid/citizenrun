import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { loadParties, loadSources } from '../../lib/data-files.ts';
import { normaliseParty } from '../../lib/party.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import {
  AR_CERTIFIED_LABEL,
  AR_PRECINCT_COLUMNS,
  AR_PRECINCT_WORKBOOKS,
  SOURCE,
  SOURCE_IDS,
  parseArRows,
} from './ar.ts';
import { AR_CONTEST_RULES, arContestRuleOf, resolveOffice } from './contest-maps/ar.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/ar');
const WORKBOOK = join(DIR, 'precinct-2024-11-05-cut.xlsx');
const DATE = '2024-11-05';

function bytes(): Uint8Array {
  return new Uint8Array(readFileSync(WORKBOOK));
}

function contest(list: readonly ContestTally[], name: string, place?: string): ContestTally {
  const found = list.find(
    (t) => t.contestName === name && (place === undefined || t.jurisdictionText === place),
  );
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(tally: ContestTally): readonly (readonly [string, number])[] {
  return tally.candidates.map((c) => [c.name, c.votes] as const);
}

describe('ar-results parse', () => {
  it('parses the certified file', async () => {
    const list = await SOURCE.parse(bytes(), DATE);
    // Hand-summed from the saved workbook's `total votes` over the contest's precincts.
    const house = contest(list, 'U.S. Congress District 04');
    expect(votes(house)).toEqual([
      ['Congressman Bruce Westerman', 197046],
      ['Risie Howard', 73207],
    ]);
    expect(house).toMatchObject({
      jurisdictionText: null,
      magnitude: null,
      writeInTotal: 0,
      electionLabel: AR_PRECINCT_WORKBOOKS[DATE]?.linkText,
    });
    const senate = contest(list, 'State Senate District 01');
    expect(votes(senate)).toEqual([
      ['Asher Williams', 6713],
      ['Senator Ben Gilmore', 22933],
    ]);
    expect(senate.candidates.map((c) => c.partyText)).toEqual(['LIB', 'REP']);
    // A county office: its one county is its jurisdiction.
    const clerk = contest(list, 'Circuit Clerk', 'LINCOLN');
    expect(votes(clerk)).toEqual([['Cindy Glover', 3108]]);
    expect(votes(contest(list, 'Justice of the Peace District 3', 'POPE'))).toEqual([
      ['DEM Rollin Wycoff', 245],
      ['REP Tim Whittenburg', 1820],
    ]);
  });

  it('an unknown header fails', () => {
    const rows = readFirstSheetSync(bytes());
    const [header, ...body] = rows;
    expect(header).toEqual(AR_PRECINCT_COLUMNS);
    const renamed = [
      header?.map((cell) => (cell === 'total votes' ? 'Total' : cell)) ?? [],
      ...body,
    ];
    expect(() => parseArRows(renamed, null)).toThrow(ResultsFormatError);
  });

  it('a total that is not the sum of its voting methods fails', () => {
    const [header, first] = readFirstSheetSync(bytes());
    const changed = [...(first ?? [])];
    changed[9] = String(Number(changed[9] ?? '0') + 1);
    expect(() => parseArRows([header ?? [], changed], null)).toThrow(ResultsFormatError);
  });

  it('party labels are known to data/parties.yaml, but for the ones listed', async () => {
    // `D` and `R` (one county's codes for the two major parties) are not aliases in
    // data/parties.yaml, so normaliseParty keeps them as `d` and `r`; they are listed here until the
    // file gains them, and any other unknown label fails.
    const unknownToParties = ['D', 'R'];
    const parties = await loadParties();
    const known = new Set(Object.keys(parties.aliases));
    const labels = new Set(
      (await SOURCE.parse(bytes(), DATE)).flatMap((t) =>
        t.candidates.map((c) => c.partyText ?? ''),
      ),
    );
    const unknown = [...labels].filter((label) => {
      const key = normaliseParty(label, parties);
      return key !== null && !known.has(key);
    });
    expect(unknown.sort()).toEqual(unknownToParties);
  });
});

describe('ar-results source', () => {
  it('lists the 2024 general, the one election the results page links a workbook for', async () => {
    expect(await SOURCE.listDates({} as never)).toEqual(['2024-11-05']);
  });

  it('the certified label sets certified for a past election', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'AR', results_host: true });
    // The label is data/sources.yaml's own, quoted from the authority's page.
    expect(entry?.certified_label).toBe(AR_CERTIFIED_LABEL);
    expect(SOURCE).toMatchObject({
      id: 'ar-results',
      status: 'export',
      certifiedLabel: AR_CERTIFIED_LABEL,
    });
    // Every listed election is older than PIPE-expand's 400-day window on the day the source was
    // recorded, so a labelled export of it is certified (PIPE-results-state rule 3).
    const recorded = Date.parse('2026-12-14T00:00:00Z');
    for (const date of (await SOURCE.listDates({} as never)) ?? []) {
      expect(recorded - Date.parse(`${date}T00:00:00Z`)).toBeGreaterThan(400 * 86_400_000);
      expect(entry?.hosts).toContain(new URL(AR_PRECINCT_WORKBOOKS[date]?.url ?? '').host);
    }
  });
});

// --- the contest map ------------------------------------------------------------------------------

/** A fixture office of the made-up parse context below. */
function office(
  slug: string,
  title: string,
  officeTypeId: string,
  districtKey: string,
  jurisdictionKey = 'state:AR',
): ContestOffice {
  return { slug, title, officeTypeId, districtKey, jurisdictionKey, seats: 1, placeholder: false };
}

/** A made-up parse context: one office per rule (two U.S. Senate classes, told apart by their elections). */
const PARSE: ParseContext = {
  state: 'AR',
  today: '2026-12-14',
  checkedAt: '2026-12-14T00:00:00.000Z',
  jurisdictions: [
    { key: 'census:050001', kind: 'city', name: 'Fayetteville city', parentKey: 'state:AR' },
    {
      key: 'census:050002',
      kind: 'school_district',
      name: 'Fayetteville School District',
      parentKey: 'state:AR',
    },
  ],
  districts: [],
  offices: [
    office('fixture-us-senator-class-2', 'U.S. Senator, Class 2', 'us-senate', 'tiger:state:05'),
    office('fixture-us-senator-class-3', 'U.S. Senator, Class 3', 'us-senate', 'tiger:state:05'),
    office('fixture-us-house-4', 'U.S. Representative, District 4', 'us-house', 'tiger:cd:0504'),
    office(
      'fixture-state-senate-1',
      'State Senator, District 1',
      'state-senate',
      'tiger:sldu:05001',
    ),
    office(
      'fixture-state-house-84',
      'State Representative, District 84',
      'state-house',
      'tiger:sldl:05084',
    ),
    office(
      'fixture-state-treasurer',
      'Treasurer of State of Arkansas',
      'state-treasurer',
      'tiger:state:05',
    ),
    office(
      'fixture-chief-justice',
      'Chief Justice of the Arkansas Supreme Court',
      'state-appellate-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-associate-justice-2',
      'Associate Justice of the Arkansas Supreme Court, Position 2',
      'state-appellate-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-coa-5',
      'Judge of the Arkansas Court of Appeals, District 5',
      'state-appellate-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-pa-8n',
      'Prosecuting Attorney, Eighth Judicial District-North',
      'district-attorney',
      'tiger:state:05',
    ),
    office('fixture-sdj-1', 'State District Judge, District 1', 'trial-judge', 'tiger:state:05'),
    office(
      'fixture-cj-15',
      'Circuit Judge, Fifteenth Judicial Circuit',
      'trial-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-lincoln-circuit-clerk',
      'Lincoln County Circuit Clerk',
      'county-clerk',
      'tiger:county:05079',
      'tiger:county:05079',
    ),
    office(
      'fixture-pope-jp-3',
      'Pope County Justice of the Peace, District 3',
      'county-commission',
      'fixture:pope-jp-3',
      'tiger:county:05115',
    ),
    office(
      'fixture-fayetteville-mayor',
      'Fayetteville city Mayor',
      'mayor',
      'tiger:place:0523290',
      'census:050001',
    ),
    office(
      'fixture-fayetteville-clerk',
      'Fayetteville city City Clerk',
      'city-officer',
      'tiger:place:0523290',
      'census:050001',
    ),
    office(
      'fixture-fayetteville-school',
      'Fayetteville School District Board of Directors',
      'school-board',
      'tiger:unsd:0506150',
      'census:050002',
    ),
  ],
  elections: [
    {
      key: 'fixture-us-senator-class-2|2026-11-03|general|',
      officeSlug: 'fixture-us-senator-class-2',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};

function row(office: string, county: string | null, date = DATE): AllowedFilingRow {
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
    source_url: AR_PRECINCT_WORKBOOKS[DATE]?.url ?? '',
  };
}

/** One case per rule: the contest name as the workbook writes it and the fixture office it places. */
const CASES: readonly {
  rule: string;
  office: string;
  county: string | null;
  date?: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    office: 'U.S. Senate',
    county: null,
    date: '2026-11-03',
    slug: 'fixture-us-senator-class-2',
  },
  {
    rule: 'us-house',
    office: 'U.S. Congress District 04',
    county: null,
    slug: 'fixture-us-house-4',
  },
  {
    rule: 'state-senate',
    office: 'State Senate District 01',
    county: null,
    slug: 'fixture-state-senate-1',
  },
  {
    rule: 'state-house',
    office: 'State Representative District 84',
    county: null,
    slug: 'fixture-state-house-84',
  },
  { rule: 'statewide', office: 'State Treasurer', county: null, slug: 'fixture-state-treasurer' },
  {
    rule: 'supreme-court-chief-justice',
    office: 'State Supreme Court Chief Justice',
    county: null,
    slug: 'fixture-chief-justice',
  },
  {
    rule: 'supreme-court-associate-justice',
    office: 'State Supreme Court Associate Justice Position 2',
    county: null,
    slug: 'fixture-associate-justice-2',
  },
  {
    rule: 'court-of-appeals',
    office: 'Court of Appeals Associate Judge District 5',
    county: null,
    slug: 'fixture-coa-5',
  },
  {
    rule: 'prosecuting-attorney',
    office: 'Prosecuting Attorney, District 8 North',
    county: null,
    slug: 'fixture-pa-8n',
  },
  {
    rule: 'state-district-judge',
    office: 'State District Judge District 01',
    county: null,
    slug: 'fixture-sdj-1',
  },
  {
    rule: 'circuit-judge',
    office: 'Circuit Judge, District 15',
    county: null,
    slug: 'fixture-cj-15',
  },
  {
    rule: 'county-office',
    office: 'Circuit Clerk',
    county: 'LINCOLN',
    slug: 'fixture-lincoln-circuit-clerk',
  },
  {
    rule: 'justice-of-the-peace',
    office: 'Justice of  the Peace District 03',
    county: 'POPE',
    slug: 'fixture-pope-jp-3',
  },
  {
    rule: 'municipal-mayor',
    office: 'Fayetteville Mayor',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-mayor',
  },
  {
    rule: 'municipal-officer',
    office: 'Fayetteville City Clerk',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-clerk',
  },
  {
    rule: 'school-board',
    office: 'Fayetteville School District',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-school',
  },
];

describe('ar contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(AR_CONTEST_RULES.map((r) => r.id));
  });

  it('contest names map to offices', () => {
    for (const c of CASES) {
      expect(arContestRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(resolveOffice(row(c.office, c.county, c.date), PARSE), c.office).toBe(c.slug);
    }
  });

  it('a county office names its county in the contest', () => {
    const parse: ParseContext = {
      ...PARSE,
      offices: [
        office(
          'fixture-ouachita-circuit-clerk',
          'Ouachita County Circuit Clerk',
          'county-clerk',
          'tiger:county:05103',
          'tiger:county:05103',
        ),
      ],
    };
    expect(resolveOffice(row('Ouachita County Circuit Clerk', 'OUACHITA'), parse)).toBe(
      'fixture-ouachita-circuit-clerk',
    );
  });

  it('a contest no rule places, or no single office fits, gets null', () => {
    expect(resolveOffice(row('U.S. President', null), PARSE)).toBeNull();
    expect(resolveOffice(row('CITY MAYOR SPRINGDALE', 'WASHINGTON'), PARSE)).toBeNull();
    // Two Senate classes and no election on the date: neither is picked.
    expect(resolveOffice(row('U.S. Senate', null), PARSE)).toBeNull();
    // A county office without a county.
    expect(resolveOffice(row('Circuit Clerk', null), PARSE)).toBeNull();
  });

  it('places comma-separated JP districts, Chief Justice Position 1, and varied municipal mayor and officer formats', () => {
    expect(resolveOffice(row('Justice of the Peace, District 3', 'POPE'), PARSE)).toBe(
      'fixture-pope-jp-3',
    );
    expect(resolveOffice(row('Justice of the Peace District 3 dist 3', 'POPE'), PARSE)).toBe(
      'fixture-pope-jp-3',
    );
    expect(resolveOffice(row('State Supreme Court Chief Justice Position 1', null), PARSE)).toBe(
      'fixture-chief-justice',
    );
    expect(resolveOffice(row('CITY MAYOR FAYETTEVILLE', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-mayor',
    );
    expect(resolveOffice(row('City of Fayetteville, Mayor', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-mayor',
    );
    expect(resolveOffice(row('Mayor Fayetteville', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-mayor',
    );
    expect(
      resolveOffice(row('Mayor of Fayetteville City of Fayetteville', 'WASHINGTON'), PARSE),
    ).toBe('fixture-fayetteville-mayor');
    expect(resolveOffice(row('City of Fayetteville, City Clerk', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-clerk',
    );
    expect(
      resolveOffice(
        row('CITY CLERK, CITY OF FAYETTEVILLE City of Fayetteville', 'WASHINGTON'),
        PARSE,
      ),
    ).toBe('fixture-fayetteville-clerk');
  });
});
