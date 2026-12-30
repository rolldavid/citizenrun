import { describe, expect, it } from 'vitest';
import { foldUnitName, placeGroup, resolveInventoryContest } from './resolve.ts';
import type { InventoryOfficeRef, UnitIndexEntry } from './resolve.ts';
import { loadLocalContestRules } from './rules.ts';

const allRules = await loadLocalContestRules();
const rules = allRules.filter((r) => ['DE', 'VT'].includes(r.state));
function unit(key: string, name: string, code: string): UnitIndexEntry {
  return {
    key,
    kind: code ? 'county' : 'city',
    name,
    folded: foldUnitName(name, []),
    active: true,
    countyGeoids: code ? [code] : [],
  };
}
function typedUnit(
  key: string,
  kind: UnitIndexEntry['kind'],
  name: string,
  code = '',
): UnitIndexEntry {
  return {
    key,
    kind,
    name,
    folded: foldUnitName(name, []),
    active: true,
    countyGeoids: code ? [code] : [],
  };
}
const units = [
  unit('census:101811', 'New Castle County', '10003'),
  unit('census:124143', 'Kent County', '10001'),
  unit('census:193140', 'Sussex County', '10005'),
  unit('census:161529', 'Wilmington city', ''),
  unit('census:910001', 'Addison County', '50001'),
];
const group = {
  source: 'de-sos-results',
  officeText: '',
  districtText: null,
  jurisdictionText: null,
  countyFips: null,
};
describe('Delaware and Vermont inventory mapping', () => {
  it('keeps Delaware district and county boundaries and excludes bare or ambiguous titles', () => {
    const de = (officeText: string) => placeGroup({ ...group, officeText }, rules, units, 'DE');
    for (const [title, key] of [
      ['New Castle County Council District 12', 'DE|census:101811|county-commission|12'],
      ['KC Levy Court District 3', 'DE|census:124143|county-commission|3'],
      ['Sussex County Council District 1', 'DE|census:193140|county-commission|1'],
      ['Wilm City Council District 8', 'DE|census:161529|city-council|8'],
      ['New Castle County Executive', 'DE|census:101811|county-executive|all'],
      ['Kent County Register of Wills', 'DE|census:124143|county-row-other|all'],
      ['City of Wilmington Mayor', 'DE|census:161529|mayor|all'],
      ['Wilmington City Council at Large', 'DE|census:161529|city-council|all'],
    ] as const)
      expect(de(title)).toMatchObject({ key });
    for (const title of [
      'Wilm City Council District 9',
      'Levy Court District 4',
      'NC County Council District 1',
      'New Castle County Council District 13',
      'SC Sheriff Deputy',
      'State Representative District 3',
    ])
      expect(de(title)).toHaveProperty('reason');
  });
  it('uses the Vermont export district or the MEDSL county code, never the reporting town', () => {
    for (const [officeText, type] of [
      ['Sheriff', 'sheriff'],
      ["State's Attorney", 'district-attorney'],
      ['High Bailiff', 'county-row-other'],
      ['Probate Judge', 'trial-judge'],
    ] as const) {
      const row = {
        ...group,
        source: 'vt-sos-results',
        officeText,
        districtText: 'Addison',
        jurisdictionText: 'Albany',
      };
      const key = 'VT|census:910001|' + type + '|all';
      expect(placeGroup(row, rules, units, 'VT')).toMatchObject({ key });
      expect(placeGroup({ ...row, districtText: null }, rules, units, 'VT')).toHaveProperty(
        'reason',
      );
      const medsl = {
        ...row,
        source: 'medsl',
        officeText: officeText.toUpperCase(),
        districtText: null,
      };
      expect(placeGroup({ ...medsl, countyFips: '50001' }, rules, units, 'VT')).toMatchObject({
        key,
      });
      expect(placeGroup(medsl, rules, units, 'VT')).toHaveProperty('reason');
    }
  });
  it('requires the exact probate title even when the only other office is an assistant judge', () => {
    const row = {
      ...group,
      source: 'vt-sos-results',
      officeText: 'Probate Judge',
      districtText: 'Addison',
    };
    const other: InventoryOfficeRef = {
      slug: 'assistant',
      identity: 'fixture',
      jurisdiction_key: 'census:910001',
      office_type_id: 'trial-judge',
      district_key: 'tiger:county:50001',
      title: 'Addison County Assistant Judge',
    };
    const resolve = (offices: InventoryOfficeRef[]) =>
      resolveInventoryContest(row, { state: 'VT', rules, units, offices });
    const probate = { ...other, title: 'Addison County Probate Judge', slug: 'probate' };
    expect(resolve([other])).toHaveProperty('reason');
    expect(resolve([other, probate])).toMatchObject({ officeSlug: 'probate' });
    expect(resolve([probate, { ...probate, slug: 'ambiguous' }])).toHaveProperty('reason');
  });
});

describe('MEDSL expansion rules for newly covered states and widened measured forms', () => {
  const expandedUnits: readonly UnitIndexEntry[] = [
    ...units,
    typedUnit('census:920001', 'county', 'Shelby County', '01117'),
    typedUnit('census:920002', 'county', 'Pulaski County', '05119'),
    typedUnit('census:920003', 'city', 'Fayetteville city', '05143'),
    typedUnit('census:920004', 'city', 'Camden city', '05103'),
    typedUnit('census:920005', 'township', 'Avon town', '09003'),
    typedUnit('census:920006', 'county', 'Pasco County', '12101'),
    typedUnit('census:920007', 'county', 'Palm Beach County', '12099'),
    typedUnit('census:920008', 'school_district', 'Alachua County School District', '12001'),
    typedUnit('census:920009', 'county', 'Jefferson County', '21111'),
    typedUnit('census:920010', 'city', 'Louisville/Jefferson County metro government', '21111'),
    typedUnit('census:920011', 'city', 'Lexington-Fayette urban county', '21067'),
    typedUnit('census:920012', 'city', 'Hopkinsville city', '21047'),
    typedUnit('census:920013', 'city', 'Corinth city', '21081'),
    typedUnit('census:920014', 'city', 'Walton city', '21015'),
    typedUnit('census:920015', 'county', 'Cass County', '38017'),
    typedUnit('census:920016', 'county', 'Belknap County', '33001'),
    typedUnit('census:920017', 'city', 'Tulsa city', '40143'),
    typedUnit(
      'census:920018',
      'special_district',
      'West Multnomah Soil and Water Conservation District',
      '41051',
    ),
    typedUnit('census:920019', 'city', 'Corvallis city', '41003'),
    typedUnit('census:920020', 'city', 'Tualatin city', '41067'),
    typedUnit('census:920021', 'city', 'Gaston city', '41067'),
    typedUnit('census:920022', 'special_district', "Clatskanie People's Utility District", '41009'),
    typedUnit('census:920023', 'city', 'Warwick city', '44003'),
    typedUnit('census:920024', 'city', 'Cranston city', '44007'),
    typedUnit('census:920025', 'township', 'Cumberland town', '44007'),
    typedUnit('census:920026', 'school_district', 'Providence School District', '44007'),
    typedUnit('census:920027', 'county', 'Bergen County', '34003'),
    typedUnit('census:920028', 'city', 'Roselle borough', '34039'),
    typedUnit('census:920029', 'city', 'North Wildwood city', '34009'),
    typedUnit('census:920030', 'city', 'Mesquite city', '32003'),
    typedUnit('census:920031', 'city', 'Las Vegas city', '32003'),
    typedUnit('census:920032', 'county', 'Albany County', '36001'),
    typedUnit('census:920033', 'county', 'Kanawha County', '54039'),
    typedUnit('census:920034', 'county', 'Missoula County', '30063'),
  ];

  const medsl = (
    state: string,
    officeText: string,
    opts: {
      districtText?: string | null;
      jurisdictionText?: string | null;
      countyFips?: string | null;
    } = {},
  ) =>
    placeGroup(
      {
        source: 'medsl',
        officeText,
        districtText: opts.districtText ?? null,
        jurisdictionText: opts.jurisdictionText ?? null,
        countyFips: opts.countyFips ?? null,
      },
      allRules,
      expandedUnits,
      state,
    );

  it('places verified MEDSL local contests in AL, AR, CT, DE, FL, KY, ND, NH, OK, OR and RI', () => {
    expect(medsl('AL', 'MEMBER, SHELBY COUNTY COMMISSION', { districtText: '003' })).toMatchObject({
      key: 'AL|census:920001|county-commission|003',
    });
    expect(
      medsl('AR', 'JUSTICE OF THE PEACE', { districtText: '007', countyFips: '05119' }),
    ).toMatchObject({ key: 'AR|census:920002|county-commission|007' });
    expect(
      medsl('AR', 'CITY OF FAYETTEVILLE CITY COUNCIL', { districtText: 'WARD 4 POSITION 2' }),
    ).toMatchObject({ key: 'AR|census:920003|city-council|ward-4-position-2' });
    expect(
      medsl('AR', 'CITY OF CAMDEN ALDERMAN', { districtText: 'WARD 1 POSITION 2' }),
    ).toMatchObject({ key: 'AR|census:920004|city-council|ward-1-position-2' });
    expect(medsl('CT', 'REGISTRAR OF VOTERS', { jurisdictionText: 'AVON' })).toMatchObject({
      key: 'CT|census:920005|township-officer|all',
    });
    expect(
      medsl('DE', 'NEWCASTLE COUNTY COUNCIL', { districtText: '008', countyFips: '10003' }),
    ).toMatchObject({ key: 'DE|census:101811|county-commission|008' });
    expect(
      medsl('DE', 'SUSSEX COUNTY COUNCIL', { districtText: '002', countyFips: '10005' }),
    ).toMatchObject({ key: 'DE|census:193140|county-commission|002' });
    expect(
      medsl('DE', 'KENT COUNTY LEVY COURT', { districtText: '003', countyFips: '10001' }),
    ).toMatchObject({ key: 'DE|census:124143|county-commission|003' });
    expect(medsl('DE', 'WILMINGTON CITY COUNCIL', { districtText: '007' })).toMatchObject({
      key: 'DE|census:161529|city-council|007',
    });
    expect(medsl('DE', 'WILMINGTON CITY COUNCIL', { districtText: 'AT-LARGE' })).toMatchObject({
      key: 'DE|census:161529|city-council|all',
    });
    expect(medsl('FL', 'SHERIFF', { countyFips: '12101' })).toMatchObject({
      key: 'FL|census:920006|sheriff|all',
    });
    expect(medsl('FL', 'TAX COLLECTOR', { countyFips: '12101' })).toMatchObject({
      key: 'FL|census:920006|county-treasurer|all',
    });
    expect(medsl('FL', 'PROPERTY APPRAISER', { countyFips: '12101' })).toMatchObject({
      key: 'FL|census:920006|county-assessor|all',
    });
    expect(
      medsl('FL', 'CLERK OF THE CIRCUIT COURT AND COMPTROLLER', { countyFips: '12101' }),
    ).toMatchObject({ key: 'FL|census:920006|county-row-other|all' });
    expect(medsl('FL', 'SUPERINTENDENT OF SCHOOLS', { jurisdictionText: 'ALACHUA' })).toMatchObject(
      { key: 'FL|census:920008|school-superintendent|all' },
    );
    expect(
      medsl('FL', 'PASCO COUNTY COMMISSIONER', { districtText: '3', countyFips: '12101' }),
    ).toMatchObject({ key: 'FL|census:920006|county-commission|3' });
    expect(
      medsl('FL', 'PALM BEACH BOARD OF COUNTY COMMISSIONERS', {
        districtText: '5',
        countyFips: '12099',
      }),
    ).toMatchObject({ key: 'FL|census:920007|county-commission|5' });
    expect(medsl('KY', 'SHERIFF', { countyFips: '21111' })).toMatchObject({
      key: 'KY|census:920009|sheriff|all',
    });
    expect(medsl('KY', 'JEFFERSON COUNTY COMMISSIONER', { districtText: 'B' })).toMatchObject({
      key: 'KY|census:920009|county-commission|b',
    });
    expect(
      medsl('KY', 'LOUISVILLE METRO COUNCIL', {
        districtText: '18TH DISTRICT',
        jurisdictionText: 'JEFFERSON',
      }),
    ).toMatchObject({ key: 'KY|census:920010|city-council|district-18' });
    expect(
      medsl('KY', 'URBAN COUNTY COUNCIL', { districtText: '005', jurisdictionText: 'FAYETTE' }),
    ).toMatchObject({ key: 'KY|census:920011|city-council|005' });
    expect(medsl('KY', 'HOPKINSVILLE CITY COUNCIL', { districtText: '009' })).toMatchObject({
      key: 'KY|census:920012|city-council|009',
    });
    expect(medsl('KY', 'CORINTH CITY COMMISSIONER')).toMatchObject({
      key: 'KY|census:920013|city-council|all',
    });
    expect(medsl('KY', 'WALTON MAYOR')).toMatchObject({ key: 'KY|census:920014|mayor|all' });
    expect(medsl('ND', "COUNTY STATE'S ATTORNEY", { countyFips: '38017' })).toMatchObject({
      key: 'ND|census:920015|district-attorney|all',
    });
    expect(
      medsl('NH', 'TREASURER', { districtText: 'STATEWIDE', countyFips: '33001' }),
    ).toMatchObject({ key: 'NH|census:920016|county-treasurer|all' });
    expect(
      medsl('NH', 'ATTORNEY', { districtText: 'STATEWIDE', countyFips: '33001' }),
    ).toMatchObject({ key: 'NH|census:920016|district-attorney|all' });
    expect(medsl('OK', 'MAYOR CITY OF TULSA')).toMatchObject({
      key: 'OK|census:920017|mayor|all',
    });
    expect(
      medsl('OR', 'WEST MULTNOMAH SOIL AND WATER CONSERVATION DISTRICT DIRECTOR', {
        districtText: 'ZONE 3',
      }),
    ).toMatchObject({ key: 'OR|census:920018|soil-water-conservation-board|zone-3' });
    expect(
      medsl('OR', 'WEST MULTNOMAH SOIL AND WATER CONSERVATION DISTRICT DIRECTOR', {
        districtText: 'AT-LARGE',
      }),
    ).toMatchObject({ key: 'OR|census:920018|soil-water-conservation-board|all' });
    expect(medsl('OR', 'CORVALLIS CITY COUNCIL', { districtText: 'WARD 6' })).toMatchObject({
      key: 'OR|census:920019|city-council|ward-6',
    });
    expect(medsl('OR', 'TUALATIN COUNCIL MEMBER', { districtText: 'POSITION 4' })).toMatchObject({
      key: 'OR|census:920020|city-council|position-4',
    });
    expect(medsl('OR', 'GASTON COUNCILOR', { districtText: 'POSITION 2' })).toMatchObject({
      key: 'OR|census:920021|city-council|position-2',
    });
    expect(medsl('OR', 'CLATSKANIE PUD DIRECTOR', { districtText: '003' })).toMatchObject({
      key: 'OR|census:920022|public-power-board|003',
    });
    expect(medsl('RI', 'COUNCIL WARWICK', { districtText: '007' })).toMatchObject({
      key: 'RI|census:920023|city-council|007',
    });
    expect(medsl('RI', 'COUNCIL CITY OF CRANSTON', { districtText: 'CITYWIDE' })).toMatchObject({
      key: 'RI|census:920024|city-council|all',
    });
    expect(medsl('RI', 'MAYOR CITY OF WARWICK')).toMatchObject({
      key: 'RI|census:920023|mayor|all',
    });
    expect(medsl('RI', 'TOWN COUNCIL CUMBERLAND', { districtText: '004' })).toMatchObject({
      key: 'RI|census:920025|township-board|004',
    });
    expect(medsl('RI', 'SCHOOL BOARD PROVIDENCE', { districtText: '002' })).toMatchObject({
      key: 'RI|census:920026|school-board|002',
    });
    expect(medsl('RI', 'FIRE COMMITTEE CUMBERLAND', { districtText: '005' })).toMatchObject({
      key: 'RI|census:920025|township-officer|005',
    });
    expect(medsl('RI', 'TOWN COUNCIL NEW SHOREHAM')).toMatchObject({ reason: 'no_rule' });
    expect(medsl('DE', 'KENT COUNTY REGISTER OF WILLS')).toMatchObject({ reason: 'no_rule' });
  });

  it('places widened measured MEDSL variants in MT, NJ, NV, NY and WV', () => {
    expect(medsl('MT', 'CLERK & RECORDER', { countyFips: '30063' })).toMatchObject({
      key: 'MT|census:920034|county-clerk|all',
    });
    expect(medsl('MT', 'COUNTY CLERK OF COURT', { countyFips: '30063' })).toMatchObject({
      key: 'MT|census:920034|county-row-other|all',
    });
    expect(medsl('MT', 'SUPERINTENDENT OF SCHOOLS', { countyFips: '30063' })).toMatchObject({
      key: 'MT|census:920034|school-superintendent|all',
    });
    expect(medsl('NJ', 'BERGEN MEMBERS OF THE BOARD OF COUNTY COMMISSIONERS')).toMatchObject({
      key: 'NJ|census:920027|county-commission|all',
    });
    expect(medsl('NJ', 'COUNCIL MEMBER BOROUGH OF ROSELLE', { districtText: '005' })).toMatchObject(
      { key: 'NJ|census:920028|city-council|005' },
    );
    expect(
      medsl('NJ', 'MEMBER OF THE COUNCIL -CITY OF NORTH WILDWOOD', { districtText: '001' }),
    ).toMatchObject({ key: 'NJ|census:920029|city-council|001' });
    expect(
      medsl('NV', 'CITY OF MESQUITE, COUNCILMEMBER', { districtText: 'SEAT 2' }),
    ).toMatchObject({ key: 'NV|census:920030|city-council|seat-2' });
    expect(medsl('NV', 'CITY OF LAS VEGAS, COUNCILMAN', { districtText: 'WARD 5' })).toMatchObject({
      key: 'NV|census:920031|city-council|ward-5',
    });
    expect(medsl('NY', 'DISTRICT ATTORNEY', { countyFips: '36001' })).toMatchObject({
      key: 'NY|census:920032|district-attorney|all',
    });
    expect(medsl('WV', 'KANAWHA COUNTY COMMISSIONER', { countyFips: '54039' })).toMatchObject({
      key: 'WV|census:920033|county-commission|all',
    });
    expect(medsl('WV', 'KANAWHA COUNTY CIRCUIT CLERK', { countyFips: '54039' })).toMatchObject({
      key: 'WV|census:920033|county-row-other|all',
    });
  });

  it('resolves New England comma-titled offices and Wilmington at-large council without false matches', () => {
    const wilmOffices: InventoryOfficeRef[] = [
      {
        slug: 'de-wilmington-president',
        identity: 'census:161529|president|tiger:place:1077580',
        jurisdiction_key: 'census:161529',
        office_type_id: 'city-council',
        district_key: 'tiger:place:1077580',
        title: 'President of City Council, Wilmington city',
      },
      {
        slug: 'de-wilmington-at-large',
        identity: 'census:161529|at-large|tiger:place:1077580',
        jurisdiction_key: 'census:161529',
        office_type_id: 'city-council',
        district_key: 'tiger:place:1077580',
        title: 'City Council member at large, Wilmington city',
      },
      {
        slug: 'de-wilmington-d7',
        identity: 'census:161529|d7|parent_fallback:census:161529:district-7',
        jurisdiction_key: 'census:161529',
        office_type_id: 'city-council',
        district_key: 'parent_fallback:census:161529:district-7',
        title: 'City Council member, Wilmington city District 7',
      },
    ];
    expect(
      resolveInventoryContest(
        {
          source: 'medsl',
          officeText: 'WILMINGTON CITY COUNCIL',
          districtText: 'AT-LARGE',
          jurisdictionText: 'NEW CASTLE',
          countyFips: '10003',
        },
        { state: 'DE', rules: allRules, units: expandedUnits, offices: wilmOffices },
      ),
    ).toEqual({ key: 'DE|census:161529|city-council|all', officeSlug: 'de-wilmington-at-large' });
    expect(
      resolveInventoryContest(
        {
          source: 'medsl',
          officeText: 'WILMINGTON CITY COUNCIL',
          districtText: '007',
          jurisdictionText: 'NEW CASTLE',
          countyFips: '10003',
        },
        { state: 'DE', rules: allRules, units: expandedUnits, offices: wilmOffices },
      ),
    ).toEqual({ key: 'DE|census:161529|city-council|007', officeSlug: 'de-wilmington-d7' });

    const ctOffices: InventoryOfficeRef[] = [
      {
        slug: 'ct-avon-registrar',
        identity: 'census:920005|registrar|tiger:cousub:0900302060',
        jurisdiction_key: 'census:920005',
        office_type_id: 'township-officer',
        district_key: 'tiger:cousub:0900302060',
        title: 'Registrar of voters, Avon town',
      },
      {
        slug: 'ct-avon-clerk',
        identity: 'census:920005|clerk|tiger:cousub:0900302060',
        jurisdiction_key: 'census:920005',
        office_type_id: 'township-officer',
        district_key: 'tiger:cousub:0900302060',
        title: 'Town clerk, Avon town',
      },
    ];
    expect(
      resolveInventoryContest(
        {
          source: 'medsl',
          officeText: 'REGISTRAR OF VOTERS',
          districtText: null,
          jurisdictionText: 'AVON',
          countyFips: '09003',
        },
        { state: 'CT', rules: allRules, units: expandedUnits, offices: ctOffices },
      ),
    ).toEqual({ key: 'CT|census:920005|township-officer|all', officeSlug: 'ct-avon-registrar' });
  });

  it('places Wave 3 state-results and MEDSL local rules for AL, CT, RI, MI, KS, and WI', () => {
    const wave3Units: readonly UnitIndexEntry[] = [
      typedUnit('census:930001', 'county', 'Autauga County', '01001'),
      typedUnit('census:930002', 'township', 'Bethel town', '09001'),
      typedUnit('census:930003', 'city', 'Ansonia city', '09009'),
      typedUnit('census:930004', 'township', 'Barrington town', '44001'),
      typedUnit('census:930005', 'city', 'Central Falls city', '44007'),
      typedUnit('census:930006', 'city', 'Novi city', '26125'),
      typedUnit('census:930007', 'county', 'Johnson County', '20091'),
      typedUnit('census:930008', 'county', 'Dane County', '55025'),
    ];
    expect(
      placeGroup(
        {
          source: 'al-sos-results',
          officeText: 'MEMBER, AUTAUGA COUNTY COMMISSION, DISTRICT NO. 3',
          districtText: null,
          jurisdictionText: 'Autauga',
          countyFips: null,
        },
        allRules,
        wave3Units,
        'AL',
      ),
    ).toMatchObject({ key: 'AL|census:930001|county-commission|3' });
    expect(
      placeGroup(
        {
          source: 'ct-sots-results',
          officeText: 'Board of Assessment Appeals',
          districtText: 'Bethel',
          jurisdictionText: 'Bethel',
          countyFips: null,
        },
        allRules,
        wave3Units,
        'CT',
      ),
    ).toMatchObject({ key: 'CT|census:930002|township-officer|all' });
    expect(
      placeGroup(
        {
          source: 'ct-sots-results',
          officeText: 'Board of Aldermen/women',
          districtText: '1',
          jurisdictionText: 'Ansonia',
          countyFips: null,
        },
        allRules,
        wave3Units,
        'CT',
      ),
    ).toMatchObject({ key: 'CT|census:930003|city-council|1' });
    expect(
      placeGroup(
        {
          source: 'ri-boe-results',
          officeText: 'Moderator TOWN OF BARRINGTON',
          districtText: 'Town of Barrington',
          jurisdictionText: 'Barrington',
          countyFips: null,
        },
        allRules,
        wave3Units,
        'RI',
      ),
    ).toMatchObject({ key: 'RI|census:930004|township-officer|all' });
    expect(
      placeGroup(
        {
          source: 'ri-boe-results',
          officeText: 'Non-Partisan City Council Central Falls Ward 1',
          districtText: 'Central Falls Ward 1',
          jurisdictionText: 'Central Falls',
          countyFips: null,
        },
        allRules,
        wave3Units,
        'RI',
      ),
    ).toMatchObject({ key: 'RI|census:930005|city-council|1' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'Mayor City of Novi',
          districtText: null,
          jurisdictionText: 'Oakland',
          countyFips: '26125',
        },
        allRules,
        wave3Units,
        'MI',
      ),
    ).toMatchObject({ key: 'MI|census:930006|mayor|all' });
    expect(
      placeGroup(
        {
          source: 'medsl',
          officeText: 'COUNTY COMMISSIONER',
          districtText: '3',
          jurisdictionText: 'JOHNSON',
          countyFips: '20091',
        },
        allRules,
        wave3Units,
        'KS',
      ),
    ).toMatchObject({ key: 'KS|census:930007|county-commission|3' });
    expect(
      placeGroup(
        {
          source: 'medsl',
          officeText: 'CLERK OF CIRCUIT COURT',
          districtText: null,
          jurisdictionText: 'DANE',
          countyFips: '55025',
        },
        allRules,
        wave3Units,
        'WI',
      ),
    ).toMatchObject({ key: 'WI|census:930008|county-row-other|all' });
  });

  it('places widened local-contests rules for TX, IL, MI, AL, and CA county/state exports', () => {
    const localUnits: readonly UnitIndexEntry[] = [
      typedUnit('census:940001', 'county', 'Travis County', '48453'),
      typedUnit('census:940002', 'county', 'Sangamon County', '17167'),
      typedUnit('census:940003', 'county', 'Williamson County', '17199'),
      typedUnit('census:940004', 'county', 'Macomb County', '26099'),
      typedUnit('census:940005', 'city', 'Warren city', '26099'),
      typedUnit('census:940006', 'school_district', 'Utica Community Schools', '26099'),
      typedUnit('census:940007', 'county', 'Shelby County', '01117'),
      typedUnit('census:940008', 'county', 'San Diego County', '06073'),
    ];
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'Travis County Sheriff - Democratic Party',
          districtText: null,
          jurisdictionText: 'Travis',
          countyFips: '48453',
        },
        allRules,
        localUnits,
        'TX',
      ),
    ).toMatchObject({ key: 'TX|census:940001|sheriff|all' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'County Commissioner, Pct. 2 - Republican Party',
          districtText: null,
          jurisdictionText: 'Travis',
          countyFips: '48453',
        },
        allRules,
        localUnits,
        'TX',
      ),
    ).toMatchObject({ key: 'TX|census:940001|county-commission|2' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'CLERK OF THE CIRCUIT COURT (4 Year Term) - Democratic Party',
          districtText: null,
          jurisdictionText: 'Sangamon',
          countyFips: '17167',
        },
        allRules,
        localUnits,
        'IL',
      ),
    ).toMatchObject({ key: 'IL|census:940002|county-row-other|all' });
    expect(
      placeGroup(
        {
          source: 'enhanced-voting',
          officeText: 'COUNTY SHERIFF -',
          districtText: null,
          jurisdictionText: 'Williamson County',
          countyFips: '17199',
        },
        allRules,
        localUnits,
        'IL',
      ),
    ).toMatchObject({ key: 'IL|census:940003|sheriff|all' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'County Commissioner District 3 - Democratic Party',
          districtText: null,
          jurisdictionText: 'Macomb',
          countyFips: '26099',
        },
        allRules,
        localUnits,
        'MI',
      ),
    ).toMatchObject({ key: 'MI|census:940004|county-commission|3' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'Public Works Commissioner - Republican Party',
          districtText: null,
          jurisdictionText: 'Macomb',
          countyFips: '26099',
        },
        allRules,
        localUnits,
        'MI',
      ),
    ).toMatchObject({ key: 'MI|census:940004|county-row-other|all' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'City of Warren City Clerk',
          districtText: null,
          jurisdictionText: 'Macomb',
          countyFips: '26099',
        },
        allRules,
        localUnits,
        'MI',
      ),
    ).toMatchObject({ key: 'MI|census:940005|city-officer|all|clerk' });
    expect(
      placeGroup(
        {
          source: 'clarity-enr',
          officeText: 'Board of Education Member Utica Community Schools',
          districtText: null,
          jurisdictionText: 'Macomb',
          countyFips: '26099',
        },
        allRules,
        localUnits,
        'MI',
      ),
    ).toMatchObject({ key: 'MI|census:940006|school-board|all' });
    expect(
      placeGroup(
        {
          source: 'al-sos-results',
          officeText: 'SHELBY COUNTY COMMISSION, DISTRICT 3',
          districtText: null,
          jurisdictionText: 'Shelby',
          countyFips: null,
        },
        allRules,
        localUnits,
        'AL',
      ),
    ).toMatchObject({ key: 'AL|census:940007|county-commission|3' });
    expect(
      placeGroup(
        {
          source: 'ca-county-results',
          officeText: 'MEMBER, BOARD OF SUPERVISORS DISTRICT NO. 4',
          districtText: null,
          jurisdictionText: 'San Diego County',
          countyFips: '06073',
        },
        allRules,
        localUnits,
        'CA',
      ),
    ).toMatchObject({ key: 'CA|census:940008|county-commission|4' });
  });

  it('places widened OR MEDSL county/municipal/special-district and PA Clarity municipal/school contests while rejecting ambiguous or excluded ones', () => {
    const orPaUnits = [
      {
        key: 'census:950001',
        kind: 'county' as const,
        name: 'Pine County',
        folded: foldUnitName('Pine County', []),
        countyGeoids: ['41051'],
        active: true,
      },
      {
        key: 'census:950002',
        kind: 'city' as const,
        name: 'Riverport city',
        folded: foldUnitName('Riverport city', []),
        countyGeoids: ['41051'],
        active: true,
      },
      {
        key: 'census:950003',
        kind: 'school_district' as const,
        name: 'Riverport Community College District',
        folded: foldUnitName('Riverport Community College District', []),
        countyGeoids: ['41051'],
        active: true,
      },
      {
        key: 'census:950004',
        kind: 'special_district' as const,
        name: 'Cedar Valley Rural Fire Protection District',
        folded: foldUnitName('Cedar Valley Rural Fire Protection District', []),
        countyGeoids: ['41051'],
        active: true,
      },
      {
        key: 'census:950005',
        kind: 'special_district' as const,
        name: 'Oak Creek Domestic Water Supply District',
        folded: foldUnitName('Oak Creek Domestic Water Supply District', []),
        countyGeoids: ['41051'],
        active: true,
      },
      {
        key: 'census:950006',
        kind: 'city' as const,
        name: 'Aspinwall borough',
        folded: foldUnitName('Aspinwall borough', []),
        countyGeoids: ['42003'],
        active: true,
      },
      {
        key: 'census:950007',
        kind: 'township' as const,
        name: 'Fawn township',
        folded: foldUnitName('Fawn township', []),
        countyGeoids: ['42003'],
        active: true,
      },
      {
        key: 'census:950008',
        kind: 'school_district' as const,
        name: 'Shaler Area School District',
        folded: foldUnitName('Shaler Area School District', []),
        countyGeoids: ['42003'],
        active: true,
      },
    ];
    const placeOr = (officeText: string, districtText: string | null = null) =>
      placeGroup(
        {
          source: 'medsl',
          officeText,
          districtText,
          jurisdictionText: 'PINE',
          countyFips: '41051',
        },
        allRules,
        orPaUnits,
        'OR',
      );
    expect(placeOr('PINE COUNTY COMMISSIONER, POSITION 2')).toMatchObject({
      key: 'OR|census:950001|county-commission|all',
    });
    expect(placeOr('COUNTY JUDGE')).toMatchObject({
      key: 'OR|census:950001|county-executive|all',
    });
    expect(placeOr('COUNTY SHERIFF')).toMatchObject({ key: 'OR|census:950001|sheriff|all' });
    expect(placeOr('COUNTY CLERK AND RECORDER')).toMatchObject({
      key: 'OR|census:950001|county-clerk|all',
    });
    expect(placeOr('COUNTY ASSESSOR')).toMatchObject({
      key: 'OR|census:950001|county-assessor|all',
    });
    expect(placeOr('COUNTY TREASURER')).toMatchObject({
      key: 'OR|census:950001|county-treasurer|all',
    });
    expect(placeOr('DISTRICT ATTORNEY')).toMatchObject({
      key: 'OR|census:950001|district-attorney|all',
    });
    expect(placeOr('MAYOR, CITY OF RIVERPORT')).toMatchObject({
      key: 'OR|census:950002|mayor|all',
    });
    expect(placeOr('CITY OF RIVERPORT AUDITOR')).toMatchObject({
      key: 'OR|census:950002|city-officer|all|auditor',
    });
    expect(placeOr('RIVERPORT COMMUNITY COLLEGE DISTRICT ZONE 3')).toMatchObject({
      key: 'OR|census:950003|community-college-board|all',
    });
    expect(placeOr('CEDAR VALLEY RFPD DIRECTOR POSITION 1')).toMatchObject({
      key: 'OR|census:950004|fire-district-board|all',
    });
    expect(placeOr('OAK CREEK DOMESTIC WATER SUPPLY DISTRICT COMMISSIONER')).toMatchObject({
      key: 'OR|census:950005|water-district-board|all',
    });
    // Negative OR checks: Metro/Port/State offices never match county or city rules.
    expect(placeOr('METRO COUNCILOR')).toMatchObject({ reason: 'no_rule' });
    expect(placeOr('PORT OF RIVERPORT COMMISSIONER')).toMatchObject({ reason: 'no_rule' });

    const placePa = (officeText: string) =>
      placeGroup(
        {
          source: 'clarity-enr',
          officeText,
          districtText: null,
          jurisdictionText: 'Allegheny',
          countyFips: '42003',
        },
        allRules,
        orPaUnits,
        'PA',
      );
    expect(placePa('DEM - Mayor - Aspinwall Boro (4 Year Term) (Vote for 1)')).toMatchObject({
      key: 'PA|census:950006|mayor|all',
    });
    expect(placePa('Member of Council, Borough of Aspinwall (Vote for 4)')).toMatchObject({
      key: 'PA|census:950006|city-council|all',
    });
    expect(placePa('Democratic Township Supervisor - Fawn Twp (6 Yr Term)')).toMatchObject({
      key: 'PA|census:950007|township-board|all',
    });
    expect(placePa('Board of School Directors - Shaler Area SD (Vote for 4)')).toMatchObject({
      key: 'PA|census:950008|school-board|all',
    });
    // Warded borough council seats place onto their numbered ward, never at-large (`all`).
    expect(placePa('Member of Council Aspinwall Ward 1')).toMatchObject({
      key: 'PA|census:950006|city-council|1',
      label: '1',
    });
    // Negative PA checks: excluded home-rule cities and state Auditor General stay unplaced.
    expect(placePa('Mayor - Pittsburgh (4 Year Term)')).toMatchObject({ reason: 'no_rule' });
    expect(placePa('Auditor General')).toMatchObject({ reason: 'no_rule' });
  });
});
