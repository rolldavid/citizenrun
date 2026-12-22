import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SOURCE as caSource } from '../ca.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './ca.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-1/ca');
const URL_OF = 'https://elections.cdn.sos.ca.gov/sov/2024-general/sov/csv-all-candidates.xlsx';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ca-us-senator-class-1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-us-senator-class-3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-us-house-3',
    title: 'U.S. Representative, Congressional District 3',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:cd:0603',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-us-house-6',
    title: 'U.S. Representative, Congressional District 6',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:cd:0606',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-state-senate-3',
    title: 'State Senator, District 3',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:sldu:06003',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-assembly-1',
    title: 'Member of the Assembly, District 1',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:sldl:06001',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-assembly-6',
    title: 'Member of the Assembly, District 6',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:sldl:06006',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-governor',
    title: 'Governor',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-controller',
    title: 'Controller',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'CA',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('California Statement of Vote results contest map', () => {
  it('places measured 2024 general and top-two primary legislative and congressional contests', async () => {
    const general = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-all-candidates-2024-11-05-cut.xlsx'))),
      '2024-11-05',
    );
    const resolve = (name: string, list = general, date = '2024-11-05') => {
      const tally = list.find((t) => t.contestName === name);
      if (tally === undefined) throw new Error(`missing tally ${name}`);
      return resolveResultContest('CA', tally, date, URL_OF, PARSE, caSource, EMPTY_INVENTORY);
    };

    expect(resolve('United States Representative District 3')).toEqual({
      officeSlug: 'ca-us-house-3',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('United States Representative District 6')).toEqual({
      officeSlug: 'ca-us-house-6',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('State Senate District 3')).toEqual({
      officeSlug: 'ca-state-senate-3',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('State Assembly Member District 1')).toEqual({
      officeSlug: 'ca-assembly-1',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    // President and partial/unexpired or numbered US Senate headings are left unplaced.
    expect(resolve('President')).toBeNull();
    expect(resolve('US Senate - 2')).toBeNull();
    expect(resolve('US Senate - 3 Partial/Unexpired Term')).toBeNull();

    const primary = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-all-candidates-updated-2024-03-05-cut.xlsx'))),
      '2024-03-05',
    );
    expect(resolve('State Assembly Member District 1', primary, '2024-03-05')).toEqual({
      officeSlug: 'ca-assembly-1',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
    expect(resolve('United States Representative District 3', primary, '2024-03-05')).toEqual({
      officeSlug: 'ca-us-house-3',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
    expect(resolve('President Democratic', primary, '2024-03-05')).toBeNull();
  });

  it('refuses recall ballots, pre-2022 districted contests, and county sites', async () => {
    const recall = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-candidates-2021-09-14-cut.csv'))),
      '2021-09-14',
    );
    for (const tally of recall) {
      expect(
        resolveResultContest('CA', tally, '2021-09-14', URL_OF, PARSE, caSource, EMPTY_INVENTORY),
      ).toBeNull();
    }
    const baseRow = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'State Assembly Member District 1',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2020-11-03',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBeNull();
    expect(resolveOffice({ ...baseRow, office_text: 'Controller' }, PARSE)).toBe('ca-controller');
    expect(
      resolveOffice(
        { ...baseRow, office_text: 'United States Senator', election_date: '2024-11-05' },
        PARSE,
      ),
    ).toBe('ca-us-senator-class-1');
    // A county site (severalPerDate: true) never falls through to the statewide contest map.
    const general = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-all-candidates-2024-11-05-cut.xlsx'))),
      '2024-11-05',
    );
    const assembly = general.find((t) => t.contestName === 'State Assembly Member District 6');
    if (assembly === undefined) throw new Error('missing assembly tally');
    expect(
      resolveResultContest(
        'CA',
        assembly,
        '2024-11-05',
        URL_OF,
        PARSE,
        { id: 'enhanced-voting', resolver: 'inventory', severalPerDate: true },
        EMPTY_INVENTORY,
      ),
    ).toBeNull();
  });

  it('normalises Statement of Vote heading variants and resolves single-county CA local contests', () => {
    const baseRow = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'State Senator District 3',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2024-11-05',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBe('ca-state-senate-3');
    expect(
      resolveOffice({ ...baseRow, office_text: 'Member of the State Assembly District 1' }, PARSE),
    ).toBe('ca-assembly-1');
    expect(resolveOffice({ ...baseRow, office_text: 'State Controller' }, PARSE)).toBe(
      'ca-controller',
    );

    const sdCounty = {
      key: 'census:060730',
      kind: 'county' as const,
      name: 'San Diego County',
      folded: 'san diego county',
      countyGeoids: ['06073'],
      active: true,
    };
    const sdCity = {
      key: 'census:060731',
      kind: 'city' as const,
      name: 'San Diego city',
      folded: 'san diego city',
      countyGeoids: ['06073'],
      active: true,
    };
    const jointSchool = {
      key: 'census:060732',
      kind: 'school_district' as const,
      name: 'Center Joint Unified School District',
      folded: 'center joint unified school district',
      countyGeoids: ['06067', '06061'],
      active: true,
    };
    const localParse: ParseContext = {
      ...PARSE,
      offices: [
        ...OFFICES,
        {
          slug: 'ca-sd-mayor',
          title: 'Mayor of San Diego',
          jurisdictionKey: sdCity.key,
          districtKey: 'tiger:place:0666000',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sd-council-3',
          title: 'San Diego City Council Member, District 3',
          jurisdictionKey: sdCity.key,
          districtKey: `parent_fallback:${sdCity.key}:district-3`,
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sd-sheriff',
          title: 'San Diego County Sheriff',
          jurisdictionKey: sdCounty.key,
          districtKey: 'tiger:county:06073',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const countyInv: InventoryResolveContext = {
      rules: [],
      units: [sdCounty, sdCity, jointSchool],
      offices: [],
    };
    const countySource = {
      id: 'ca-county-results' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };
    const tallyOf = (contestName: string) => ({
      contestName,
      districtText: null,
      jurisdictionText: 'San Diego County',
      partyText: null,
      electionLabel: 'Presidential General Election',
      magnitude: 1,
      candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 100, writeIn: false }],
      writeInTotal: 0,
    });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('CITY OF SAN DIEGO MAYOR'),
        '2024-11-05',
        URL_OF,
        localParse,
        countySource,
        countyInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-mayor', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('CITY OF SAN DIEGO COUNCILMEMBER DISTRICT 3'),
        '2024-11-05',
        URL_OF,
        localParse,
        countySource,
        countyInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-council-3', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('COUNTY SHERIFF'),
        '2024-11-05',
        URL_OF,
        localParse,
        countySource,
        countyInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-sheriff', kind: 'general', party: null, electionKey: null });
    // Joint/cross-county and statewide contests are never placed by a county site.
    expect(
      resolveResultContest(
        'CA',
        tallyOf('Center Joint Unified School District'),
        '2024-11-05',
        URL_OF,
        localParse,
        countySource,
        countyInv,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'CA',
        tallyOf('Governor'),
        '2024-11-05',
        URL_OF,
        localParse,
        countySource,
        countyInv,
      ),
    ).toBeNull();

    // San Diego PDF and Sacramento Enhanced Voting county/city/school/special-district formats.
    const sacCounty = {
      key: 'census:060670',
      kind: 'county' as const,
      name: 'Sacramento County',
      folded: 'sacramento county',
      countyGeoids: ['06067'],
      active: true,
    };
    const elkGroveUsd = {
      key: 'census:060671',
      kind: 'school_district' as const,
      name: 'Elk Grove Unified School District',
      folded: 'elk grove unified school district',
      countyGeoids: ['06067'],
      active: true,
    };
    const smud = {
      key: 'census:060672',
      kind: 'special_district' as const,
      name: 'Sacramento Municipal Utility District',
      folded: 'sacramento municipal utility district',
      countyGeoids: ['06067'],
      active: true,
    };
    const expandedParse: ParseContext = {
      ...localParse,
      offices: [
        ...localParse.offices,
        {
          slug: 'ca-sd-sup-4',
          title: 'San Diego County Board of Supervisors, District 4',
          jurisdictionKey: sdCounty.key,
          districtKey: `parent_fallback:${sdCounty.key}:district-4`,
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sd-assessor',
          title: 'San Diego County Assessor-Recorder-Clerk',
          jurisdictionKey: sdCounty.key,
          districtKey: 'tiger:county:06073',
          officeTypeId: 'county-assessor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sd-treasurer',
          title: 'San Diego County Treasurer-Tax Collector',
          jurisdictionKey: sdCounty.key,
          districtKey: 'tiger:county:06073',
          officeTypeId: 'county-treasurer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-egusd-board',
          title: 'Elk Grove Unified School District Board of Education',
          jurisdictionKey: elkGroveUsd.key,
          districtKey: elkGroveUsd.key,
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ca-smud-ward-1',
          title: 'Sacramento Municipal Utility District Director, Ward 1',
          jurisdictionKey: smud.key,
          districtKey: `parent_fallback:${smud.key}:ward-1`,
          officeTypeId: 'public-power-board',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const expandedInv: InventoryResolveContext = {
      rules: [],
      units: [...countyInv.units, sacCounty, elkGroveUsd, smud],
      offices: [],
    };
    const sacTally = (contestName: string) => ({
      ...tallyOf(contestName),
      jurisdictionText: 'Sacramento County',
    });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('MEMBER, BOARD OF SUPERVISORS DISTRICT NO. 4'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        countySource,
        expandedInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-sup-4', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('CITY OF SAN DIEGO MEMBER, CITY COUNCIL DISTRICT NO. 3'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        countySource,
        expandedInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-council-3', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('ASSESSOR/RECORDER/COUNTY CLERK'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        countySource,
        expandedInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-assessor', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        tallyOf('TREASURER/TAX COLLECTOR'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        countySource,
        expandedInv,
      ),
    ).toEqual({ officeSlug: 'ca-sd-treasurer', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        sacTally('Elk Grove Unif Sch Dist Gov Bd Mbr (3)'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        { id: 'enhanced-voting', resolver: 'inventory', severalPerDate: true },
        expandedInv,
      ),
    ).toEqual({ officeSlug: 'ca-egusd-board', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'CA',
        sacTally('SMUD Director Ward 1'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        { id: 'enhanced-voting', resolver: 'inventory', severalPerDate: true },
        expandedInv,
      ),
    ).toEqual({ officeSlug: 'ca-smud-ward-1', kind: 'general', party: null, electionKey: null });
    // Short Term / Unexpired must remain unplaced.
    expect(
      resolveResultContest(
        'CA',
        tallyOf('CITY OF SAN DIEGO COUNCILMEMBER DISTRICT 3 SHORT TERM'),
        '2024-11-05',
        URL_OF,
        expandedParse,
        countySource,
        expandedInv,
      ),
    ).toBeNull();
  });

  it('resolves CA county clerk/recorder/coroner, city controller/ward, school trustee area, and fire/transit districts', () => {
    const countyUnit = {
      key: 'census:060670',
      kind: 'county' as const,
      name: 'Sacramento County',
      folded: 'sacramento county',
      countyGeoids: ['06067'],
      active: true,
    };
    const cityUnit = {
      key: 'census:060671',
      kind: 'city' as const,
      name: 'Sacramento city',
      folded: 'sacramento city',
      countyGeoids: ['06067'],
      active: true,
    };
    const schoolUnit = {
      key: 'census:060672',
      kind: 'school_district' as const,
      name: 'Elk Grove Unified School District',
      folded: 'elk grove unified school district',
      countyGeoids: ['06067'],
      active: true,
    };
    const fireUnit = {
      key: 'census:060673',
      kind: 'special_district' as const,
      name: 'Metro Fire Protection District',
      folded: 'metro fire protection district',
      countyGeoids: ['06067'],
      active: true,
    };
    const transitUnit = {
      key: 'census:060674',
      kind: 'special_district' as const,
      name: 'Sacramento Regional Transit District',
      folded: 'sacramento regional transit district',
      countyGeoids: ['06067'],
      active: true,
    };
    const parse: ParseContext = {
      ...PARSE,
      offices: [
        ...OFFICES,
        {
          slug: 'ca-sac-clerk',
          title: 'Sacramento County Clerk',
          jurisdictionKey: countyUnit.key,
          districtKey: 'tiger:county:06067',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sac-coroner',
          title: 'Sacramento County Coroner',
          jurisdictionKey: countyUnit.key,
          districtKey: 'tiger:county:06067',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sac-city-controller',
          title: 'Sacramento City Controller',
          jurisdictionKey: cityUnit.key,
          districtKey: 'tiger:place:0664000',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-sac-council-ward-4',
          title: 'Sacramento City Council Member, Ward 4',
          jurisdictionKey: cityUnit.key,
          districtKey: `parent_fallback:${cityUnit.key}:ward-4`,
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-egusd-area-3',
          title: 'Elk Grove Unified School District Governing Board Member, Trustee Area 3',
          jurisdictionKey: schoolUnit.key,
          districtKey: `parent_fallback:${schoolUnit.key}:trustee-area-3`,
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ca-metro-fire',
          title: 'Metro Fire Protection District Director',
          jurisdictionKey: fireUnit.key,
          districtKey: `county_approx:${fireUnit.key}`,
          officeTypeId: 'special-district-other',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ca-sac-rt-district-2',
          title: 'Sacramento Regional Transit District Director, District 2',
          jurisdictionKey: transitUnit.key,
          districtKey: `parent_fallback:${transitUnit.key}:district-2`,
          officeTypeId: 'transit-board',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const inv: InventoryResolveContext = {
      rules: [],
      units: [countyUnit, cityUnit, schoolUnit, fireUnit, transitUnit],
      offices: [],
    };
    const countySource = {
      id: 'enhanced-voting' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };
    const resolve = (contestName: string, date = '2024-11-05') =>
      resolveResultContest(
        'CA',
        {
          contestName,
          districtText: null,
          jurisdictionText: 'Sacramento County',
          partyText: null,
          electionLabel: 'Presidential General Election',
          magnitude: 1,
          candidates: [
            { name: 'Alex Fixture', partyText: null, votes: 220, writeIn: false },
            { name: 'Blair Fixture', partyText: null, votes: 180, writeIn: false },
          ],
          writeInTotal: 0,
        },
        date,
        URL_OF,
        parse,
        countySource,
        inv,
      )?.officeSlug ?? null;

    expect(resolve('County Clerk-Recorder')).toBe('ca-sac-clerk');
    expect(resolve('County Coroner')).toBe('ca-sac-coroner');
    expect(resolve('City of Sacramento City Controller')).toBe('ca-sac-city-controller');
    expect(resolve('City of Sacramento Councilmember, Ward 4')).toBe('ca-sac-council-ward-4');
    expect(
      resolve('Elk Grove Unified School District Governing Board Member, Trustee Area 3'),
    ).toBe('ca-egusd-area-3');
    // Pre-2022 districted trustee area must be rejected.
    expect(
      resolve(
        'Elk Grove Unified School District Governing Board Member, Trustee Area 3',
        '2020-11-03',
      ),
    ).toBeNull();
    expect(resolve('Metro Fire Protection District Director')).toBe('ca-metro-fire');
    expect(resolve('Sacramento Regional Transit District Director, District 2')).toBe(
      'ca-sac-rt-district-2',
    );
  });
});
