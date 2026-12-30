import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { coParseContext } from '../../filings/adapters/co-sos/__fixtures__/zz-parse-context.fixtures.ts';
import type { ParseContext } from '../../filings/types.ts';
import { loadParties, loadSources } from '../../lib/data-files.ts';
import { normaliseParty } from '../../lib/party.ts';
import { parseClarityDetailXml } from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import {
  CO_HISTORY_ELECTIONS,
  SOURCE,
  SOURCE_IDS,
  coElections,
  normalizeCoDistrictHeading,
  parseCoFirmAbstractLines,
} from './co.ts';
import { CO_RESULTS_CONTEST_RULES, coResultsRuleOf, resolveOffice } from './contest-maps/co.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsState } from './types.ts';

const ZIP = join(
  import.meta.dirname,
  '../../__fixtures__/state-results/co/detailxml-2024-11-05-cut.zip',
);
const URL_OF = 'https://results.enr.clarityelections.com/CO/122598/367167/reports/detailxml.zip';

/** A fixture state code, outside StateCode (00 section 4.8): the rule, unit and office are made up. */
const ZZ = 'ZZ' as ResultsState;
const SLUG = 'zz-erie-town-council-district-2';
const KEY = 'ZZ|census:900020|city-council|2';
const ELECTION = `${SLUG}|2024-11-05|general|`;

function zzContext(): ParseContext {
  return {
    state: 'ZZ',
    today: '2026-12-06',
    checkedAt: '2026-12-06T00:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [
      {
        slug: SLUG,
        title: 'Erie town Council, District 2',
        jurisdictionKey: 'census:900020',
        districtKey: 'parent_fallback:census:900020:2',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [
      { key: ELECTION, officeSlug: SLUG, date: '2024-11-05', kind: 'general', party: null },
    ],
    tracks: [],
    officeholders: [],
  };
}

const INVENTORY: InventoryResolveContext = {
  rules: [
    {
      state: 'ZZ',
      source: 'co-sos-results',
      office_pattern: '^Town of (?<unit>.+) Council Member - District (?<seat>\\d{1,3})$',
      office_type_id: 'city-council',
      unit_kind: 'city',
      unit_from: 'unit',
      strip_words: ['town'],
      district_from: 'seat',
      title: 'Council',
    },
  ],
  units: [
    {
      key: 'census:900020',
      kind: 'city',
      name: 'Erie town',
      folded: 'erie town',
      countyGeoids: ['99001', '99002'],
      active: true,
    },
  ],
  offices: [
    {
      slug: SLUG,
      identity: `contest:${KEY}`,
      jurisdiction_key: 'census:900020',
      office_type_id: 'city-council',
      district_key: 'parent_fallback:census:900020:2',
    },
  ],
};

function erie(list: readonly ContestTally[]): ContestTally {
  const found = list.find((t) => t.contestName === 'Town of Erie Council Member - District 2');
  if (found === undefined) throw new Error('no Erie contest');
  return found;
}

describe('co-sos-results', () => {
  it('Colorado resolves through the inventory', async () => {
    expect(SOURCE).toMatchObject({
      id: 'co-sos-results',
      state: 'CO',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      certifiedLabel: null,
    });
    const tally = erie(await SOURCE.parse(new Uint8Array(readFileSync(ZIP)), '2024-11-05'));
    expect(
      resolveResultContest(ZZ, tally, '2024-11-05', URL_OF, zzContext(), SOURCE, INVENTORY),
    ).toEqual({ officeSlug: SLUG, kind: 'general', party: null, electionKey: ELECTION });
    // Without the inventory nothing is placed: Colorado has no filing contest map.
    expect(
      resolveResultContest(ZZ, tally, '2024-11-05', URL_OF, zzContext(), SOURCE, null),
    ).toBeNull();
  });

  it('its id is a results host of data/sources.yaml', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'CO', results_host: true });
    expect(entry?.hosts).toContain('results.enr.clarityelections.com');
  });
});

const ZIP_2022 = join(
  import.meta.dirname,
  '../../__fixtures__/state-results/co/detailxml-2022-11-08-cut.zip',
);

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

describe('co-sos-results history', () => {
  it('parses the certified file', async () => {
    const list = await SOURCE.parse(new Uint8Array(readFileSync(ZIP_2022)), '2022-11-08');
    // 9 contests in the fixture plus the split Lieutenant Governor tally from the joint ticket.
    expect(list).toHaveLength(10);
    expect(contest(list, 'Lieutenant Governor').candidates.length).toBeGreaterThan(0);
    // Hand-summed over each choice's votes by county and voting method; each equals its totalVotes.
    const senate = contest(list, 'United States Senator');
    expect(senate.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Brian Peotter', 'LBR', 43534],
      ['Frank Atwood', 'APV', 11354],
      ["Joe O'Dea", 'REP', 1031693],
      ['Michael Bennet', 'DEM', 1397170],
      ['T.J. Cole', 'UNI', 16379],
    ]);
    expect(senate).toMatchObject({
      magnitude: 1,
      electionLabel: '2022 General',
      jurisdictionText: null,
    });
    const house = contest(list, 'State Representative - District 1');
    expect(house.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Guillermo Diaz', 8981],
      ['Javier Mabrey', 17903],
      ['Kyle Furey', 742],
    ]);
    // Every vote of the district is in one county.
    expect(house.jurisdictionText).toBe('Denver');
  });

  it('an unknown header fails', () => {
    const notClarity = new TextEncoder().encode(
      '<?xml version="1.0"?><Results><Contest/></Results>',
    );
    expect(() => parseClarityDetailXml(notClarity, 'statewide', 'co-sos-results')).toThrow(
      ResultsFormatError,
    );
  });

  it('lists the 2018 and 2020 generals beside the listed sites', async () => {
    const [, history2020] = CO_HISTORY_ELECTIONS;
    if (history2020 === undefined) throw new Error('no 2020 history site');
    const listed: readonly ClarityElection[] = [
      {
        state: 'CO',
        county_fips: null,
        election_date: '2022-11-08',
        site_url: 'https://results.enr.clarityelections.com/CO/115903/',
        found_on: 'https://www.mesacounty.us/election-results-past-colorado-elections',
        found_on_read: '2026-12-06',
      },
      // The YAML's own entry for a history site wins.
      { ...history2020, found_on_read: '2026-12-20' },
    ];
    const all = await coElections(() => Promise.resolve(listed));
    expect(all.map((e) => [e.election_date, e.found_on_read])).toEqual([
      ['2022-11-08', '2026-12-06'],
      ['2020-11-03', '2026-12-20'],
      ['2018-11-06', '2026-12-14'],
    ]);
    expect(await SOURCE.listDates({} as never)).toEqual(
      expect.arrayContaining(['2018-11-06', '2020-11-03', '2022-11-08', '2024-11-05']),
    );
  });

  it('reads live Colorado elections.json first and merges it with listed sites without duplicating dates', async () => {
    const body = Buffer.from(
      JSON.stringify([
        { EID: '126999', ED: '11/03/2026', EN: '2026 General Election' },
        { EID: '122598', ED: '11/05/2024', EN: '2024 General Election' },
      ]),
    );
    const cache = new Map<string, Uint8Array>();
    const fakeCtx = {
      today: '2026-12-06',
      now: new Date('2026-12-06T00:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(cache.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          if (req.url === 'https://results.enr.clarityelections.com/CO/elections.json') {
            cache.set('cache/co-elections.json', body);
            return Promise.resolve({
              kind: 'ok' as const,
              finalUrl: req.url,
              status: 200,
              contentType: 'application/json',
              etag: null,
              lastModified: null,
              sha256: '0'.repeat(64),
              bytes: body.byteLength,
              cacheKey: 'cache/co-elections.json',
            });
          }
          return Promise.resolve({
            kind: 'error' as const,
            status: 404,
            reason: 'http_status' as const,
          });
        },
      },
    };
    const merged = await coElections(
      () =>
        Promise.resolve([
          {
            state: 'CO',
            county_fips: null,
            election_date: '2024-11-05',
            site_url: 'https://results.enr.clarityelections.com/CO/122598/',
            found_on: 'https://example.invalid/co',
            found_on_read: '2026-12-01',
          },
        ]),
      fakeCtx as never,
    );
    expect(merged.some((e) => e.election_date === '2026-11-03')).toBe(true);
    expect(merged.filter((e) => e.election_date === '2024-11-05')).toHaveLength(1);
  });

  it('with no certified label a past election stays unofficial', async () => {
    // The Clarity host prints no statewide certified label (data/sources.yaml records none), so
    // PIPE-results-state rule 3 never makes a past Colorado result certified by label.
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry?.certified_label).toBeUndefined();
    expect(SOURCE.certifiedLabel).toBeNull();
  });

  it('party labels are known to data/parties.yaml, but for the ones listed', async () => {
    // The Secretary of State's codes for the American Constitution and Approval Voting parties are
    // not aliases in data/parties.yaml; they are listed here until the file gains them, and any
    // other unknown label fails.
    const unknownToParties = ['ACN', 'APV'];
    const parties = await loadParties();
    const known = new Set(Object.keys(parties.aliases));
    const list = await SOURCE.parse(new Uint8Array(readFileSync(ZIP_2022)), '2022-11-08');
    const labels = new Set(list.flatMap((t) => t.candidates.map((c) => c.partyText ?? '')));
    const unknown = [...labels].filter((label) => {
      const key = normaliseParty(label, parties);
      return key !== null && !known.has(key);
    });
    expect(unknown.sort()).toEqual(unknownToParties);
  });
});

// --- the contest map ------------------------------------------------------------------------------

/** A state board seat the co-sos fixture context lacks, made up for its rule's case. */
const BOARD_SEAT = {
  slug: 'fixture-state-board-of-education-congressional-district-8',
  title: 'Colorado State Board of Education, Congressional District 8',
  jurisdictionKey: 'state:CO',
  districtKey: 'parent_fallback:state:CO:congressional-district-8',
  officeTypeId: 'state-education-board',
  seats: 1,
  placeholder: false,
};
const PARSE: ParseContext = {
  ...coParseContext,
  offices: [...coParseContext.offices, BOARD_SEAT],
};

function row(office: string, date = '2026-11-03'): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: office,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: date,
    source_url: 'https://results.enr.clarityelections.com/CO/115903/316199/reports/detailxml.zip',
  };
}

/** One case per rule: a Clarity contest name and the slug of the co-sos fixture context. */
const CASES: readonly { rule: string; office: string; slug: string }[] = [
  { rule: 'us-senate', office: 'United States Senator', slug: 'co-colorado-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'Representative to the 118th United States Congress - District 5',
    slug: 'co-colorado-u-s-representative-congressional-district-5',
  },
  { rule: 'governor', office: 'Governor/Lieutenant Governor', slug: 'co-governor-of-colorado' },
  { rule: 'statewide', office: 'Secretary of State', slug: 'co-colorado-secretary-of-state' },
  {
    rule: 'state-board-of-education',
    office: 'State Board of Education Member - Congressional District 8',
    slug: BOARD_SEAT.slug,
  },
  {
    rule: 'university-regent',
    office: 'Regent of the University of Colorado - Congressional District 2',
    slug: 'co-regent-of-the-university-of-colorado-congressional-district-2',
  },
  {
    rule: 'state-senate',
    office: 'State Senator - District 35',
    slug: 'co-colorado-state-senate-district-35',
  },
  {
    rule: 'state-house',
    office: 'State Representative - District 38',
    slug: 'co-colorado-state-house-district-38',
  },
  {
    rule: 'rtd-director',
    office: 'Regional Transportation District Director - District B',
    slug: 'co-regional-transportation-district-director-district-b',
  },
];

describe('co contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(CO_RESULTS_CONTEST_RULES.map((r) => r.id));
  });

  it('contest names map to offices', () => {
    for (const c of CASES) {
      expect(coResultsRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(resolveOffice(row(c.office), PARSE), c.office).toBe(c.slug);
    }
    expect(resolveOffice(row('Regent of the University of Colorado - At Large'), PARSE)).toBe(
      'co-regent-of-the-university-of-colorado-at-large',
    );
  });

  it('places archived Senate classes, alternate US House titles, and county row offices', () => {
    const archived: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:08001', name: 'Adams County', kind: 'county', parentKey: 'state:CO' },
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'co-adams-county-sheriff',
          title: 'Adams County Sheriff',
          jurisdictionKey: 'census:08001',
          districtKey: 'tiger:county:08001',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-adams-county-clerk',
          title: 'Adams County Clerk and Recorder',
          jurisdictionKey: 'census:08001',
          districtKey: 'tiger:county:08001',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };
    expect(resolveOffice(row('United States Senator', '2022-11-08'), archived)).toBe(
      'co-colorado-u-s-senator-class-3',
    );
    expect(resolveOffice(row('United States Representative - District 5'), archived)).toBe(
      'co-colorado-u-s-representative-congressional-district-5',
    );
    expect(resolveOffice({ ...row('County Sheriff'), jurisdiction_text: 'Adams' }, archived)).toBe(
      'co-adams-county-sheriff',
    );
    expect(resolveOffice(row('Adams County Clerk and Recorder'), archived)).toBe(
      'co-adams-county-clerk',
    );
    expect(resolveOffice(row('Adams County Clerk & Recorder - Democratic Party'), archived)).toBe(
      'co-adams-county-clerk',
    );
  });

  it('strips Clarity primary party suffixes and resolves District Attorneys, County Commissioners, municipalities, and school boards', () => {
    const extended: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:08001', name: 'Adams County', kind: 'county', parentKey: 'state:CO' },
        { key: 'census:08003', name: 'Alamosa County', kind: 'county', parentKey: 'state:CO' },
        { key: 'census:0820000', name: 'Denver city', kind: 'city', parentKey: 'state:CO' },
        { key: 'census:0804000', name: 'Aurora city', kind: 'city', parentKey: 'state:CO' },
        { key: 'census:08099', name: 'Erie town', kind: 'city', parentKey: 'state:CO' },
        {
          key: 'census:08501',
          name: 'Boulder Valley School District RE-2',
          kind: 'school_district',
          parentKey: 'state:CO',
        },
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'co-da-1',
          title: 'District Attorney, 1st Judicial District',
          jurisdictionKey: 'state:CO',
          districtKey: 'county_union:CO:da-1',
          officeTypeId: 'district-attorney',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-adams-comm-2',
          title: 'Adams County Commissioner, District 2',
          jurisdictionKey: 'census:08001',
          districtKey: 'parent_fallback:census:08001:district-2',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-alamosa-bocc',
          title: 'Alamosa County Board of County Commissioners',
          jurisdictionKey: 'census:08003',
          districtKey: 'tiger:county:08003',
          officeTypeId: 'county-commission',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'co-denver-mayor',
          title: 'Denver city Mayor',
          jurisdictionKey: 'census:0820000',
          districtKey: 'tiger:place:0820000',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-denver-clerk',
          title: 'Denver Clerk and Recorder',
          jurisdictionKey: 'census:0820000',
          districtKey: 'tiger:place:0820000',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-aurora-ward-iii',
          title: 'Aurora city Council, Ward III',
          jurisdictionKey: 'census:0804000',
          districtKey: 'parent_fallback:census:0804000:ward-iii',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-erie-council-2',
          title: 'Erie town Council, District 2',
          jurisdictionKey: 'census:08099',
          districtKey: 'parent_fallback:census:08099:district-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-bvsd-director-a',
          title: 'Boulder Valley School District RE-2 Board of Education, District A',
          jurisdictionKey: 'census:08501',
          districtKey: 'parent_fallback:census:08501:district-a',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };
    // Primary party suffix stripping on statewide, board, DA, and county contests.
    expect(
      resolveOffice(row('United States Senator - Democratic Party', '2022-06-28'), extended),
    ).toBe('co-colorado-u-s-senator-class-3');
    expect(resolveOffice(row('Governor - Republican Party', '2022-06-28'), extended)).toBe(
      'co-governor-of-colorado',
    );
    expect(
      resolveOffice(
        row('Regent of the University of Colorado - At Large - Democratic Party'),
        extended,
      ),
    ).toBe('co-regent-of-the-university-of-colorado-at-large');
    expect(
      resolveOffice(row('District Attorney - 1st Judicial District - Democratic Party'), extended),
    ).toBe('co-da-1');
    expect(resolveOffice(row('District Attorney - Judicial District 1'), extended)).toBe('co-da-1');
    expect(
      resolveOffice(
        {
          ...row('County Commissioner - District 2 - Republican Party'),
          jurisdiction_text: 'Adams',
        },
        extended,
      ),
    ).toBe('co-adams-comm-2');
    expect(
      resolveOffice(
        row('Adams County Commissioner - District 2 - Democratic Party', '2024-06-25'),
        extended,
      ),
    ).toBe('co-adams-comm-2');
    expect(
      resolveOffice(
        { ...row('Alamosa County Commissioner - At Large'), jurisdiction_text: 'Alamosa' },
        extended,
      ),
    ).toBe('co-alamosa-bocc');
    // Districted contest must never fall back to a whole-county board office.
    expect(
      resolveOffice(
        { ...row('County Commissioner - District 1'), jurisdiction_text: 'Alamosa' },
        extended,
      ),
    ).toBeNull();
    // Municipal mayor, clerk, ward/district councils, and school board directors.
    expect(resolveOffice(row('Mayor - City of Denver'), extended)).toBe('co-denver-mayor');
    expect(resolveOffice(row('Denver Clerk and Recorder'), extended)).toBe('co-denver-clerk');
    expect(resolveOffice(row('City of Aurora Council Member - Ward III'), extended)).toBe(
      'co-aurora-ward-iii',
    );
    expect(resolveOffice(row('Town of Erie Council Member - District 2'), extended)).toBe(
      'co-erie-council-2',
    );
    expect(
      resolveOffice(
        row('Boulder Valley School District RE-2 Director - District A', '2025-11-04'),
        extended,
      ),
    ).toBe('co-bvsd-director-a');
  });

  it('a contest no rule rewrites gets null', () => {
    expect(resolveOffice(row('Amendment D (CONSTITUTIONAL)'), PARSE)).toBeNull();
    expect(resolveOffice(row('Town of Erie Council Member - District 2'), PARSE)).toBeNull();
  });

  it('the inventory source falls back to the map for a contest the inventory does not place, a county source does not', async () => {
    const list = await SOURCE.parse(new Uint8Array(readFileSync(ZIP_2022)), '2022-11-08');
    const governor = contest(list, 'Governor/Lieutenant Governor');
    const inventory: InventoryResolveContext = { ...INVENTORY, rules: [] };
    const placed = resolveResultContest(
      'CO',
      governor,
      '2022-11-08',
      URL_OF,
      PARSE,
      SOURCE,
      inventory,
    );
    expect(placed?.officeSlug).toBe('co-governor-of-colorado');
    // A county site's export holds its county's votes only: the map is not read for it.
    expect(
      resolveResultContest(
        'CO',
        governor,
        '2022-11-08',
        URL_OF,
        PARSE,
        { ...SOURCE, id: 'clarity-enr', severalPerDate: true },
        inventory,
      ),
    ).toBeNull();
  });

  it('sums multi-county Colorado school boards and 3-county Confluence Early Childhood Development Service District before ranking winners', () => {
    const adamsChild = {
      stored: {
        date: '2025-11-04',
        objectKey: 'co-sos-results/2025-11-04/county-adams-124412-summary.json',
        url: 'https://results.enr.clarityelections.com/CO/Adams/124412/367255/json/en/summary.json',
        sha256: '1'.repeat(64),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-29T00:00:00.000Z',
      },
      tallies: [
        {
          contestName: 'Adams 12 Five Star School District Director - District 3',
          districtText: null,
          jurisdictionText: 'Adams',
          partyText: null,
          electionLabel: '2025 Coordinated',
          magnitude: 1,
          candidates: [
            { name: 'Jordan Sample', partyText: null, votes: 4200, writeIn: false },
            { name: 'Taylor Sample', partyText: null, votes: 3800, writeIn: false },
          ],
          writeInTotal: 10,
        },
        {
          contestName: 'Confluence Early Childhood Development Service District Board of Directors',
          districtText: null,
          jurisdictionText: 'Adams',
          partyText: null,
          electionLabel: '2025 Coordinated',
          magnitude: 5,
          candidates: [
            { name: 'Avery Sample', partyText: null, votes: 1100, writeIn: false },
            { name: 'Blake Sample', partyText: null, votes: 900, writeIn: false },
          ],
          writeInTotal: 5,
        },
      ],
      certifiedStated: false,
    };
    const broomfieldChild = {
      stored: {
        date: '2025-11-04',
        objectKey: 'co-sos-results/2025-11-04/county-broomfield-124418-summary.json',
        url: 'https://results.enr.clarityelections.com/CO/Broomfield/124418/367200/json/en/summary.json',
        sha256: '2'.repeat(64),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-29T00:00:00.000Z',
      },
      tallies: [
        // Differing county spelling for the same district/seat; Taylor overtakes Jordan once summed!
        {
          contestName: 'Adams 12 Five Star Schools School Director - District 3',
          districtText: null,
          jurisdictionText: 'Broomfield',
          partyText: null,
          electionLabel: '2025 Coordinated',
          magnitude: 1,
          candidates: [
            { name: 'Jordan Sample', partyText: null, votes: 1100, writeIn: false },
            { name: 'Taylor Sample', partyText: null, votes: 2400, writeIn: false },
          ],
          writeInTotal: 4,
        },
        {
          contestName: 'Confluence Early Childhood Development Service District Board of Directors',
          districtText: null,
          jurisdictionText: 'Broomfield',
          partyText: null,
          electionLabel: '2025 Coordinated',
          magnitude: 5,
          candidates: [
            { name: 'Avery Sample', partyText: null, votes: 800, writeIn: false },
            { name: 'Blake Sample', partyText: null, votes: 1400, writeIn: false },
          ],
          writeInTotal: 3,
        },
      ],
      certifiedStated: false,
    };
    const thirdCountyChild = {
      stored: {
        date: '2025-11-04',
        objectKey: 'co-sos-results/2025-11-04/county-weld-124460-summary.json',
        url: 'https://results.enr.clarityelections.com/CO/Weld/124460/367201/json/en/summary.json',
        sha256: '3'.repeat(64),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-29T00:00:00.000Z',
      },
      tallies: [
        {
          contestName: 'Confluence Early Childhood Development Special District Director',
          districtText: null,
          jurisdictionText: 'Weld',
          partyText: null,
          electionLabel: '2025 Coordinated',
          magnitude: 5,
          candidates: [
            { name: 'Avery Sample', partyText: null, votes: 600, writeIn: false },
            { name: 'Blake Sample', partyText: null, votes: 700, writeIn: false },
          ],
          writeInTotal: 2,
        },
      ],
      certifiedStated: false,
    };

    const aggregated = SOURCE.aggregateDateExports?.([
      adamsChild,
      broomfieldChild,
      thirdCountyChild,
    ]);
    const allTallies = (aggregated ?? []).flatMap((item) => item.tallies);
    expect(allTallies).toHaveLength(2);

    const adams12 = allTallies.find((t) => t.contestName.includes('Adams 12'));
    expect(adams12?.jurisdictionText).toBeNull();
    expect(adams12?.writeInTotal).toBe(14);
    expect(adams12?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jordan Sample', 5300],
      ['Taylor Sample', 6200],
    ]);

    const confluence = allTallies.find((t) => t.contestName.includes('Confluence'));
    expect(confluence?.jurisdictionText).toBeNull();
    expect(confluence?.magnitude).toBe(5);
    expect(confluence?.writeInTotal).toBe(10);
    expect(confluence?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Avery Sample', 2500],
      ['Blake Sample', 3000],
    ]);
  });

  it('parses combined Colorado management-firm Judges Abstracts: splits districts, fixes OCR No. S/l, drops ineligible candidates, and holds contested groups', () => {
    expect(normalizeCoDistrictHeading('Stonebridge Metropolitan District No. S')).toBe(
      'Stonebridge Metropolitan District No. 5',
    );
    expect(normalizeCoDistrictHeading('Denmore Metropolitan District No. l')).toBe(
      'Denmore Metropolitan District No. 1',
    );

    const parsed = parseCoFirmAbstractLines(
      [
        "ELECTION JUDGES' ABSTRACT OF VOTES",
        'Stonebridge Metropolitan District No. S',
        'Three (3) Directors to serve a 4-year term until May 2029',
        'Avery Mercer 14',
        'Jordan Ellis 12',
        'Morgan Vance 11',
        'Denmore Metropolitan District No. l',
        'Two (2) Directors to serve a 2-year term until May 2027',
        'Quinn Harrow 8',
        'Rowan Pell - Candidate no longer eligible. Any votes cast were not counted.',
        'Gunnison Rising Metropolitan District No. 5',
        'One (1) Director to serve a 4-year term until May 2029',
        'Taylor Brooks 22',
        'Casey Lindqvist 19',
      ],
      { electionDate: '2025-05-06' },
    );

    expect(parsed.groups).toHaveLength(3);
    expect(parsed.skippedIneligible).toEqual(['Rowan Pell']);
    expect(parsed.contestedHeld).toHaveLength(1);
    expect(parsed.contestedHeld[0]?.districtName).toBe(
      'Gunnison Rising Metropolitan District No. 5',
    );

    expect(parsed.tallies).toHaveLength(2);
    const stonebridge = parsed.tallies.find(
      (t) => t.districtText === 'Stonebridge Metropolitan District No. 5',
    );
    expect(stonebridge?.candidates.map((c) => c.name)).toEqual([
      'Avery Mercer',
      'Jordan Ellis',
      'Morgan Vance',
    ]);
    const denmore = parsed.tallies.find(
      (t) => t.districtText === 'Denmore Metropolitan District No. 1',
    );
    expect(denmore?.candidates.map((c) => c.name)).toEqual(['Quinn Harrow']);
  });
});
