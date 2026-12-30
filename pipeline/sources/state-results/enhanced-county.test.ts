import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import type { InventoryResolveContext, ResultContestSource } from './contest.ts';
import { resolveEnhancedCounty } from './enhanced-county.ts';
import type { ContestTally } from './types.ts';

const source: ResultContestSource = {
  id: 'enhanced-voting',
  resolver: 'inventory',
  severalPerDate: true,
};
const idPrimary = '2026-05-19',
  general = '2026-11-03',
  waPrimary = '2026-08-04';
const idSite = 'https://results.voteidaho.gov/results/public/api/elections/ada-county-id/';
const waSite = 'https://results.votewa.gov/results/public/api/elections/asotin-county-wa/';
const tally: ContestTally = {
  contestName: 'County Assessor - Republican',
  jurisdictionText: 'Ada County',
  districtText: null,
  partyText: 'Republican',
  electionLabel: 'Primary Election - May 19, 2026',
  magnitude: 1,
  candidates: [{ name: 'Fixture Candidate', votes: 10, partyText: 'Republican', writeIn: false }],
  writeInTotal: 0,
};
function fixture(state: 'ID' | 'WA') {
  const id = state === 'ID';
  const key = 'census:990001',
    name = id ? 'Ada County' : 'Asotin County',
    fips = id ? '16001' : '53003';
  const unit = {
    key,
    name,
    kind: 'county' as const,
    folded: name.toLowerCase(),
    active: true,
    countyGeoids: [fips],
  };
  const office = {
    slug: 'fixture-assessor',
    title: name + ' Assessor',
    officeTypeId: 'county-assessor',
    jurisdictionKey: key,
    districtKey: 'tiger:county:' + fips,
    placeholder: false,
    seats: 1,
  };
  const primary = {
    key: 'primary',
    officeSlug: office.slug,
    kind: 'primary' as const,
    party: id ? 'republican' : null,
    date: id ? idPrimary : waPrimary,
  };
  const parse: ParseContext = {
    state,
    today: '2026-12-18',
    checkedAt: '2026-12-18T00:00:00.000Z',
    jurisdictions: [{ key, name, kind: 'county', parentKey: null }],
    districts: [{ key: office.districtKey, jurisdictionKey: key, name }],
    offices: [office],
    elections: [
      primary,
      { ...primary, key: 'general', kind: 'general', party: null, date: general },
      ...(id ? [{ ...primary, key: 'other', party: 'democratic' }] : []),
    ],
    tracks: [],
    officeholders: [],
  };
  const inventory: InventoryResolveContext = { units: [unit], offices: [], rules: [] };
  return { unit, office, primary, parse, inventory };
}
const id = fixture('ID'),
  wa = fixture('WA');
function match(
  change: Partial<ContestTally> = {},
  context: Partial<ParseContext> = {},
  url = idSite + 'may2026/data',
  inventory: InventoryResolveContext | null = id.inventory,
) {
  return resolveEnhancedCounty(
    'ID',
    { ...tally, ...change },
    idPrimary,
    url,
    { ...id.parse, ...context },
    source,
    inventory,
  );
}
describe('Enhanced Voting countywide results', () => {
  it('agrees on the Idaho party in both printed fields and the calendar', () => {
    for (const contestName of [
      'County Assessor - Republican',
      'County Assessor- Republican',
      'County Assessor-REP',
    ]) {
      expect(match({ contestName })).toEqual({
        officeSlug: id.office.slug,
        electionKey: 'primary',
        party: 'republican',
        kind: 'primary',
      });
    }
    expect(
      match({ contestName: 'County Assessor - Democratic', partyText: 'Democratic' }),
    ).toMatchObject({ party: 'democratic', electionKey: 'other' });
    expect(match({ contestName: 'County Assessor - DEM', partyText: 'Democratic' })).toMatchObject({
      party: 'democratic',
      electionKey: 'other',
    });
    const sheriffOffice = {
      ...id.office,
      slug: 'fixture-sheriff',
      title: 'Ada County Sheriff',
      officeTypeId: 'sheriff',
    };
    const prosecutorOffice = {
      ...id.office,
      slug: 'fixture-prosecutor',
      title: 'Ada County Prosecuting Attorney',
      officeTypeId: 'district-attorney',
    };
    expect(
      match(
        { contestName: 'County Sheriff - Republican', partyText: 'Republican' },
        {
          offices: [sheriffOffice],
          elections: [{ ...id.primary, officeSlug: sheriffOffice.slug, key: 'sheriff-rep' }],
        },
      ),
    ).toEqual({
      officeSlug: sheriffOffice.slug,
      electionKey: 'sheriff-rep',
      party: 'republican',
      kind: 'primary',
    });
    expect(
      match(
        { contestName: 'County Prosecuting Attorney - DEM', partyText: 'Democratic' },
        {
          offices: [prosecutorOffice],
          elections: [
            {
              ...id.primary,
              officeSlug: prosecutorOffice.slug,
              party: 'democratic',
              key: 'prosecutor-dem',
            },
          ],
        },
      ),
    ).toEqual({
      officeSlug: prosecutorOffice.slug,
      electionKey: 'prosecutor-dem',
      party: 'democratic',
      kind: 'primary',
    });
    for (const change of [
      { partyText: 'Democratic' },
      { partyText: null },
      { contestName: 'County Assessor' },
      { magnitude: 2 },
      { districtText: 'District 1' },
      { electionLabel: 'General Election - November 3, 2026' },
    ])
      expect(match(change)).toBeNull();
    for (const elections of [
      [],
      [id.primary, id.primary],
      [{ ...id.primary, party: null }],
      [{ ...id.primary, kind: 'general' as const }],
    ])
      expect(match({}, { elections })).toBeNull();
  });
  it('binds the unpartied WA primary and the Idaho general to their exact source dates', () => {
    const candidate = {
      ...tally,
      contestName: 'Assessor',
      partyText: null,
      electionLabel: '2026 Primary',
      jurisdictionText: 'Asotin County',
    };
    const run = (t: ContestTally, date: string) =>
      resolveEnhancedCounty(
        'WA',
        t,
        date,
        waSite + '20260804/data',
        wa.parse,
        source,
        wa.inventory,
      );
    expect(run(candidate, waPrimary)).toMatchObject({
      kind: 'primary',
      party: null,
      electionKey: 'primary',
    });
    expect(run({ ...candidate, partyText: 'Democratic' }, waPrimary)).toBeNull();
    expect(run(candidate, '2026-08-26')).toBeNull();
    const row = {
      ...tally,
      contestName: 'County Assessor',
      partyText: 'Nonpartisan',
      electionLabel: 'General Election - November 3, 2026',
      magnitude: null,
    };
    expect(
      resolveEnhancedCounty(
        'ID',
        row,
        general,
        idSite + 'nov2026/data',
        id.parse,
        source,
        id.inventory,
      ),
    ).toMatchObject({ kind: 'general', party: null, electionKey: 'general' });
    expect(
      resolveEnhancedCounty(
        'ID',
        { ...row, partyText: 'Democratic' },
        general,
        idSite + 'nov2026/data',
        id.parse,
        source,
        id.inventory,
      ),
    ).toBeNull();
  });
  it('requires a unique county, matching site, census unit, FIPS and exact one-seat office', () => {
    for (const change of [
      { state: 'WA' },
      { today: '2026-05-18' },
      { jurisdictions: [] },
      { districts: [] },
      { offices: [id.office, id.office] },
    ])
      expect(match({}, change)).toBeNull();
    for (const change of [
      { title: 'Ada County Clerk' },
      { districtKey: 'tiger:county:16003' },
      { officeTypeId: 'county-row-other' },
      { seats: 2 },
      { placeholder: true },
    ])
      expect(match({}, { offices: [{ ...id.office, ...change }] })).toBeNull();
    const url = idSite + 'may2026/data';
    for (const bad of [
      url.replace('ada-county-id', 'id'),
      url.replace('ada-county', 'adams-county'),
      url.replace('may2026', 'nov2026'),
      url.replace('voteidaho.gov', 'example.invalid'),
    ])
      expect(match({}, {}, bad)).toBeNull();
    for (const units of [
      [],
      [id.unit, id.unit],
      [{ ...id.unit, active: false }],
      [{ ...id.unit, countyGeoids: ['16003'] }],
    ])
      expect(match({}, {}, url, { ...id.inventory, units })).toBeNull();
    expect(match({}, {}, url, null)).toBeNull();
  });
  it('leaves statewide, district, recall and unrelated sources outside these rules', () => {
    for (const contestName of [
      'County Commissioner District 1',
      'Recall of County Assessor',
      'State Senator District 2',
      'County Assessor District 1',
    ])
      expect(match({ contestName })).toBeUndefined();
    expect(
      resolveEnhancedCounty(
        'ID',
        tally,
        idPrimary,
        idSite + 'may2026/data',
        id.parse,
        { ...source, id: 'id-results' },
        id.inventory,
      ),
    ).toBeUndefined();
  });

  it('places Idaho countywide sheriff/prosecutor, nov2025 local elections, and statewide ID Enhanced Voting exports', () => {
    const sheriffOffice = {
      ...id.office,
      slug: 'fixture-sheriff',
      title: 'Ada County Sheriff',
      officeTypeId: 'sheriff',
    };
    const boiseCity = {
      key: 'census:1608830',
      name: 'Boise City city',
      kind: 'city' as const,
      folded: 'boise city city',
      active: true,
      countyGeoids: ['16001'],
    };
    const boiseMayor = {
      slug: 'id-boise-mayor',
      title: 'Boise City city Mayor',
      officeTypeId: 'mayor',
      jurisdictionKey: boiseCity.key,
      districtKey: 'tiger:place:1608830',
      placeholder: false,
      seats: 1,
    };
    const westAda = {
      key: 'census:1699002',
      name: 'West Ada School District 2',
      kind: 'school_district' as const,
      folded: 'west ada school district 2',
      active: true,
      countyGeoids: ['16001'],
    };
    const westAdaZone2 = {
      slug: 'id-west-ada-zone-2',
      title: 'West Ada School District 2 Board of Trustees, Zone 2',
      officeTypeId: 'school-board',
      jurisdictionKey: westAda.key,
      districtKey: 'parent_fallback:census:1699002:zone-2',
      placeholder: false,
      seats: 1,
    };
    const usHouse1 = {
      slug: 'id-us-house-1',
      title: 'U.S. Representative, Congressional District 1',
      officeTypeId: 'us-house',
      jurisdictionKey: 'state:ID',
      districtKey: 'tiger:cd:1601',
      placeholder: false,
      seats: 1,
    };
    const localParse: ParseContext = {
      ...id.parse,
      jurisdictions: [
        ...id.parse.jurisdictions,
        { key: boiseCity.key, name: boiseCity.name, kind: 'city', parentKey: null },
        { key: westAda.key, name: westAda.name, kind: 'school_district', parentKey: null },
      ],
      offices: [...id.parse.offices, sheriffOffice, boiseMayor, westAdaZone2, usHouse1],
      elections: [
        ...id.parse.elections,
        {
          key: 'sheriff-primary',
          officeSlug: sheriffOffice.slug,
          kind: 'primary',
          party: 'republican',
          date: idPrimary,
        },
        {
          key: 'us-house-general',
          officeSlug: usHouse1.slug,
          kind: 'general',
          party: null,
          date: general,
        },
      ],
    };
    const localInv: InventoryResolveContext = {
      units: [id.unit, boiseCity, westAda],
      offices: [],
      rules: [],
    };
    expect(
      resolveEnhancedCounty(
        'ID',
        { ...tally, contestName: 'County Sheriff - Republican' },
        idPrimary,
        idSite + 'may2026/data',
        localParse,
        source,
        localInv,
      ),
    ).toEqual({
      officeSlug: sheriffOffice.slug,
      kind: 'primary',
      party: 'republican',
      electionKey: 'sheriff-primary',
    });
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'City of Boise City Mayor',
          partyText: null,
          electionLabel: 'Consolidated Election - November 4, 2025',
        },
        '2025-11-04',
        idSite + 'nov2025/data',
        localParse,
        source,
        localInv,
      ),
    ).toEqual({
      officeSlug: boiseMayor.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'Trustee Zone 2 - West Ada School District',
          partyText: null,
          electionLabel: 'Consolidated Election - November 4, 2025',
        },
        '2025-11-04',
        idSite + 'nov2025/data',
        localParse,
        source,
        localInv,
      ),
    ).toEqual({
      officeSlug: westAdaZone2.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    // Statewide ID Enhanced Voting endpoint (`elections/id/nov2026/data`, jurisdictionText: null).
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'United States Representative District 1',
          jurisdictionText: null,
          partyText: null,
          electionLabel: 'General Election - November 3, 2026',
        },
        general,
        'https://results.voteidaho.gov/results/public/api/elections/id/nov2026/data',
        localParse,
        source,
        localInv,
      ),
    ).toEqual({
      officeSlug: usHouse1.slug,
      kind: 'general',
      party: null,
      electionKey: 'us-house-general',
    });

    // 2026 Ada County Highway District, Bonneville `College District 1` (`General & Primary`),
    // Bellevue Aldermen, and skipping Canyon `Retain Magistrate Judge` questions.
    const achdUnit = {
      key: 'census:1699100',
      name: 'Ada County Highway District',
      kind: 'special_district' as const,
      folded: 'ada county highway district',
      active: true,
      countyGeoids: ['16001'],
    };
    const achdOffice = {
      slug: 'id-achd',
      title: 'Ada County Highway District Board of Commissioners',
      officeTypeId: 'special-district-other',
      jurisdictionKey: achdUnit.key,
      districtKey: achdUnit.key,
      placeholder: false,
      seats: 5,
    };
    const bonnevilleCounty = {
      key: 'census:160019',
      name: 'Bonneville County',
      kind: 'county' as const,
      folded: 'bonneville county',
      active: true,
      countyGeoids: ['16019'],
    };
    const ceiUnit = {
      key: 'census:1699019',
      name: 'College of Eastern Idaho',
      kind: 'school_district' as const,
      folded: 'college of eastern idaho',
      active: true,
      countyGeoids: ['16019'],
    };
    const ceiOffice = {
      slug: 'id-cei',
      title: 'College of Eastern Idaho Board of Trustees',
      officeTypeId: 'community-college-board',
      jurisdictionKey: ceiUnit.key,
      districtKey: ceiUnit.key,
      placeholder: false,
      seats: 5,
    };
    const blaineCounty = {
      key: 'census:160013',
      name: 'Blaine County',
      kind: 'county' as const,
      folded: 'blaine county',
      active: true,
      countyGeoids: ['16013'],
    };
    const bellevueUnit = {
      key: 'census:1606040',
      name: 'Bellevue city',
      kind: 'city' as const,
      folded: 'bellevue city',
      active: true,
      countyGeoids: ['16013'],
    };
    const bellevueOffice = {
      slug: 'id-bellevue-council',
      title: 'Bellevue city Council',
      officeTypeId: 'city-council',
      jurisdictionKey: bellevueUnit.key,
      districtKey: 'tiger:place:1606040',
      placeholder: false,
      seats: 4,
    };
    const nov26Parse: ParseContext = {
      ...localParse,
      jurisdictions: [
        ...localParse.jurisdictions,
        { key: achdUnit.key, name: achdUnit.name, kind: 'special_district', parentKey: null },
        { key: bonnevilleCounty.key, name: bonnevilleCounty.name, kind: 'county', parentKey: null },
        { key: ceiUnit.key, name: ceiUnit.name, kind: 'school_district', parentKey: null },
        { key: blaineCounty.key, name: blaineCounty.name, kind: 'county', parentKey: null },
        { key: bellevueUnit.key, name: bellevueUnit.name, kind: 'city', parentKey: null },
      ],
      offices: [...localParse.offices, achdOffice, ceiOffice, bellevueOffice],
    };
    const nov26Inv: InventoryResolveContext = {
      units: [...localInv.units, achdUnit, bonnevilleCounty, ceiUnit, blaineCounty, bellevueUnit],
      offices: [],
      rules: [],
    };
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'Ada County Highway District Subdistrict 1',
          partyText: null,
          electionLabel: 'General Election - November 3, 2026',
        },
        general,
        idSite + 'nov2026/data',
        nov26Parse,
        source,
        nov26Inv,
      ),
    ).toEqual({
      officeSlug: achdOffice.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'College District 1',
          jurisdictionText: 'Bonneville County',
          partyText: null,
          electionLabel: 'General & Primary',
        },
        general,
        'https://results.voteidaho.gov/results/public/api/elections/bonneville-county-id/nov2026/data',
        nov26Parse,
        source,
        nov26Inv,
      ),
    ).toEqual({
      officeSlug: ceiOffice.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'City of Bellevue Aldermen',
          jurisdictionText: 'Blaine County',
          partyText: null,
          electionLabel: 'General Election - November 3, 2026',
        },
        general,
        'https://results.voteidaho.gov/results/public/api/elections/blaine-county-id/nov2026/data',
        nov26Parse,
        source,
        nov26Inv,
      ),
    ).toEqual({
      officeSlug: bellevueOffice.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          ...tally,
          contestName: 'Retain Magistrate Judge Jane Doe',
          partyText: null,
          electionLabel: 'General Election - November 3, 2026',
        },
        general,
        idSite + 'nov2026/data',
        nov26Parse,
        source,
        nov26Inv,
      ),
    ).toBeUndefined();
  });

  it('resolves wholly-contained single-county Enhanced Voting contests in OH, NY, MI and rejects statewide or multi-county races', () => {
    const cuyahogaKey = 'census:390035';
    const clevelandKey = 'census:391600';
    const multiCountyCityKey = 'census:399999';
    const ohUnits = [
      {
        key: cuyahogaKey,
        name: 'Cuyahoga County',
        kind: 'county' as const,
        folded: 'cuyahoga county',
        active: true,
        countyGeoids: ['39035'],
      },
      {
        key: clevelandKey,
        name: 'Cleveland city',
        kind: 'city' as const,
        folded: 'cleveland city',
        active: true,
        countyGeoids: ['39035'],
      },
      {
        key: multiCountyCityKey,
        name: 'Crossborder city',
        kind: 'city' as const,
        folded: 'crossborder city',
        active: true,
        countyGeoids: ['39035', '39153'],
      },
    ];
    const ohOffices = [
      {
        slug: 'oh-gov',
        title: 'Governor of Ohio',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:OH',
        districtKey: 'tiger:state:39',
        placeholder: false,
        seats: 1,
      },
      {
        slug: 'oh-cuyahoga-sheriff',
        title: 'Cuyahoga County Sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKey: cuyahogaKey,
        districtKey: 'tiger:county:39035',
        placeholder: false,
        seats: 1,
      },
      {
        slug: 'oh-cleveland-mayor',
        title: 'Cleveland city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: clevelandKey,
        districtKey: 'tiger:place:3916000',
        placeholder: false,
        seats: 1,
      },
      {
        slug: 'oh-crossborder-mayor',
        title: 'Crossborder city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: multiCountyCityKey,
        districtKey: 'tiger:place:3999999',
        placeholder: false,
        seats: 1,
      },
    ];
    const ohParse: ParseContext = {
      state: 'OH',
      today: '2026-12-23',
      checkedAt: '2026-12-23T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:OH', name: 'Ohio', kind: 'state', parentKey: null },
        { key: cuyahogaKey, name: 'Cuyahoga County', kind: 'county', parentKey: null },
        { key: clevelandKey, name: 'Cleveland city', kind: 'city', parentKey: null },
        { key: multiCountyCityKey, name: 'Crossborder city', kind: 'city', parentKey: null },
      ],
      districts: [],
      offices: ohOffices,
      elections: [
        {
          key: 'oh-cuyahoga-sheriff|2026-11-03|general|',
          officeSlug: 'oh-cuyahoga-sheriff',
          kind: 'general',
          party: null,
          date: general,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const ohInv: InventoryResolveContext = { units: ohUnits, offices: [], rules: [] };
    const ohUrl =
      'https://app.enhancedvoting.com/results/public/api/elections/cuyahoga-county-oh/GE2026/data';

    // Single-county officer with leading "For " and <br> stripped resolves cleanly.
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'For County <br> Sheriff',
          jurisdictionText: 'Cuyahoga County',
          partyText: null,
          electionLabel: '2026 General Election',
        },
        general,
        ohUrl,
        ohParse,
        source,
        ohInv,
      ),
    ).toEqual({
      officeSlug: 'oh-cuyahoga-sheriff',
      kind: 'general',
      party: null,
      electionKey: 'oh-cuyahoga-sheriff|2026-11-03|general|',
    });

    // Wholly-contained city Mayor resolves cleanly even outside the expand window.
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'Mayor of Cleveland',
          jurisdictionText: 'Cuyahoga County',
          partyText: null,
          electionLabel: '2025 General Election',
        },
        '2025-11-04',
        ohUrl,
        ohParse,
        source,
        ohInv,
      ),
    ).toEqual({
      officeSlug: 'oh-cleveland-mayor',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // Statewide race MUST NOT be placed from a single county's partial returns.
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'For Governor and Lieutenant Governor',
          jurisdictionText: 'Cuyahoga County',
          partyText: null,
          electionLabel: '2026 General Election',
        },
        general,
        ohUrl,
        ohParse,
        source,
        ohInv,
      ),
    ).toBeUndefined();

    // Multi-county city MUST NOT be placed from one county's partial returns.
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'Mayor of Crossborder',
          jurisdictionText: 'Cuyahoga County',
          partyText: null,
          electionLabel: '2025 General Election',
        },
        '2025-11-04',
        ohUrl,
        ohParse,
        source,
        ohInv,
      ),
    ).toBeUndefined();
  });

  it('disambiguates namesake New York towns by reporting county and holds unmapped county legislator districts', () => {
    const clintonCountyKey = 'census:360019';
    const dutchessCountyKey = 'census:360027';
    const clintonTownInClinton = 'census:361901';
    const clintonTownInDutchess = 'census:362701';
    const nyUnits = [
      {
        key: clintonCountyKey,
        name: 'Clinton County',
        kind: 'county' as const,
        folded: 'clinton county',
        active: true,
        countyGeoids: ['36019'],
      },
      {
        key: dutchessCountyKey,
        name: 'Dutchess County',
        kind: 'county' as const,
        folded: 'dutchess county',
        active: true,
        countyGeoids: ['36027'],
      },
      {
        key: clintonTownInClinton,
        name: 'Clinton town',
        kind: 'township' as const,
        folded: 'clinton town',
        active: true,
        countyGeoids: ['36019'],
      },
      {
        key: clintonTownInDutchess,
        name: 'Clinton town',
        kind: 'township' as const,
        folded: 'clinton town',
        active: true,
        countyGeoids: ['36027'],
      },
    ];
    const nyOffices = [
      {
        slug: 'ny-clinton-town-supervisor-clinton',
        title: 'Clinton town Supervisor',
        officeTypeId: 'township-board',
        jurisdictionKey: clintonTownInClinton,
        districtKey: clintonTownInClinton,
        placeholder: false,
        seats: 1,
      },
      {
        slug: 'ny-clinton-town-supervisor-dutchess',
        title: 'Clinton town Supervisor',
        officeTypeId: 'township-board',
        jurisdictionKey: clintonTownInDutchess,
        districtKey: clintonTownInDutchess,
        placeholder: false,
        seats: 1,
      },
      {
        slug: 'ny-clinton-county-legislature',
        title: 'Clinton County Legislature',
        officeTypeId: 'county-commission',
        jurisdictionKey: clintonCountyKey,
        districtKey: 'tiger:county:36019',
        placeholder: false,
        seats: 10,
      },
    ];
    const nyParse: ParseContext = {
      state: 'NY',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
        { key: clintonCountyKey, name: 'Clinton County', kind: 'county', parentKey: null },
        { key: dutchessCountyKey, name: 'Dutchess County', kind: 'county', parentKey: null },
        { key: clintonTownInClinton, name: 'Clinton town', kind: 'township', parentKey: null },
        { key: clintonTownInDutchess, name: 'Clinton town', kind: 'township', parentKey: null },
      ],
      districts: [],
      offices: nyOffices,
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const nyInv: InventoryResolveContext = { units: nyUnits, offices: [], rules: [] };
    const nyUrl =
      'https://app.enhancedvoting.com/results/public/api/elections/clinton-county-ny/GE2026/data';

    expect(
      resolveEnhancedCounty(
        'NY',
        {
          ...tally,
          contestName: 'Town Supervisor - Town of Clinton',
          jurisdictionText: 'Clinton County',
          partyText: null,
          electionLabel: '2026 General Election',
        },
        general,
        nyUrl,
        nyParse,
        source,
        nyInv,
      ),
    ).toEqual({
      officeSlug: 'ny-clinton-town-supervisor-clinton',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // District 4 legislator is held when only the at-large County Legislature office exists.
    expect(
      resolveEnhancedCounty(
        'NY',
        {
          ...tally,
          contestName: 'County Legislator (4th District)',
          jurisdictionText: 'Clinton County',
          partyText: null,
          electionLabel: '2025 General Election',
        },
        '2025-11-04',
        'https://app.enhancedvoting.com/results/public/api/elections/clinton-county-ny/GE25/data',
        nyParse,
        source,
        nyInv,
      ),
    ).toBeUndefined();

    // Ontario 2023: bare town role uses `contestGroupText` heading (`Town of Bristol`) cleanly.
    const ontarioCountyKey = 'census:360069';
    const bristolTownKey = 'census:366901';
    const ontarioParse: ParseContext = {
      ...nyParse,
      jurisdictions: [
        { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
        { key: ontarioCountyKey, name: 'Ontario County', kind: 'county', parentKey: null },
        {
          key: bristolTownKey,
          name: 'Bristol town',
          kind: 'township',
          parentKey: ontarioCountyKey,
        },
      ],
      offices: [
        {
          slug: 'ny-ontario-county-clerk',
          title: 'Ontario County Clerk',
          officeTypeId: 'county-clerk',
          jurisdictionKey: ontarioCountyKey,
          districtKey: 'tiger:county:36069',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'ny-bristol-town-supervisor',
          title: 'Bristol town Supervisor',
          officeTypeId: 'township-board',
          jurisdictionKey: bristolTownKey,
          districtKey: bristolTownKey,
          placeholder: false,
          seats: 1,
        },
      ],
    };
    const ontarioInv: InventoryResolveContext = {
      units: [
        {
          key: ontarioCountyKey,
          name: 'Ontario County',
          kind: 'county',
          folded: 'ontario county',
          active: true,
          countyGeoids: ['36069'],
        },
        {
          key: bristolTownKey,
          name: 'Bristol town',
          kind: 'township',
          folded: 'bristol town',
          active: true,
          countyGeoids: ['36069'],
        },
      ],
      offices: [],
      rules: [],
    };
    expect(
      resolveEnhancedCounty(
        'NY',
        {
          ...tally,
          contestName: 'Town Supervisor',
          jurisdictionText: 'Ontario County',
          contestGroupText: 'Town of Bristol',
          partyText: null,
          electionLabel: '2023 General Election',
        },
        '2023-11-07',
        'https://app.enhancedvoting.com/results/public/api/elections/ontario-county-ny/GE23/data',
        ontarioParse,
        source,
        ontarioInv,
      ),
    ).toEqual({
      officeSlug: 'ny-bristol-town-supervisor',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveEnhancedCounty(
        'NY',
        {
          ...tally,
          contestName: 'Clerk/Tax Collector Town of Naples',
          jurisdictionText: 'Ontario County',
          partyText: null,
          electionLabel: '2025 General Election',
        },
        '2025-11-04',
        'https://app.enhancedvoting.com/results/public/api/elections/ontario-county-ny/GE25_Official/data',
        ontarioParse,
        source,
        ontarioInv,
      ),
    ).toBeUndefined();
  });

  it('resolves Idaho Retain Magistrate contests onto non-placeholder county magistrate offices as retention elections', () => {
    const magistrateOffice = {
      ...id.office,
      slug: 'id-ada-county-magistrate-judge',
      title: 'Ada County Magistrate Judge',
      officeTypeId: 'trial-judge',
      seats: 21,
      placeholder: false,
    };
    const placed = resolveEnhancedCounty(
      'ID',
      {
        contestName: 'Retain Magistrate Riley Mercer',
        jurisdictionText: 'Ada County',
        districtText: null,
        partyText: 'Nonpartisan',
        electionLabel: 'General Election - November 3, 2026',
        magnitude: 1,
        candidates: [
          { name: 'Yes', votes: 85000, partyText: null, writeIn: false },
          { name: 'No', votes: 25000, partyText: null, writeIn: false },
        ],
        writeInTotal: 0,
      },
      general,
      idSite + 'nov2026/data',
      { ...id.parse, offices: [...id.parse.offices, magistrateOffice] },
      source,
      id.inventory,
    );
    expect(placed).toEqual({
      officeSlug: 'id-ada-county-magistrate-judge',
      kind: 'retention',
      party: null,
      electionKey: null,
    });

    // Placeholder magistrate office must not be placed.
    const placeholderMag = { ...magistrateOffice, placeholder: true };
    expect(
      resolveEnhancedCounty(
        'ID',
        {
          contestName: 'Retain Magistrate Riley Mercer',
          jurisdictionText: 'Ada County',
          districtText: null,
          partyText: 'Nonpartisan',
          electionLabel: 'General Election - November 3, 2026',
          magnitude: 1,
          candidates: [
            { name: 'Yes', votes: 85000, partyText: null, writeIn: false },
            { name: 'No', votes: 25000, partyText: null, writeIn: false },
          ],
          writeInTotal: 0,
        },
        general,
        idSite + 'nov2026/data',
        { ...id.parse, offices: [...id.parse.offices, placeholderMag] },
        source,
        id.inventory,
      ),
    ).toBeUndefined();
  });

  it('matches dotted Enhanced Voting client slugs like st.-joseph-county-mi to St. Joseph County', () => {
    const countyKey = 'census:260149';
    const twpKey = 'census:2648600';
    const miParse: ParseContext = {
      state: 'MI',
      today: '2026-12-27',
      checkedAt: '2026-12-27T12:00:00.000Z',
      jurisdictions: [
        { key: 'state:MI', name: 'Michigan', kind: 'state', parentKey: null },
        { key: countyKey, name: 'St. Joseph County', kind: 'county', parentKey: 'state:MI' },
        { key: twpKey, name: 'Lockport township', kind: 'township', parentKey: countyKey },
      ],
      districts: [
        { key: 'tiger:county:26149', jurisdictionKey: countyKey, name: 'St. Joseph County' },
      ],
      offices: [
        {
          slug: 'mi-st-joseph-lockport-township-clerk',
          title: 'Lockport township Clerk',
          officeTypeId: 'city-officer',
          jurisdictionKey: twpKey,
          districtKey: 'tiger:cousub:2614948600',
          placeholder: false,
          seats: 1,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const miInv: InventoryResolveContext = {
      units: [
        {
          key: countyKey,
          name: 'St. Joseph County',
          kind: 'county',
          folded: 'st joseph county',
          active: true,
          countyGeoids: ['26149'],
        },
        {
          key: twpKey,
          name: 'Lockport township',
          kind: 'township',
          folded: 'lockport township',
          active: true,
          countyGeoids: ['26149'],
        },
      ],
      offices: [],
      rules: [],
    };
    expect(
      resolveEnhancedCounty(
        'MI',
        {
          contestName: 'Township Clerk for Lockport Twp',
          jurisdictionText: 'St. Joseph County',
          districtText: null,
          partyText: null,
          electionLabel: 'November 5, 2024 General Election',
          magnitude: 1,
          candidates: [{ name: 'Pat Fixture', votes: 820, partyText: 'REP', writeIn: false }],
          writeInTotal: 0,
        },
        '2024-11-05',
        'https://app.enhancedvoting.com/results/public/api/elections/st.-joseph-county-mi/11052024/data',
        miParse,
        source,
        miInv,
      ),
    ).toEqual({
      officeSlug: 'mi-st-joseph-lockport-township-clerk',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('places Idaho December 2, 2025 municipal runoffs labeled "2025 December Special Election" as general_runoff', () => {
    const bonnevilleUnit = {
      key: 'census:160019',
      kind: 'county' as const,
      name: 'Bonneville County',
      folded: 'bonneville county',
      countyGeoids: ['16019'],
      active: true,
    };
    const idahoFallsUnit = {
      key: 'census:160191',
      kind: 'city' as const,
      name: 'Idaho Falls city',
      folded: 'idaho falls city',
      countyGeoids: ['16019'],
      active: true,
    };
    const bannockUnit = {
      key: 'census:160005',
      kind: 'county' as const,
      name: 'Bannock County',
      folded: 'bannock county',
      countyGeoids: ['16005'],
      active: true,
    };
    const pocatelloUnit = {
      key: 'census:160051',
      kind: 'city' as const,
      name: 'Pocatello city',
      folded: 'pocatello city',
      countyGeoids: ['16005'],
      active: true,
    };
    const runoffParse = {
      ...id.parse,
      offices: [
        ...id.parse.offices,
        {
          slug: 'id-idaho-falls-city-mayor',
          title: 'Idaho Falls city Mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: idahoFallsUnit.key,
          districtKey: 'tiger:place:1639700',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-pocatello-city-mayor',
          title: 'Pocatello city Mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: pocatelloUnit.key,
          districtKey: 'tiger:place:1664090',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const runoffInventory = {
      ...id.inventory,
      units: [...id.inventory.units, bonnevilleUnit, idahoFallsUnit, bannockUnit, pocatelloUnit],
    };

    const idahoFalls = resolveEnhancedCounty(
      'ID',
      {
        contestName: 'Idaho Falls Mayor',
        jurisdictionText: 'Bonneville County',
        districtText: null,
        partyText: null,
        electionLabel: '2025 December Special Election',
        magnitude: 1,
        candidates: [
          { name: 'Avery Park', votes: 6800, partyText: null, writeIn: false },
          { name: 'Jordan Cole', votes: 5200, partyText: null, writeIn: false },
        ],
        writeInTotal: 0,
      },
      '2025-12-02',
      'https://results.voteidaho.gov/results/public/api/elections/bonneville-county-id/dec2025/data',
      runoffParse,
      source,
      runoffInventory,
    );
    expect(idahoFalls).toEqual({
      officeSlug: 'id-idaho-falls-city-mayor',
      kind: 'general_runoff',
      party: null,
      electionKey: null,
    });

    const pocatello = resolveEnhancedCounty(
      'ID',
      {
        contestName: 'Pocatello Mayor',
        jurisdictionText: 'Bannock County',
        districtText: null,
        partyText: null,
        electionLabel: '2025 December Special Election',
        magnitude: 1,
        candidates: [
          { name: 'Morgan Ellis', votes: 6400, partyText: null, writeIn: false },
          { name: 'Casey Reed', votes: 5100, partyText: null, writeIn: false },
        ],
        writeInTotal: 0,
      },
      '2025-12-02',
      'https://results.voteidaho.gov/results/public/api/elections/bannock-county-id/dec2025/data',
      runoffParse,
      source,
      runoffInventory,
    );
    expect(pocatello).toEqual({
      officeSlug: 'id-pocatello-city-mayor',
      kind: 'general_runoff',
      party: null,
      electionKey: null,
    });
  });

  it('resolves Williamson County Illinois Enhanced Voting contests with trailing dashes while refusing statewide and cross-county races', async () => {
    const { readSavedSample } = await import('../../testing/saved-sample.ts');
    const { parseEnhancedVotingData } = await import('../enhanced-voting.ts');
    const { join } = await import('node:path');
    const { bytes } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__/il-williamson-2026-11-03-enhanced-cut.json'),
    );
    const parsed = parseEnhancedVotingData(bytes, 'county');
    expect(parsed.certified).toBe(true);
    expect(parsed.jurisdictionName).toBe('Williamson County');

    const williamsonUrl =
      'https://app.enhancedvoting.com/results/public/api/elections/williamson-county-il/2026GeneralElection/data';
    const ilParse: ParseContext = {
      state: 'IL',
      today: '2026-12-27',
      checkedAt: '2026-12-27T12:00:00.000Z',
      jurisdictions: [
        { key: 'state:IL', kind: 'state', name: 'Illinois', parentKey: null },
        { key: 'census:170199', kind: 'county', name: 'Williamson County', parentKey: null },
        { key: 'census:170077', kind: 'county', name: 'Jackson County', parentKey: null },
        { key: 'census:170500', kind: 'city', name: 'Carbondale city', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'il-us-sen-c2',
          title: 'U.S. Senator, Class 2',
          jurisdictionKey: 'state:IL',
          districtKey: 'tiger:state:17',
          officeTypeId: 'us-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-williamson-clerk',
          title: 'Williamson County Clerk',
          jurisdictionKey: 'census:170199',
          districtKey: 'tiger:county:17199',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-williamson-sheriff',
          title: 'Williamson County Sheriff',
          jurisdictionKey: 'census:170199',
          districtKey: 'tiger:county:17199',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-williamson-treasurer',
          title: 'Williamson County Treasurer',
          jurisdictionKey: 'census:170199',
          districtKey: 'tiger:county:17199',
          officeTypeId: 'county-treasurer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-carbondale-mayor',
          title: 'Carbondale city Mayor',
          jurisdictionKey: 'census:170500',
          districtKey: 'tiger:place:1711163',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'il-williamson-clerk|2026-11-03|general|',
          officeSlug: 'il-williamson-clerk',
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const ilInv: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:170199',
          kind: 'county',
          name: 'Williamson County',
          folded: 'williamson county',
          countyGeoids: ['17199'],
          active: true,
        },
        {
          key: 'census:170500',
          kind: 'city',
          name: 'Carbondale city',
          folded: 'carbondale city',
          countyGeoids: ['17077', '17199'],
          active: true,
        },
      ],
      offices: [],
    };

    const clerkTally = parsed.tallies.find((t) => t.contestName === 'COUNTY CLERK -');
    expect(clerkTally).toBeDefined();
    if (clerkTally === undefined) throw new Error('expected clerkTally');
    expect(
      resolveEnhancedCounty('IL', clerkTally, '2026-11-03', williamsonUrl, ilParse, source, ilInv),
    ).toEqual({
      officeSlug: 'il-williamson-clerk',
      kind: 'general',
      party: null,
      electionKey: 'il-williamson-clerk|2026-11-03|general|',
    });

    const sheriffTally = parsed.tallies.find((t) => t.contestName === 'COUNTY SHERIFF -');
    expect(sheriffTally).toBeDefined();
    if (sheriffTally === undefined) throw new Error('expected sheriffTally');
    expect(
      resolveEnhancedCounty(
        'IL',
        sheriffTally,
        '2026-11-03',
        williamsonUrl,
        ilParse,
        source,
        ilInv,
      ),
    ).toEqual({
      officeSlug: 'il-williamson-sheriff',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // Statewide race in the Williamson export MUST NOT resolve from a single county's slice.
    const senateTally = parsed.tallies.find((t) => t.contestName === 'U.S. SENATOR');
    expect(senateTally).toBeDefined();
    if (senateTally === undefined) throw new Error('expected senateTally');
    expect(
      resolveEnhancedCounty('IL', senateTally, '2026-11-03', williamsonUrl, ilParse, source, ilInv),
    ).toBeUndefined();

    // Multi-county city (Carbondale spans Jackson + Williamson) MUST NOT resolve from Williamson alone.
    expect(
      resolveEnhancedCounty(
        'IL',
        {
          ...clerkTally,
          contestName: 'CITY OF CARBONDALE MAYOR',
        },
        '2026-11-03',
        williamsonUrl,
        ilParse,
        source,
        ilInv,
      ),
    ).toBeUndefined();
  });

  it('returns undefined for WA charter county officers absent from the calendar so inventory rules can place them', () => {
    const charterCounty = 'San Juan County';
    const charterKey = 'census:530055';
    const charterFips = '53055';
    const charterOffice = {
      slug: 'wa-san-juan-county-assessor',
      title: 'San Juan County Assessor',
      officeTypeId: 'county-assessor',
      jurisdictionKey: charterKey,
      districtKey: 'tiger:county:' + charterFips,
      placeholder: false,
      seats: 1,
    };
    const charterParse: ParseContext = {
      ...wa.parse,
      jurisdictions: [{ key: charterKey, name: charterCounty, kind: 'county', parentKey: null }],
      districts: [
        { key: charterOffice.districtKey, jurisdictionKey: charterKey, name: charterCounty },
      ],
      offices: [charterOffice],
      elections: [],
    };
    const charterInv: InventoryResolveContext = {
      units: [
        {
          key: charterKey,
          name: charterCounty,
          kind: 'county',
          folded: 'san juan county',
          active: true,
          countyGeoids: [charterFips],
        },
      ],
      offices: [],
      rules: [],
    };
    expect(
      resolveEnhancedCounty(
        'WA',
        {
          ...tally,
          contestName: 'Assessor',
          jurisdictionText: charterCounty,
          partyText: null,
          electionLabel: '2026 General',
        },
        general,
        'https://results.votewa.gov/results/public/api/elections/san-juan-county-wa/20261103/data',
        charterParse,
        source,
        charterInv,
      ),
    ).toBeUndefined();
  });

  it('checks the calendar before unexpired wording flips an Enhanced Voting contest to special', () => {
    const cuyahogaKey = 'census:390035';
    const ohUnits = [
      {
        key: cuyahogaKey,
        name: 'Cuyahoga County',
        kind: 'county' as const,
        folded: 'cuyahoga county',
        active: true,
        countyGeoids: ['39035'],
      },
    ];
    const ohSheriff = {
      slug: 'oh-cuyahoga-sheriff',
      title: 'Cuyahoga County Sheriff',
      officeTypeId: 'sheriff',
      jurisdictionKey: cuyahogaKey,
      districtKey: 'tiger:county:39035',
      placeholder: false,
      seats: 1,
    };
    const ohParse: ParseContext = {
      state: 'OH',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:OH', name: 'Ohio', kind: 'state', parentKey: null },
        { key: cuyahogaKey, name: 'Cuyahoga County', kind: 'county', parentKey: null },
      ],
      districts: [],
      offices: [ohSheriff],
      elections: [
        {
          key: 'oh-cuyahoga-sheriff|2026-05-05|primary|democratic',
          officeSlug: 'oh-cuyahoga-sheriff',
          kind: 'primary',
          party: 'democratic',
          date: '2026-05-05',
        },
        {
          key: 'oh-cuyahoga-sheriff|2026-11-03|general|',
          officeSlug: 'oh-cuyahoga-sheriff',
          kind: 'general',
          party: null,
          date: general,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const ohInv: InventoryResolveContext = { units: ohUnits, offices: [], rules: [] };
    const ohUrl =
      'https://app.enhancedvoting.com/results/public/api/elections/cuyahoga-county-oh/PE2026/data';

    // Calendar primary stays primary with party preserved, tagged short-term.
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'County Sheriff (Unexpired Term)',
          jurisdictionText: 'Cuyahoga County',
          partyText: 'Democratic',
          electionLabel: '2026 Primary Election',
        },
        '2026-05-05',
        ohUrl,
        ohParse,
        source,
        ohInv,
      ),
    ).toEqual({
      officeSlug: 'oh-cuyahoga-sheriff',
      kind: 'primary',
      party: 'democratic',
      electionKey: 'oh-cuyahoga-sheriff|2026-05-05|primary|democratic',
      seatKey: 'short-term',
    });

    // Calendar general with Unexpired Term becomes special + short-term.
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'County Sheriff (Unexpired Term)',
          jurisdictionText: 'Cuyahoga County',
          partyText: null,
          electionLabel: '2026 General Election',
        },
        general,
        ohUrl,
        ohParse,
        source,
        ohInv,
      ),
    ).toEqual({
      officeSlug: 'oh-cuyahoga-sheriff',
      kind: 'special',
      party: null,
      electionKey: null,
      seatKey: 'short-term',
    });
  });

  it('uses a matching calendar primary before falling back to title-based unexpired special classification', () => {
    const primaryDate = '2026-05-05';
    const ohUnit = {
      key: 'census:39035',
      name: 'Cuyahoga County',
      kind: 'county' as const,
      folded: 'cuyahoga county',
      active: true,
      countyGeoids: ['39035'],
    };
    const cityUnit = {
      key: 'census:3916000',
      name: 'Cleveland city',
      kind: 'city' as const,
      folded: 'cleveland city',
      active: true,
      countyGeoids: ['39035'],
    };
    const ohParse: ParseContext = {
      state: 'OH',
      today: '2026-12-23',
      checkedAt: '2026-12-23T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:OH', name: 'Ohio', kind: 'state', parentKey: null },
        { key: ohUnit.key, name: ohUnit.name, kind: 'county', parentKey: null },
        { key: cityUnit.key, name: cityUnit.name, kind: 'city', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'oh-cleveland-mayor',
          title: 'Mayor, Cleveland city',
          officeTypeId: 'mayor',
          jurisdictionKey: cityUnit.key,
          districtKey: 'tiger:place:3916000',
          placeholder: false,
          seats: 1,
        },
      ],
      elections: [
        {
          key: 'oh-cleveland-mayor|2026-05-05|primary|democratic',
          officeSlug: 'oh-cleveland-mayor',
          kind: 'primary',
          party: 'democratic',
          date: primaryDate,
        },
        {
          key: 'oh-cleveland-mayor|2026-05-05|primary|republican',
          officeSlug: 'oh-cleveland-mayor',
          kind: 'primary',
          party: 'republican',
          date: primaryDate,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const ohInv: InventoryResolveContext = {
      units: [ohUnit, cityUnit],
      offices: [],
      rules: [],
    };
    expect(
      resolveEnhancedCounty(
        'OH',
        {
          ...tally,
          contestName: 'Mayor of Cleveland (Unexpired Term)',
          jurisdictionText: 'Cuyahoga County',
          partyText: 'Democratic',
          electionLabel: '2026 Primary Election',
        },
        primaryDate,
        'https://app.enhancedvoting.com/results/public/api/elections/cuyahoga-county-oh/PE2026/data',
        ohParse,
        source,
        ohInv,
      ),
    ).toEqual({
      officeSlug: 'oh-cleveland-mayor',
      kind: 'primary',
      party: 'democratic',
      electionKey: 'oh-cleveland-mayor|2026-05-05|primary|democratic',
      seatKey: 'short-term',
    });
  });

  it('fails closed on WA generic commissioner headings and cross-county headings in resolveEnhancedCounty', () => {
    const cowlitzKey = 'census:530015';
    const waParse: ParseContext = {
      state: 'WA',
      today: '2026-12-30',
      checkedAt: '2026-12-30T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:WA', name: 'Washington', kind: 'state', parentKey: null },
        { key: cowlitzKey, name: 'Cowlitz County', kind: 'county', parentKey: 'state:WA' },
      ],
      districts: [
        { key: 'tiger:county:53015', jurisdictionKey: cowlitzKey, name: 'Cowlitz County' },
      ],
      offices: [
        {
          slug: 'wa-cowlitz-county-commissioner-district-1',
          title: 'Cowlitz County Commissioner, District 1',
          officeTypeId: 'county-commission',
          jurisdictionKey: cowlitzKey,
          districtKey: 'tiger:county:53015',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'wa-cowlitz-county-assessor',
          title: 'Cowlitz County Assessor',
          officeTypeId: 'county-assessor',
          jurisdictionKey: cowlitzKey,
          districtKey: 'tiger:county:53015',
          placeholder: false,
          seats: 1,
        },
      ],
      elections: [
        {
          key: 'el-comm-1',
          officeSlug: 'wa-cowlitz-county-commissioner-district-1',
          date: general,
          kind: 'general',
          party: null,
        },
        {
          key: 'el-assessor',
          officeSlug: 'wa-cowlitz-county-assessor',
          date: general,
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const waInv: InventoryResolveContext = {
      units: [
        {
          key: cowlitzKey,
          name: 'Cowlitz County',
          kind: 'county',
          folded: 'cowlitz county',
          active: true,
          countyGeoids: ['53015'],
        },
      ],
      offices: [],
      rules: [],
    };
    const cowlitzUrl =
      'https://results.votewa.gov/results/public/api/elections/cowlitz-county-wa/20261103/data';
    const makeWaTally = (contestName: string) => ({
      contestName,
      jurisdictionText: 'Cowlitz County',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General',
      magnitude: 1,
      candidates: [{ name: 'Morgan Ellis', votes: 8000, partyText: null, writeIn: false }],
      writeInTotal: 0,
    });

    // Generic `Commissioner District 1` (PUD collision) and neighboring-county headings fail closed.
    expect(
      resolveEnhancedCounty(
        'WA',
        makeWaTally('Commissioner District 1'),
        general,
        cowlitzUrl,
        waParse,
        source,
        waInv,
      ),
    ).toBeNull();
    expect(
      resolveEnhancedCounty(
        'WA',
        makeWaTally('Clark County Assessor'),
        general,
        cowlitzUrl,
        waParse,
        source,
        waInv,
      ),
    ).toBeNull();
    expect(
      resolveEnhancedCounty(
        'WA',
        makeWaTally('Cowlitz County Assessor Clark County'),
        general,
        cowlitzUrl,
        waParse,
        source,
        waInv,
      ),
    ).toBeNull();
    // Unmodified matching Cowlitz County Assessor resolves cleanly.
    expect(
      resolveEnhancedCounty(
        'WA',
        makeWaTally('Cowlitz County Assessor'),
        general,
        cowlitzUrl,
        waParse,
        source,
        waInv,
      ),
    ).toEqual({
      officeSlug: 'wa-cowlitz-county-assessor',
      kind: 'general',
      party: null,
      electionKey: 'el-assessor',
    });
  });
});
