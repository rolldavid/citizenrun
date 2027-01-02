import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  COLORADO_COUNTY_COUNT,
  SPDPID_PARTY_COLUMNS,
  SdHeaderError,
  SdHolderRowSchema,
  TX_DISTRICT_NAME_ALIASES,
  districtCountySuffixKey,
  districtFallbackKey,
  districtNameKey,
  dolaDistricts,
  hasDistrictKindConflict,
  holderName,
  joinColoradoDolaByLgId,
  linkSdHolders,
  parseSpdpidEntryDate,
  readDolaCounties,
  readDolaGovernments,
  readDolaOfficials,
  readSpdpidBoard,
  readSpdpidCounties,
  readSpdpidReports,
  repairCoDistrictSiteUrl,
  resolveTxDistrictTermEnd,
  sdHolderProof,
  sdSiteCandidates,
  siteUrl,
  spdpidRoster,
  stopBeforeCommunityAuthorityHeading,
  termDate,
  texasCountyGeoid,
} from './sd-rosters.ts';
import type { SdDistrict, SdHolderRow, SdOffice, SdUnit } from './sd-rosters.ts';

// Every name, district, site and contact value below is a made-up fixture.
const body = (lines: readonly string[]) => Readable.from([Buffer.from(`${lines.join('\n')}\n`)]);

const FIXTURE_EMAIL = 'fixture.director@example.org';
const FIXTURE_PHONE = '512-555-0142';
const FIXTURE_STREET = '100 Fixture Lane';
const PERSONAL = [FIXTURE_EMAIL, FIXTURE_PHONE, FIXTURE_STREET, '555-0142', 'example.org'];

function expectNoPersonalData(value: unknown): void {
  const json = JSON.stringify(value);
  for (const piece of PERSONAL) {
    expect(json).not.toContain(piece);
  }
}

const ENTITY_HEADER =
  'id,spd_publ_id,spd_ent_rpt_id,ent_dis_nm,rpt_yr,tp_id,city_nm,cnty_cd,wbst_url_tx,ostd_bond_cd,ent_ty_tx,etry_ts,ent_sta_cd';
const ENTITY = [
  ENTITY_HEADER,
  '1,900001,"R-2024","Fixture County MUD No. 7","2024",1,"FIXTURE CITY",127,"www.fixture-mud7.org","N","Municipal Utility District","2024-02-01 10:00:00","ACTIVE"',
  '2,900001,"R-2025","Fixture County MUD No. 7","2025",1,"FIXTURE CITY",127,"www.fixture-mud7.org","N","Municipal Utility District","2025-02-01 10:00:00","ACTIVE"',
  '3,900002,"R-B-2025","Fixture Hospital District","2025",2,"FIXTURE TOWN",1,"","N","Hospital District","2025-03-01 09:00:00","ACTIVE"',
  '4,900003,"R-C-2025","Fixture Closed District","2025",3,"FIXTURE TOWN",1,"www.fixture-closed.org","N","Water District","2025-03-01 09:00:00","INACTIVE"',
];
const COUNTY = [
  'id,spd_publ_id,spd_ent_rpt_id,ent_dis_nm,rpt_yr,cnty_ty_cd,cnty_cd',
  '1,900001,"R-2025","Fixture County MUD No. 7","2025","Primary",127',
  '2,900001,"R-2025","Fixture County MUD No. 7","2025","Secondry",104',
  '3,900002,"R-B-2025","Fixture Hospital District","2025","Primary",1',
];
const PARTY_HEADER =
  'id,spd_publ_id,spd_ent_rpt_id,ent_dis_nm,rpt_yr,rp_ty_cd,rp_cmpy_nm,rp_frst_nm,rp_mid_nm,rp_lst_nm,rp_titl_tx,email_ad_tx,wbst_url_tx,ph_nr,ph_extn_nr,cnty_cd,ad_ty_cd,ad_str_or_pob_tx,ad_addl_line_tx,city_nm,st_cd,ad_zp,ad_plus_4_zp';
const party = (
  id: number,
  publ: string,
  report: string,
  district: string,
  year: string,
  type: string,
  first: string,
  middle: string,
  last: string,
  title: string,
): string =>
  `${String(id)},${publ},"${report}","${district}","${year}","${type}","","${first}","${middle}","${last}","${title}","${FIXTURE_EMAIL}","","${FIXTURE_PHONE}","",0,"EntMail","${FIXTURE_STREET}","","FIXTURE CITY","TX","78700",""`;
const PARTY = [
  PARTY_HEADER,
  party(
    1,
    '900001',
    'R-2024',
    'Fixture County MUD No. 7',
    '2024',
    'BrdMem',
    'Old',
    '',
    'Director',
    'President',
  ),
  party(
    2,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'BrdMem',
    'Avery',
    'Q',
    'Fixture',
    'President',
  ),
  party(
    3,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'BrdMem',
    'Dr. Blake',
    '',
    'Sample Jr.',
    'Mr.',
  ),
  party(
    4,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'BrdMem',
    'Avery',
    'Q',
    'Fixture',
    'Secretary',
  ),
  party(
    5,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'BrdMem',
    'Vacant',
    '',
    '',
    'Director',
  ),
  party(
    6,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'BrdMem',
    'Seat',
    '',
    '4',
    'Director',
  ),
  party(
    7,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'Contact',
    'Casey',
    '',
    'Manager',
    'General Manager',
  ),
  party(
    8,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'TaxAsses',
    'Drew',
    '',
    'Assessor',
    '',
  ),
  party(
    9,
    '900001',
    'R-2025',
    'Fixture County MUD No. 7',
    '2025',
    'BrdMem',
    'Emery',
    '',
    'Example',
    `call ${FIXTURE_PHONE}`,
  ),
  party(
    10,
    '900002',
    'R-B-2024',
    'Fixture Hospital District',
    '2024',
    'BrdMem',
    'Finley',
    '',
    'Placeholder',
    'Board Member',
  ),
];

async function texasRoster() {
  return spdpidRoster({
    reports: await readSpdpidReports(body(ENTITY)),
    counties: await readSpdpidCounties(body(COUNTY)),
    board: await readSpdpidBoard(body(PARTY)),
    readOn: '2026-12-14',
  });
}

describe('district names', () => {
  it('folds abbreviations, numbers and No. so the roster and listing spellings meet', () => {
    const key = 'fixture county municipal utility district 7';
    expect(districtNameKey('Fixture County MUD No. 7')).toBe(key);
    expect(districtNameKey('FIXTURE COUNTY MUNICIPAL UTILITY DISTRICT NO. 007')).toBe(key);
    expect(districtNameKey('Fixture Co. M.U.D. #7')).not.toBe(key);
    expect(districtNameKey('Fixture Co MUD #7')).toBe(key);
    expect(districtNameKey('Fixture WCID 2')).toBe(
      'fixture water control and improvement district 2',
    );
    expect(districtNameKey('Ft. Sample Metro Dist 3')).toBe(
      districtNameKey('Fort Sample Metropolitan District No. 03'),
    );
    expect(districtNameKey('Fixture Co. LID #4')).toBe(
      districtNameKey('Fixture County Levee Improvement District 4'),
    );
    expect(districtNameKey('Sample Water&Sanitation Dist')).toBe(districtNameKey('Sample WSD'));
  });

  it('normalizes Colorado and special-district abbreviations, Roman numerals, apostrophes and slashes', () => {
    expect(districtNameKey("St. Mary's Metro Dist No. I")).toBe(
      districtNameKey('Saint Marys Metropolitan District 1'),
    );
    expect(districtNameKey('Fixture Meadows MD No. IV')).toBe(
      districtNameKey('Fixture Meadows Metropolitan District 4'),
    );
    expect(districtNameKey('I-25 Corridor Metro Dist')).toBe('i 25 corridor metropolitan district');
    expect(districtNameKey('Fixture Spgs Crk Water/Sanitation Dist')).toBe(
      districtNameKey('Fixture Springs Creek Water & Sanitation District'),
    );
    expect(districtNameKey('Fixture Co GID #2')).toBe(
      districtNameKey('Fixture County General Improvement District No. 2'),
    );
    expect(districtNameKey('East Fixture Co PSD')).toBe(
      districtNameKey('East Fixture County Public Service District'),
    );
    expect(districtFallbackKey('Fixture Parks & Recreation Commission')).toBe(
      districtFallbackKey('Fixture Park and Recreation District'),
    );
    expect(districtFallbackKey('North Fixture Fire Protection District (Sample)')).toBe(
      districtFallbackKey('North Fixture Fire Rescue Authority'),
    );
    expect(districtFallbackKey('Sample Water & Sanitation District')).toBe(
      districtFallbackKey('Sample Water Sanitation Dist'),
    );
    expect(districtFallbackKey('Sample Metro Dist No. 1-A')).toBe(
      districtFallbackKey('Sample Metropolitan District 1A'),
    );
    expect(districtFallbackKey('Sample Water District')).not.toBe(
      districtFallbackKey('Sample Water and Sanitation District'),
    );
  });

  it('recovers special districts via second-pass fallback without creating collisions', () => {
    const coUnits: readonly SdUnit[] = [
      {
        key: 'census:080001',
        name: 'FIXTURE PARKS AND RECREATION DISTRICT',
        countyGeoid: '08005',
      },
      {
        key: 'census:080002',
        name: 'NORTH FIXTURE FIRE DISTRICT',
        countyGeoid: '08005',
      },
      {
        key: 'census:080003',
        name: 'TWIN CREEK WATER DISTRICT',
        countyGeoid: '08005',
      },
      {
        key: 'census:080004',
        name: 'TWIN CREEK WATER AUTHORITY',
        countyGeoid: '08005',
      },
      {
        key: 'census:080005',
        name: 'RIDGE METRO DISTRICT 1',
        countyGeoid: '08059',
      },
    ];
    const coDistrict = (id: string, name: string, counties: readonly string[]): SdDistrict => ({
      ...district(id, name, counties),
      source: 'co-dola',
      state: 'CO',
    });
    const res = linkSdHolders({
      districts: [
        coDistrict('65001', 'Fixture Park & Recreation District', ['08005']),
        coDistrict('65002', 'North Fixture Fire Protection District (Arapahoe)', ['08005']),
        // Exact pass-1 match wins cleanly; fallback never steals it or collides across two units.
        coDistrict('65003', 'Twin Creek Water District', ['08005']),
        coDistrict('65004', 'Twin Creek Water Commission', ['08005']),
        // County mismatch still blocks fallback.
        coDistrict('65005', 'Ridge Metropolitan District No. I', ['08005']),
        // Two districts claiming the same fallback unit remain ambiguous.
        coDistrict('65006', 'Ridge Metro Dist No. I', ['08059']),
      ],
      holders: [],
      units: coUnits,
      offices: [],
      today: '2026-12-14',
    });
    expect([...res.districtUnits].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ['co-dola:65001', 'census:080001'],
      ['co-dola:65002', 'census:080002'],
      ['co-dola:65003', 'census:080003'],
      ['co-dola:65006', 'census:080005'],
    ]);
    expect(res.unmatched.map((u) => [u.districtId, u.reason])).toEqual([
      ['65004', 'ambiguous_unit'],
      ['65005', 'no_unit'],
    ]);
  });

  it('turns a Comptroller county code into the county GEOID, including the nine Ma/Mc counties', () => {
    expect(texasCountyGeoid(1)).toBe('48001');
    expect(texasCountyGeoid(127)).toBe('48253');
    expect(texasCountyGeoid(153)).toBe('48305');
    expect(texasCountyGeoid(154)).toBe('48313'); // Madison
    expect(texasCountyGeoid(155)).toBe('48315'); // Marion
    expect(texasCountyGeoid(156)).toBe('48317'); // Martin
    expect(texasCountyGeoid(157)).toBe('48319'); // Mason
    expect(texasCountyGeoid(158)).toBe('48321'); // Matagorda
    expect(texasCountyGeoid(159)).toBe('48323'); // Maverick
    expect(texasCountyGeoid(160)).toBe('48307'); // McCulloch
    expect(texasCountyGeoid(161)).toBe('48309'); // McLennan
    expect(texasCountyGeoid(162)).toBe('48311'); // McMullen
    expect(texasCountyGeoid(163)).toBe('48325'); // Medina
    expect(texasCountyGeoid(254)).toBe('48507');
    expect(texasCountyGeoid(0)).toBeNull();
    expect(texasCountyGeoid(255)).toBeNull();
    expect(texasCountyGeoid(null)).toBeNull();

    // All 254 Comptroller county codes map bijectively to the 254 odd Texas county FIPS codes.
    const all = Array.from({ length: 254 }, (_, i) => texasCountyGeoid(i + 1));
    expect(new Set(all).size).toBe(254);
    expect(all.every((geoid) => geoid !== null && /^48\d{3}$/u.test(geoid))).toBe(true);
  });
});

describe('district sites', () => {
  it('gives an https site for a listed address and nothing for an unusable one', () => {
    expect(siteUrl('www.fixture-mud7.org')).toBe('https://www.fixture-mud7.org/');
    expect(siteUrl('http://fixture-mud7.org/board')).toBe('https://fixture-mud7.org/board');
    expect(siteUrl('NA')).toBeNull();
    expect(siteUrl('')).toBeNull();
    expect(siteUrl(FIXTURE_EMAIL)).toBeNull();
    expect(siteUrl('mailto:board@fixture-mud7.org')).toBeNull();
    expect(siteUrl('not a site')).toBeNull();
  });
});

describe('names', () => {
  it('keeps the source parts, drops an honorific and moves a suffix', () => {
    expect(holderName({ first: 'Dr. Blake', middle: '', last: 'Sample Jr.', full: '' })).toEqual({
      full_name: 'Blake Sample Jr.',
      first_name: 'Blake',
      middle_name: null,
      last_name: 'Sample',
      suffix: 'jr',
    });
  });

  it('splits a full name with the shared parser', () => {
    expect(holderName({ first: '', middle: '', last: '', full: 'Avery Q. Fixture' })).toMatchObject(
      {
        first_name: 'Avery',
        last_name: 'Fixture',
      },
    );
  });

  it('refuses vacant seats, digits and contact data', () => {
    expect(holderName({ first: 'Vacant', middle: '', last: '', full: '' })).toBeNull();
    expect(holderName({ first: 'Seat', middle: '', last: '4', full: '' })).toBeNull();
    expect(holderName({ first: '', middle: '', last: '', full: FIXTURE_EMAIL })).toBeNull();
    expect(holderName({ first: '', middle: '', last: '', full: '' })).toBeNull();
  });
});

describe('the Comptroller files', () => {
  it('fails on a header without a column the reader needs', async () => {
    await expect(
      readSpdpidReports(body(['spd_publ_id,ent_dis_nm', '900001,"Fixture District"'])),
    ).rejects.toBeInstanceOf(SdHeaderError);
  });

  it('reads board members only, and never a contact column', async () => {
    expect(SPDPID_PARTY_COLUMNS).not.toContain('email_ad_tx');
    expect(SPDPID_PARTY_COLUMNS).not.toContain('ph_nr');
    expect(SPDPID_PARTY_COLUMNS).not.toContain('ad_str_or_pob_tx');
    const lines = await readSpdpidBoard(body(PARTY));
    expect(lines.map((line) => line.last)).not.toContain('Manager');
    expect(lines.map((line) => line.last)).not.toContain('Assessor');
    expect(lines).toHaveLength(8);
    expect(JSON.stringify(lines)).not.toContain(FIXTURE_EMAIL);
    expect(JSON.stringify(lines)).not.toContain(FIXTURE_STREET);
  });

  it('reads each district from its latest report, with counties and site', async () => {
    const roster = await texasRoster();
    expect(roster.districts).toEqual([
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '900001',
        name: 'Fixture County MUD No. 7',
        kind: 'Municipal Utility District',
        county_geoids: ['48253', '48207'],
        website: 'https://www.fixture-mud7.org/',
        website_quote: 'Fixture County MUD No. 7, 2025: wbst_url_tx www.fixture-mud7.org',
        report_year: 2025,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '900002',
        name: 'Fixture Hospital District',
        kind: 'Hospital District',
        county_geoids: ['48001'],
        website: null,
        website_quote: null,
        report_year: 2025,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
    ]);
    expect(roster.counts['districts_inactive']).toBe(1);
  });

  it('leaves out a district row the schema refuses, with its board, and keeps the others', async () => {
    // A made-up district whose report lists 61 counties, more than a district row holds.
    const wide = Array.from(
      { length: 61 },
      (_, i) =>
        `${String(10 + i)},900009,"R-W-2025","Fixture Wide Authority","2025","Secondry",${String(i + 1)}`,
    );
    const roster = spdpidRoster({
      reports: await readSpdpidReports(
        body([
          ...ENTITY,
          '9,900009,"R-W-2025","Fixture Wide Authority","2025",4,"FIXTURE CITY",1,"","N","River Authority","2025-03-01 09:00:00","ACTIVE"',
        ]),
      ),
      counties: await readSpdpidCounties(body([...COUNTY, ...wide])),
      board: await readSpdpidBoard(
        body([
          ...PARTY,
          party(
            20,
            '900009',
            'R-W-2025',
            'Fixture Wide Authority',
            '2025',
            'BrdMem',
            'Rowan',
            '',
            'Sample',
            'Director',
          ),
        ]),
      ),
      readOn: '2026-12-14',
    });
    expect(roster.districts.map((d) => d.district_id)).toEqual(['900001', '900002']);
    expect(roster.holders.some((h) => h.district_id === '900009')).toBe(false);
    expect(roster.counts['districts_invalid']).toBe(1);
    expect(roster.holders).toEqual((await texasRoster()).holders);
  });

  it('takes the board of the latest report, once per person, without honorific titles', async () => {
    const roster = await texasRoster();
    const mud = roster.holders.filter((h) => h.district_id === '900001');
    expect(mud.map((h) => [h.full_name, h.title, h.report_year])).toEqual([
      ['Avery Q Fixture', 'President', 2025],
      ['Blake Sample Jr.', null, 2025],
      ['Emery Example', null, 2025],
    ]);
    const [first] = mud;
    expect(first).toMatchObject({
      first_name: 'Avery',
      middle_name: 'Q',
      last_name: 'Fixture',
      seat: null,
      term_start: null,
      term_end: null,
      selection: null,
      as_of: '2025-02-01',
      source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
      quote: 'Fixture County MUD No. 7, 2025, BrdMem, Avery Q Fixture, President',
      read_on: '2026-12-14',
    });
    expect(roster.counts['duplicate_holder']).toBe(1);
    expect(roster.counts['honorific_title']).toBe(1);
    expect(roster.counts['title_dropped']).toBe(1);
    expect(roster.counts['not_a_name']).toBe(2);
    expect(mud.map((h) => h.full_name)).not.toContain('Old Director');
  });

  it('falls back to the latest report that names a board', async () => {
    const roster = await texasRoster();
    const hospital = roster.holders.filter((h) => h.district_id === '900002');
    expect(hospital.map((h) => [h.full_name, h.report_year])).toEqual([
      ['Finley Placeholder', 2024],
    ]);
    expect(roster.counts['board_from_earlier_report']).toBe(1);
  });

  it('lets no phone, email or address reach a district or holder row', async () => {
    const roster = await texasRoster();
    expectNoPersonalData(roster);
    for (const holder of roster.holders) {
      expect(() => SdHolderRowSchema.parse(holder)).not.toThrow();
    }
  });
});

const LGINFO = [
  '"LG_ID","DLGNAME","ABBREV_NAME","LGTYPE_ID","TYPENAME","TYPE_CATEGORY","STATUTE","LGSTATUS_ID","DESCRIPTION","URL","PREV_NAME"',
  '"64001","Fixture Mesa Fire Protection District","Fixture Mesa F.P.D.",8,"Fire Protection Districts","Independent Local District","32-1-103",1,"Active","www.fixture-mesa-fire.org",NA',
  '"64002","Fixture Town, Town of","Town of Fixture",5,"Statutory Towns","Municipality","31-1-203",1,"Active","www.fixture-town.org",NA',
  '"64003","Fixture Gulch Metropolitan District","Fixture Gulch M.D.",11,"Metropolitan Districts","Independent Local District","32-1-103",1,"Dissolved",NA,NA',
  '"64004","Fixture Basin Water Conservancy District","Fixture Basin W.C.D.",20,"Water Conservancy Districts","Natural Resources","37-45-101",1,"Active",NA,NA',
];
const LG2CNTY = [
  '"LG_ID","COUNTY","BEGIN_DATE","END_DATE"',
  '"64001","005",1962-01-01,1995-11-28',
  '"64001","059",1995-11-29,NA',
  '"64004","059",1970-01-01,NA',
  '"64004","001",1970-01-01,NA',
];

async function coloradoDistricts(): Promise<readonly SdDistrict[]> {
  return dolaDistricts({
    governments: await readDolaGovernments(body(LGINFO)),
    counties: await readDolaCounties(body(LG2CNTY)),
  }).districts;
}

describe("the Department of Local Affairs' list", () => {
  it('keeps active special districts with their current counties and sites', async () => {
    const districts = await coloradoDistricts();
    expect(districts.map((d) => [d.district_id, d.kind, d.county_geoids, d.website])).toEqual([
      ['64001', 'Fire Protection Districts', ['08059'], 'https://www.fixture-mesa-fire.org/'],
      ['64004', 'Water Conservancy Districts', ['08001', '08059'], null],
    ]);
    expect(districts[0]?.website_quote).toBe('LG_ID 64001: URL www.fixture-mesa-fire.org');
  });

  it('repairs Colorado specialdistrict.org www-subdomain certificates and drops retired ccgcolorado.com portals', () => {
    expect(repairCoDistrictSiteUrl('https://www.countrymetro.specialdistrict.org/')).toBe(
      'https://countrymetro.specialdistrict.org/',
    );
    expect(repairCoDistrictSiteUrl('http://www.altamiromd1-4.specialdistrict.org/meetings')).toBe(
      'https://altamiromd1-4.specialdistrict.org/meetings',
    );
    expect(repairCoDistrictSiteUrl('https://www.ccgcolorado.com/overland')).toBeNull();
    expect(repairCoDistrictSiteUrl('https://www.tailholtdistrict.com/board-members')).toBe(
      'https://www.tailholtdistrict.com/board-members',
    );
  });

  it("writes a district in all of Colorado's counties as statewide, and leaves out a row the schema refuses", async () => {
    // Colorado's county codes: the odd numbers 001 to 125, and 014.
    const codes = [
      ...Array.from({ length: 63 }, (_, i) => String(2 * i + 1).padStart(3, '0')),
      '014',
    ];
    expect(new Set(codes).size).toBe(COLORADO_COUNTY_COUNT);
    const rows = (lgId: string, list: readonly string[]) =>
      list.map((code) => `"${lgId}","${code}",2001-01-01,NA`);
    const result = dolaDistricts({
      governments: await readDolaGovernments(
        body([
          ...LGINFO,
          '"64005","Fixture Statewide Risk Pool","Fixture Pool",70,"Intergovernmental Authorities (separate legal entity)","I G A Authority","29-1-203",1,"Active",NA,NA',
          '"64006","Fixture Wide Authority","Fixture Wide",70,"Intergovernmental Authorities (separate legal entity)","I G A Authority","29-1-203",1,"Active",NA,NA',
        ]),
      ),
      counties: await readDolaCounties(
        body([...LG2CNTY, ...rows('64005', codes), ...rows('64006', codes.slice(0, 61))]),
      ),
    });
    expect(result.districts.map((d) => [d.district_id, d.county_geoids])).toEqual([
      ['64001', ['08059']],
      ['64004', ['08001', '08059']],
      ['64005', null],
    ]);
    expect(result.counts['districts_statewide']).toBe(1);
    expect(result.counts['districts_invalid']).toBe(1);
  });
});

describe('term dates', () => {
  it('reads the written forms and leaves others unread', () => {
    expect(termDate('2027-05-04')).toBe('2027-05-04');
    expect(termDate('5/4/2027')).toBe('2027-05-04');
    expect(termDate('May 4, 2027')).toBe('2027-05-04');
    expect(termDate('Sept. 30, 2026')).toBe('2026-09-30');
    expect(termDate('May 2027')).toBe('2027-05');
    expect(termDate('05/2027')).toBe('2027-05');
    expect(termDate('2/30/2027')).toBeNull();
    expect(termDate('5/4/27')).toBeNull();
    expect(termDate('2027')).toBeNull();
    expect(termDate('Mayor 2027')).toBeNull();
  });
});

const OFFICIALS = [
  'LG ID,Local Government,First Name,Last Name,Title,Term Expires,Elected/Appointed,Phone,Email,Mailing Address',
  `64001,Fixture Mesa Fire Protection District,Harper,Fixture,President,May 2027,Elected,${FIXTURE_PHONE},${FIXTURE_EMAIL},${FIXTURE_STREET}`,
  `64001,Fixture Mesa Fire Protection District,Indigo,Sample,Director,5/2/2023,Appointed,${FIXTURE_PHONE},${FIXTURE_EMAIL},${FIXTURE_STREET}`,
  `64001,Fixture Mesa Fire Protection District,Jordan,Example,District Manager,,,${FIXTURE_PHONE},${FIXTURE_EMAIL},${FIXTURE_STREET}`,
  `,Fixture Basin Water Conservancy District,Kai,Placeholder,Director,someday,,${FIXTURE_PHONE},${FIXTURE_EMAIL},${FIXTURE_STREET}`,
  `69999,Fixture Unlisted District,Lane,Fixture,Director,,,${FIXTURE_PHONE},${FIXTURE_EMAIL},${FIXTURE_STREET}`,
];

describe('the owner-saved officials table', () => {
  it('reads board members with their terms, places them by LG ID or name, and reads no contact column', async () => {
    const districts = await coloradoDistricts();
    const result = await readDolaOfficials(body(OFFICIALS), {
      districts,
      sourceUrl: 'https://dola.colorado.gov/dlg_lgis_ui_pu/',
      readOn: '2026-12-14',
    });
    if (result.format !== 'ok') throw new Error('expected a readable table');
    expect(
      result.holders.map((h) => [h.district_id, h.full_name, h.title, h.term_end, h.selection]),
    ).toEqual([
      ['64001', 'Harper Fixture', 'President', '2027-05', 'elected'],
      ['64001', 'Indigo Sample', 'Director', '2023-05-02', 'appointed'],
      ['64004', 'Kai Placeholder', 'Director', null, null],
    ]);
    expect(result.holders[0]?.quote).toBe(
      'Fixture Mesa Fire Protection District, Harper Fixture, President, May 2027, Elected',
    );
    expect(result.unplaced).toEqual(['Fixture Unlisted District']);
    expect(result.counts['non_member']).toBe(1);
    expect(result.counts['date_unread']).toBe(1);
    expectNoPersonalData(result);
  });

  it('gives nothing for a table whose header it cannot read', async () => {
    const result = await readDolaOfficials(
      body(['Board,Phone', `Fixture Board,${FIXTURE_PHONE}`]),
      {
        districts: [],
        sourceUrl: 'https://dola.colorado.gov/dlg_lgis_ui_pu/',
        readOn: '2026-12-14',
      },
    );
    expect(result.format).toBe('unknown_header');
    expectNoPersonalData(result);
  });
});

function holder(over: Partial<SdHolderRow>): SdHolderRow {
  return SdHolderRowSchema.parse({
    source: 'tx-spdpid',
    state: 'TX',
    district_id: '900001',
    district_name: 'Fixture County MUD No. 7',
    full_name: 'Avery Fixture',
    first_name: 'Avery',
    middle_name: null,
    last_name: 'Fixture',
    suffix: null,
    title: null,
    seat: null,
    term_start: null,
    term_end: null,
    selection: null,
    report_year: 2026,
    source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
    quote: 'Fixture County MUD No. 7, 2026, BrdMem, Avery Fixture, ',
    read_on: '2026-12-14',
    ...over,
  });
}

function district(id: string, name: string, counties: readonly string[]): SdDistrict {
  return {
    source: 'tx-spdpid',
    state: 'TX',
    district_id: id,
    name,
    kind: null,
    county_geoids: [...counties],
    website: `https://fixture-${id}.org/`,
    website_quote: `${name}, 2026: wbst_url_tx fixture-${id}.org`,
    report_year: 2026,
    source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
  };
}

describe('linking directors to expanded offices', () => {
  const units: readonly SdUnit[] = [
    {
      key: 'census:000001',
      name: 'FIXTURE COUNTY MUNICIPAL UTILITY DISTRICT 7',
      countyGeoid: '48253',
    },
    { key: 'census:000002', name: 'FIXTURE RIVER AUTHORITY', countyGeoid: '48001' },
    { key: 'census:000003', name: 'FIXTURE RIVER AUTHORITY', countyGeoid: '48003' },
    { key: 'census:000004', name: 'FIXTURE SPLIT DISTRICT', countyGeoid: '48005' },
    { key: 'census:000005', name: 'FIXTURE TWIN DISTRICT', countyGeoid: '48007' },
    { key: 'census:000006', name: 'FIXTURE EMPTY DISTRICT', countyGeoid: '48009' },
    {
      key: 'census:000007',
      name: 'FIXTURE COUNTY MUNICIPAL UTILITY DISTRICT 7',
      countyGeoid: '48001',
    },
  ];
  const offices: readonly SdOffice[] = [
    {
      slug: 'tx-fixture-mud-7-board',
      jurisdictionKey: 'census:000001',
      officeTypeId: 'water-district-board',
      inventory: 'modeled',
      countyGeoid: null,
      label: null,
    },
    {
      slug: 'tx-fixture-river-board',
      jurisdictionKey: 'census:000002',
      officeTypeId: 'special-district-other',
      inventory: 'modeled',
      countyGeoid: null,
      label: null,
    },
    {
      slug: 'tx-fixture-split-a',
      jurisdictionKey: 'census:000004',
      officeTypeId: 'special-district-other',
      inventory: 'modeled',
      countyGeoid: null,
      label: 'Position 1',
    },
    {
      slug: 'tx-fixture-split-b',
      jurisdictionKey: 'census:000004',
      officeTypeId: 'special-district-other',
      inventory: 'modeled',
      countyGeoid: null,
      label: 'Position 2',
    },
    {
      slug: 'tx-fixture-twin',
      jurisdictionKey: 'census:000005',
      officeTypeId: 'special-district-other',
      inventory: 'modeled',
      countyGeoid: null,
      label: null,
    },
  ];
  const districts = [
    district('900001', 'Fixture County MUD No. 7', ['48253']),
    district('900002', 'Fixture River Authority', ['48001', '48003']),
    district('900003', 'Fixture Split District', ['48005']),
    district('900004', 'Fixture Twin District', ['48007']),
    district('900005', 'Fixture Twin District', []),
    district('900006', 'Fixture Empty District', ['48009']),
    district('900007', 'Fixture Missing District', ['48011']),
  ];
  const run = (holders: readonly SdHolderRow[]) =>
    linkSdHolders({ districts, holders, units, offices, today: '2026-12-14' });

  it('places a statewide district by its name alone', () => {
    const statewide: SdDistrict = {
      ...district('900008', 'Fixture Split District', []),
      county_geoids: null,
    };
    const result = linkSdHolders({
      districts: [statewide],
      holders: [],
      units,
      offices,
      today: '2026-12-14',
    });
    expect([...result.districtUnits]).toEqual([['tx-spdpid:900008', 'census:000004']]);
    expect(result.unmatched).toEqual([]);
  });

  it('places districts by name and county, never by guess', () => {
    const result = run([]);
    expect([...result.districtUnits]).toEqual([
      ['tx-spdpid:900001', 'census:000001'],
      ['tx-spdpid:900003', 'census:000004'],
      ['tx-spdpid:900006', 'census:000006'],
    ]);
    expect(result.unmatched.map((u) => [u.districtId, u.reason])).toEqual([
      ['900002', 'ambiguous_unit'],
      ['900004', 'ambiguous_unit'],
      ['900005', 'ambiguous_unit'],
      ['900007', 'no_unit'],
    ]);
  });

  it("links a director to the unit's only office, or to the office of its stated seat", () => {
    const result = run([
      holder({}),
      holder({
        district_id: '900003',
        district_name: 'Fixture Split District',
        seat: 'Position 2',
      }),
      holder({
        district_id: '900003',
        district_name: 'Fixture Split District',
        full_name: 'Blake Sample',
      }),
      holder({
        district_id: '900003',
        district_name: 'Fixture Split District',
        full_name: 'Morgan Fixture',
        seat: 'Position #02',
      }),
      holder({ district_id: '900006', district_name: 'Fixture Empty District' }),
      holder({ district_id: '900002', district_name: 'Fixture River Authority' }),
    ]);
    expect(result.links.map((l) => [l.holder.district_id, l.officeSlug, l.seatLabel])).toEqual([
      ['900001', 'tx-fixture-mud-7-board', null],
      ['900003', 'tx-fixture-split-b', 'Position 2'],
      ['900003', 'tx-fixture-split-b', 'Position #02'],
    ]);
    expect(
      result.unmatched.filter((u) => u.holderName !== null).map((u) => [u.districtId, u.reason]),
    ).toEqual([
      ['900003', 'seat_unknown'],
      ['900006', 'no_office'],
    ]);
    expect(result.counts['holder_no_unit']).toBe(1);
  });

  it('keeps ambiguous names and competing claims unresolved even when county checks could narrow them', () => {
    const found = linkSdHolders({
      districts: [
        district('900002', 'Fixture River Authority', ['48001']),
        district('900004', 'Fixture Twin District', ['48007']),
        district('900005', 'Fixture Twin District', ['48009']),
      ],
      units: units.map((u) => ({ ...u, countyGeoid: null })),
      offices: offices.map((o) => ({
        ...o,
        countyGeoid: units.find((u) => u.key === o.jurisdictionKey)?.countyGeoid ?? null,
      })),
      holders: [holder({ district_id: '900002' }), holder({ district_id: '900004' })],
      today: '2026-12-14',
    });
    expect(found.links).toEqual([]);
    expect(found.districtUnits.size).toBe(0);
    expect(found.counts['district_ambiguous_unit']).toBe(3);
  });

  it('never resolves an unlabelled seat by removing a placeholder, and checks all reference counties', () => {
    const split = offices.filter((o) => o.jurisdictionKey === 'census:000004');
    const fixture = (disagree: boolean) =>
      linkSdHolders({
        districts,
        units,
        today: '2026-12-14',
        offices: split.map((o, i) => ({
          ...o,
          inventory: i === 0 ? 'placeholder' : 'modeled',
          countyGeoid: i === 0 && disagree ? '48009' : '48005',
        })),
        holders: [null, 'Position 1', 'Position 2'].map((seat) =>
          holder({ district_id: '900003', district_name: 'Fixture Split District', seat }),
        ),
      });
    const agreed = fixture(false);
    expect(agreed.links.map((l) => l.officeSlug)).toEqual(['tx-fixture-split-b']);
    expect(agreed.unmatched.filter((u) => u.holderName)).toMatchObject([
      { reason: 'seat_unknown', officeSlug: null },
      { reason: 'verify_election_and_seats', officeSlug: 'tx-fixture-split-a', seat: 'Position 1' },
    ]);
    const conflict = fixture(true);
    expect(conflict.links).toEqual([]);
    expect(conflict.counts['holder_verify_geography']).toBe(2);
  });

  it('does not link a director whose report is old or whose term has ended', () => {
    const result = run([
      holder({ report_year: 2024 }),
      holder({ report_year: 2025, full_name: 'Casey Current' }),
      holder({ report_year: null, term_end: '2026-11', full_name: 'Drew Ended' }),
      holder({ report_year: null, term_end: '2026-12', full_name: 'Emery Ending' }),
      holder({ report_year: null, term_start: '2027-01-05', full_name: 'Finley Future' }),
    ]);
    expect(result.links.map((l) => l.holder.full_name)).toEqual(['Casey Current', 'Emery Ending']);
    expect(
      result.unmatched.filter((u) => u.holderName !== null).map((u) => [u.holderName, u.reason]),
    ).toEqual([
      ['Avery Fixture', 'stale_report'],
      ['Drew Ended', 'term_ended'],
      ['Finley Future', 'not_started'],
    ]);
  });

  it('passes every listed site on, with the unit when the district was placed', () => {
    const result = run([]);
    const sites = sdSiteCandidates(districts, result.districtUnits);
    expect(sites.map((s) => [s.name, s.unitKey, s.site, s.foundVia])).toContainEqual([
      'Fixture County MUD No. 7',
      'census:000001',
      'https://fixture-900001.org/',
      'tx-spdpid',
    ]);
    expect(sites.find((s) => s.name === 'Fixture Missing District')?.unitKey).toBeNull();
  });

  it('gives a linked holder medium confidence with its roster line and preserves an as_of filing date', () => {
    expect(sdHolderProof(holder({}), '2026-12-14T00:00:00.000Z')).toEqual({
      source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
      quote: 'Fixture County MUD No. 7, 2026, BrdMem, Avery Fixture, ',
      confidence: 'medium',
      checked_at: '2026-12-14T00:00:00.000Z',
    });
    expect(sdHolderProof(holder({ as_of: '2026-03-14' }), '2026-12-14T00:00:00.000Z')).toEqual({
      source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
      quote: 'Fixture County MUD No. 7, 2026, BrdMem, Avery Fixture, ',
      confidence: 'medium',
      checked_at: '2026-03-14T00:00:00.000Z',
    });
    expect(parseSpdpidEntryDate('2026-03-14 09:22:11')).toBe('2026-03-14');
    expect(parseSpdpidEntryDate('2026-02-30 09:00:00')).toBeNull();
    expect(parseSpdpidEntryDate('')).toBeNull();
  });

  it('links statutorily elected dated Texas special-district placeholder boards while refusing appointed and landowner-only boards', () => {
    const txUnits: readonly SdUnit[] = [
      { key: 'census:481001', name: 'FIXTURE HOSPITAL DISTRICT', countyGeoid: '48201' },
      {
        key: 'census:481002',
        name: 'HARRIS COUNTY EMERGENCY SERVICES DISTRICT 6',
        countyGeoid: '48201',
      },
      {
        key: 'census:481003',
        name: 'BEXAR COUNTY EMERGENCY SERVICES DISTRICT 2',
        countyGeoid: '48029',
      },
      {
        key: 'census:481004',
        name: 'MULTI COUNTY EMERGENCY SERVICES DISTRICT 3',
        countyGeoid: '48029',
      },
      { key: 'census:481005', name: 'FIXTURE SPECIAL UTILITY DISTRICT', countyGeoid: '48423' },
      { key: 'census:481006', name: 'FIXTURE RIVER AUTHORITY', countyGeoid: '48201' },
      {
        key: 'census:481007',
        name: 'FIXTURE SOIL AND WATER CONSERVATION DISTRICT',
        countyGeoid: '48423',
      },
    ];
    const txDistricts: readonly SdDistrict[] = [
      {
        ...district('920001', 'Fixture Hospital District', ['48201']),
        kind: 'Hospital District',
      },
      {
        ...district('920002', 'Harris County Emergency Services District 6', ['48201']),
        kind: 'Emergency Services District',
      },
      {
        ...district('920003', 'Bexar County Emergency Services District 2', ['48029']),
        kind: 'Emergency Services District',
      },
      {
        ...district('920004', 'Multi County Emergency Services District 3', ['48029', '48091']),
        kind: 'Emergency Services District',
      },
      {
        ...district('920005', 'Fixture Special Utility District', ['48423']),
        kind: 'Special Utility District',
      },
      {
        ...district('920006', 'Fixture River Authority', ['48201']),
        kind: 'River Authority',
      },
      {
        ...district('920007', 'Fixture Soil and Water Conservation District', ['48423']),
        kind: 'Soil and Water Conservation District',
      },
    ];
    const txOffices: readonly SdOffice[] = [
      {
        slug: 'tx-fixture-hospital-board',
        jurisdictionKey: 'census:481001',
        officeTypeId: 'hospital-district-board',
        countyGeoid: '48201',
        inventory: 'placeholder',
        label: null,
      },
      {
        // Simulates `officeLabel` extracting `District 6` from the district name itself.
        slug: 'tx-harris-esd-6-board',
        jurisdictionKey: 'census:481002',
        officeTypeId: 'fire-district-board',
        countyGeoid: '48201',
        inventory: 'placeholder',
        label: 'District 6',
        jurisdictionDistrictLabel: true,
      },
      {
        slug: 'tx-bexar-esd-2-board',
        jurisdictionKey: 'census:481003',
        officeTypeId: 'fire-district-board',
        countyGeoid: '48029',
        inventory: 'placeholder',
        label: null,
      },
      {
        slug: 'tx-multi-esd-3-board',
        jurisdictionKey: 'census:481004',
        officeTypeId: 'fire-district-board',
        countyGeoid: '48029',
        inventory: 'placeholder',
        label: null,
      },
      {
        slug: 'tx-fixture-sud-board',
        jurisdictionKey: 'census:481005',
        officeTypeId: 'water-district-board',
        countyGeoid: '48423',
        inventory: 'placeholder',
        label: null,
      },
      {
        slug: 'tx-fixture-river-board',
        jurisdictionKey: 'census:481006',
        officeTypeId: 'water-district-board',
        countyGeoid: '48201',
        inventory: 'placeholder',
        label: null,
      },
      {
        slug: 'tx-fixture-swcd-board',
        jurisdictionKey: 'census:481007',
        officeTypeId: 'soil-water-conservation-board',
        countyGeoid: '48423',
        inventory: 'placeholder',
        label: null,
      },
    ];
    const txHolders: readonly SdHolderRow[] = [
      // Hospital District (may be appointed under Ch. 281): refused fail-closed on placeholder.
      holder({
        district_id: '920001',
        district_name: 'Fixture Hospital District',
        full_name: 'Avery Birch',
        first_name: 'Avery',
        last_name: 'Birch',
        as_of: '2026-03-14',
      }),
      // Elected Harris County ESD (§ 775.0345) even with jurisdictionDistrictLabel: links cleanly.
      holder({
        district_id: '920002',
        district_name: 'Harris County Emergency Services District 6',
        full_name: 'Blake Cedar',
        first_name: 'Blake',
        last_name: 'Cedar',
        as_of: '2026-04-02',
      }),
      // Single-county Bexar ESD (§ 775.034 appointed): refused fail-closed.
      holder({
        district_id: '920003',
        district_name: 'Bexar County Emergency Services District 2',
        full_name: 'Casey Elm',
        first_name: 'Casey',
        last_name: 'Elm',
        as_of: '2026-03-20',
      }),
      // Multi-county ESD (§ 775.035 elected) with 2026 as_of: links cleanly.
      holder({
        district_id: '920004',
        district_name: 'Multi County Emergency Services District 3',
        full_name: 'Dana Oak',
        first_name: 'Dana',
        last_name: 'Oak',
        as_of: '2026-06-15',
      }),
      // Elected Special Utility District (§ 65.101) with 2026 as_of: links cleanly.
      holder({
        district_id: '920005',
        district_name: 'Fixture Special Utility District',
        full_name: 'Harper Spruce',
        first_name: 'Harper',
        last_name: 'Spruce',
        as_of: '2026-03-14',
      }),
      // Missing as_of on elected SUD placeholder: refused fail-closed.
      holder({
        district_id: '920005',
        district_name: 'Fixture Special Utility District',
        full_name: 'Emery Pine',
        first_name: 'Emery',
        last_name: 'Pine',
      }),
      // Stale pre-cycle 2025 as_of (> 420 days old on 2026-12-24): refused as stale_report.
      holder({
        district_id: '920005',
        district_name: 'Fixture Special Utility District',
        full_name: 'Finley Maple',
        first_name: 'Finley',
        last_name: 'Maple',
        report_year: 2025,
        as_of: '2025-03-10',
      }),
      // Explicitly appointed row on elected SUD placeholder: refused fail-closed.
      holder({
        district_id: '920005',
        district_name: 'Fixture Special Utility District',
        full_name: 'Glenn Ash',
        first_name: 'Glenn',
        last_name: 'Ash',
        selection: 'appointed',
        as_of: '2026-03-14',
      }),
      // Appointed River Authority: refused fail-closed.
      holder({
        district_id: '920006',
        district_name: 'Fixture River Authority',
        full_name: 'Indigo Alder',
        first_name: 'Indigo',
        last_name: 'Alder',
        as_of: '2026-03-14',
      }),
      // Landowner-only Texas SWCD (Tex. Agric. Code § 201.073): refused fail-closed.
      holder({
        district_id: '920007',
        district_name: 'Fixture Soil and Water Conservation District',
        full_name: 'Jordan Rowan',
        first_name: 'Jordan',
        last_name: 'Rowan',
        as_of: '2026-03-14',
      }),
    ];

    const linked = linkSdHolders({
      districts: txDistricts,
      holders: txHolders,
      units: txUnits,
      offices: txOffices,
      today: '2026-12-24',
    });
    expect(linked.links.map((l) => [l.officeSlug, l.holder.full_name, l.holder.as_of])).toEqual([
      ['tx-harris-esd-6-board', 'Blake Cedar', '2026-04-02'],
      ['tx-multi-esd-3-board', 'Dana Oak', '2026-06-15'],
      ['tx-fixture-sud-board', 'Harper Spruce', '2026-03-14'],
    ]);
    expect(linked.counts['holders_linked_placeholder']).toBe(3);
    expect(
      linked.unmatched.filter((u) => u.holderName !== null).map((u) => [u.holderName, u.reason]),
    ).toEqual([
      ['Avery Birch', 'verify_election_and_seats'],
      ['Casey Elm', 'verify_election_and_seats'],
      ['Emery Pine', 'verify_election_and_seats'],
      ['Finley Maple', 'stale_report'],
      ['Glenn Ash', 'verify_election_and_seats'],
      ['Indigo Alder', 'verify_election_and_seats'],
      ['Jordan Rowan', 'verify_election_and_seats'],
    ]);

    // Annual spring filing drift (+14 days past 1 year) stays current, then expires past 420 days.
    const springGrace = linkSdHolders({
      districts: txDistricts.slice(4, 5),
      holders: [
        holder({
          district_id: '920005',
          district_name: 'Fixture Special Utility District',
          full_name: 'Harper Spruce',
          first_name: 'Harper',
          last_name: 'Spruce',
          as_of: '2026-03-14',
        }),
      ],
      units: txUnits.slice(4, 5),
      offices: txOffices.slice(4, 5),
      today: '2027-03-28',
    });
    expect(springGrace.links).toHaveLength(1);

    const expired = linkSdHolders({
      districts: txDistricts.slice(4, 5),
      holders: [
        holder({
          district_id: '920005',
          district_name: 'Fixture Special Utility District',
          full_name: 'Harper Spruce',
          first_name: 'Harper',
          last_name: 'Spruce',
          as_of: '2026-03-14',
        }),
      ],
      units: txUnits.slice(4, 5),
      offices: txOffices.slice(4, 5),
      today: '2027-06-01',
    });
    expect(expired.links).toEqual([]);
    expect(expired.counts['holder_stale_report']).toBe(1);
  });

  it('recovers TX/WA abbreviations, dotted/glued acronyms, and county-verified reordered district names without loosening county checks', () => {
    expect(districtNameKey('Fixture Co. UD No. 15')).toBe(
      districtNameKey('Fixture County Utility District 15'),
    );
    expect(districtNameKey('Fixture Co. DD No. 4')).toBe(
      districtNameKey('Fixture County Drainage District 4'),
    );
    expect(districtNameKey('Fixture Co. UWCD No. 1')).toBe(
      districtNameKey('Fixture County Underground Water Conservation District 1'),
    );
    expect(districtNameKey('NW Fixture Co. MWD')).toBe(
      districtNameKey('Northwest Fixture County Municipal Water District'),
    );
    expect(districtNameKey('Fixture Co. FD 2')).toBe(
      districtNameKey('Fixture County Fire District 2'),
    );
    expect(districtFallbackKey('Fixture Co. M.U.D. #7')).toBe(
      districtFallbackKey('Fixture County Municipal Utility District No. 7'),
    );
    expect(districtFallbackKey('Fixture County MUD15')).toBe(
      districtFallbackKey('Fixture County Municipal Utility District No. 15'),
    );
    expect(districtFallbackKey('Fixture County W.C.I.D. 1')).toBe(
      districtFallbackKey('Fixture County Water Control and Improvement District No. 1'),
    );

    const txUnits: readonly SdUnit[] = [
      {
        key: 'census:480101',
        name: 'MUNICIPAL UTILITY DISTRICT NO 5 OF FIXTURE COUNTY',
        countyGeoid: '48201',
      },
      {
        key: 'census:480102',
        name: 'FIXTURE AND SAMPLE COUNTIES MUNICIPAL UTILITY DISTRICT 1',
        countyGeoid: '48201',
      },
      {
        key: 'census:480103',
        name: 'FIXTURE COUNTY MUNICIPAL UTILITY DISTRICT NO 9',
        countyGeoid: '48201',
      },
      {
        key: 'census:480104',
        name: 'OTHER COUNTY MUNICIPAL UTILITY DISTRICT NO 12',
        countyGeoid: '48157',
      },
    ];
    const txDistricts: readonly SdDistrict[] = [
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '910001',
        name: 'Fixture County MUD No. 5',
        kind: 'Municipal Utility District',
        county_geoids: ['48201'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '910002',
        name: 'Fixture-Sample County M.U.D. 1',
        kind: 'Municipal Utility District',
        county_geoids: ['48201'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '910003',
        name: 'Fixture County MUD9',
        kind: 'Municipal Utility District',
        county_geoids: ['48201'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
      {
        // County mismatch MUST stay unplaced!
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '910004',
        name: 'MUD No. 12 of Other County',
        kind: 'Municipal Utility District',
        county_geoids: ['48201'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
    ];
    const txOffices: readonly SdOffice[] = txUnits.map((u) => ({
      slug: `tx-${u.key.slice(7)}-director`,
      jurisdictionKey: u.key,
      officeTypeId: 'water-district-board',
      countyGeoid: u.countyGeoid,
      inventory: 'modeled',
      label: null,
    }));
    const txHolders: readonly SdHolderRow[] = txDistricts.map((d, i) =>
      holder({
        district_id: d.district_id,
        district_name: d.name,
        full_name: `Director ${String.fromCharCode(65 + i)} Sample`,
        first_name: 'Director',
        last_name: `Sample${String.fromCharCode(65 + i)}`,
      }),
    );

    const linked = linkSdHolders({
      districts: txDistricts,
      holders: txHolders,
      units: txUnits,
      offices: txOffices,
      today: '2026-12-23',
    });
    expect(linked.links.map((l) => [l.holder.district_id, l.unitKey])).toEqual([
      ['910001', 'census:480101'],
      ['910002', 'census:480102'],
      ['910003', 'census:480103'],
    ]);
    expect(linked.counts['holder_no_unit']).toBe(1);
    expect(linked.districtUnits.has('tx-spdpid:910004')).toBe(false);
  });
});

describe('the row schema', () => {
  it('refuses contact data in a name, title or quote', () => {
    expect(() => holder({ title: FIXTURE_EMAIL })).toThrow();
    expect(() => holder({ full_name: `Avery ${FIXTURE_PHONE}` })).toThrow();
    expect(() => holder({ quote: `Avery Fixture, ${FIXTURE_STREET}` })).toThrow();
  });
});

describe('Texas alias pairs, county-suffix pass, kind guard, multi-source selection, and month terms', () => {
  it('maps all 39 verified empty Texas district alias pairs while excluding every HOLD district', () => {
    const aliasUnitKeys = new Set(TX_DISTRICT_NAME_ALIASES.map((a) => a.unitKey));
    expect(aliasUnitKeys.size).toBeGreaterThanOrEqual(39);
    // All 5 HOLD districts must stay absent from TX_DISTRICT_NAME_ALIASES.
    for (const heldUnit of [
      'census:195728', // Bee GCD (old filing)
      'census:215962', // Brazoria County GCD (old filing)
      'census:194994', // Lost Pines GCD (appointed)
      'census:215958', // Gateway GCD (appointed)
      'census:113853', // Sienna MUD 3 (annexed Dec 7, 2026)
    ]) {
      expect(aliasUnitKeys.has(heldUnit)).toBe(false);
    }

    // Link every unique alias unit cleanly through linkSdHolders without losing any other district.
    const seenUnits = new Set<string>();
    const sampleAliases = TX_DISTRICT_NAME_ALIASES.filter((a) => {
      if (seenUnits.has(a.unitKey)) return false;
      seenUnits.add(a.unitKey);
      return true;
    });
    const aliasUnits: SdUnit[] = sampleAliases.map((a, i) => ({
      key: a.unitKey,
      name: `CENSUS TARGET UNIT ${String(i + 1)}`,
      countyGeoid: a.countyGeoid,
    }));
    const aliasDistricts: SdDistrict[] = sampleAliases.map((a, i) => ({
      source: 'tx-spdpid',
      state: 'TX',
      district_id: String(700001 + i),
      name: a.stateName,
      kind: 'Municipal Utility District',
      county_geoids: [a.countyGeoid],
      website: null,
      website_quote: null,
      report_year: 2026,
      source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
    }));
    const aliasOffices: SdOffice[] = aliasUnits.map((u) => ({
      slug: `tx-alias-${u.key.slice(7)}`,
      jurisdictionKey: u.key,
      officeTypeId: 'water-district-board',
      countyGeoid: u.countyGeoid,
      inventory: 'modeled',
      label: null,
    }));
    const aliasHolders: SdHolderRow[] = aliasDistricts.map((d, i) =>
      holder({
        district_id: d.district_id,
        district_name: d.name,
        full_name: `Jordan Director${String(i + 1)}`,
        first_name: 'Jordan',
        last_name: `Director${String(i + 1)}`,
        as_of: '2026-03-15',
      }),
    );

    const linked = linkSdHolders({
      districts: aliasDistricts,
      holders: aliasHolders,
      units: aliasUnits,
      offices: aliasOffices,
      today: '2026-12-26',
    });
    expect(linked.links).toHaveLength(sampleAliases.length);
  });

  it('never matches a utility district with an emergency services district of the same number', () => {
    expect(
      hasDistrictKindConflict(
        'Fort Bend County MUD 5',
        'Municipal Utility District',
        'Fort Bend County Emergency Services District 5',
      ),
    ).toBe(true);
    expect(
      hasDistrictKindConflict(
        'Fort Bend County ESD 5',
        'Emergency Services District',
        'Fort Bend County MUD 5',
      ),
    ).toBe(true);
    expect(
      hasDistrictKindConflict(
        'Fort Bend County MUD 5',
        'Municipal Utility District',
        'Fort Bend County Municipal Utility District 5',
      ),
    ).toBe(false);
  });

  it('matches trailing county qualifiers in pass 4 while refusing bare kind-and-number names', () => {
    expect(districtCountySuffixKey('Kelly Lane WCID 2 of Travis Co')).toBe(
      districtCountySuffixKey('Kelly Lane Water Control and Improvement District #2'),
    );
    expect(districtCountySuffixKey('MUD 1 of Hood County')).toBe('');

    const res = linkSdHolders({
      districts: [
        {
          source: 'tx-spdpid',
          state: 'TX',
          district_id: '800001',
          name: 'Kelly Lane Water Control and Improvement District #2',
          kind: 'Water Control and Improvement District',
          county_geoids: ['48453'],
          website: null,
          website_quote: null,
          report_year: 2026,
          source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
        },
        {
          source: 'tx-spdpid',
          state: 'TX',
          district_id: '800002',
          name: 'MUD 1 of Hood County',
          kind: 'Municipal Utility District',
          county_geoids: ['48221'],
          website: null,
          website_quote: null,
          report_year: 2026,
          source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
        },
      ],
      units: [
        { key: 'census:484530', name: 'Kelly Lane Wcid 2 of Travis Co', countyGeoid: '48453' },
        { key: 'census:482210', name: 'MUD 1', countyGeoid: '48221' },
      ],
      offices: [
        {
          slug: 'tx-kelly-lane-wcid-2-director',
          jurisdictionKey: 'census:484530',
          officeTypeId: 'water-district-board',
          countyGeoid: '48453',
          inventory: 'modeled',
          label: null,
        },
        {
          slug: 'tx-hood-mud-1-director',
          jurisdictionKey: 'census:482210',
          officeTypeId: 'water-district-board',
          countyGeoid: '48221',
          inventory: 'modeled',
          label: null,
        },
      ],
      holders: [
        holder({
          district_id: '800001',
          district_name: 'Kelly Lane WCID 2',
          full_name: 'Jordan Alvarez',
        }),
        holder({
          district_id: '800002',
          district_name: 'MUD 1 of Hood County',
          full_name: 'Morgan Reid',
        }),
      ],
      today: '2026-12-26',
    });

    expect(res.links.map((l) => [l.officeSlug, l.holder.full_name])).toEqual([
      ['tx-kelly-lane-wcid-2-director', 'Jordan Alvarez'],
    ]);
  });

  it('resolves duplicate registrations and multi-source TX claims to the single newest or own-site board without dropping either', () => {
    const u: SdUnit = { key: 'census:237100', name: 'Siena Mud 1', countyGeoid: '48491' };
    const o: SdOffice = {
      slug: 'tx-siena-mud-1-director',
      jurisdictionKey: u.key,
      officeTypeId: 'water-district-board',
      countyGeoid: '48491',
      inventory: 'modeled',
      label: null,
    };
    const res = linkSdHolders({
      districts: [
        {
          source: 'tx-spdpid',
          state: 'TX',
          district_id: '1001',
          name: 'Siena Municipal Utility District #1',
          kind: 'Municipal Utility District',
          county_geoids: ['48491'],
          website: null,
          website_quote: null,
          report_year: 2026,
          source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
        },
        {
          source: 'tx-district-directory',
          state: 'TX',
          district_id: '2001',
          name: 'Siena Municipal Utility District No. 1',
          kind: 'Municipal Utility District',
          county_geoids: ['48491'],
          website: null,
          website_quote: null,
          report_year: 2026,
          source_url: 'https://districtdirectory.org/siena-mud-1/',
        },
      ],
      units: [u],
      offices: [o],
      holders: [
        holder({
          source: 'tx-spdpid',
          district_id: '1001',
          district_name: 'Siena Municipal Utility District #1',
          full_name: 'Older Filing Person',
          as_of: '2026-02-03',
        }),
        holder({
          source: 'tx-district-directory',
          district_id: '2001',
          district_name: 'Siena Municipal Utility District No. 1',
          full_name: 'Newer Directory Person',
          as_of: '2026-11-15',
          term_end: '2028-05',
          source_url: 'https://districtdirectory.org/siena-mud-1/',
        }),
      ],
      today: '2026-12-26',
    });

    expect(res.counts['units_multi_claim_resolved']).toBe(1);
    expect(res.links.map((l) => [l.holder.source, l.holder.full_name])).toEqual([
      ['tx-district-directory', 'Newer Directory Person'],
    ]);
  });

  it('resolves Texas even-year May and November month-only term ends to uniform election dates', () => {
    expect(resolveTxDistrictTermEnd('2028-05')).toBe('2028-05-06'); // First Saturday in May 2028
    expect(resolveTxDistrictTermEnd('2028-11')).toBe('2028-11-07'); // First Tuesday after first Monday in Nov 2028
    expect(resolveTxDistrictTermEnd('2030-05')).toBe('2030-05-04');
    expect(resolveTxDistrictTermEnd('2027-05')).toBeNull(); // Odd year not uniform general-law water cycle
    expect(resolveTxDistrictTermEnd('2028-03')).toBeNull(); // Non-May/Nov month
    expect(resolveTxDistrictTermEnd('2028-05-06')).toBe('2028-05-06');
  });

  it('includes the 10 verified Texas state-number/renamed aliases and joins Colorado Legacy 5,6,8,9,10,11 by LG_ID', () => {
    const names = new Set(TX_DISTRICT_NAME_ALIASES.map((a) => a.stateName));
    for (const expected of [
      'NORTHLAKE WCID 1 OF DENTON COUNTY',
      'REDBIRD RANCH WCID 2',
      'REDBIRD RANCH WCID 3',
      'CLOVERCREEK MUD',
      'HARRIS-WALLER COUNTIES MUD 7',
      'MONTGOMERY-GRIMES COUNTIES MUD 146B',
      'TUSCOLA-TAYLOR COUNTY WCID 1',
      'DENTON COUNTY MUD 12',
      'COLTON MUD 2',
      'CENTURY FARMS MUD OF COLLIN COUNTY',
    ]) {
      expect(names.has(expected), expected).toBe(true);
    }

    const existingCo: SdUnit[] = [
      { key: 'census:220001', name: 'Legacy Metropolitan District No. 1', countyGeoid: '08059' },
      { key: 'census:220007', name: 'Legacy Metropolitan District No. 7', countyGeoid: '08059' },
      { key: 'co_dola:68141', name: 'Legacy Metropolitan District No. 5', countyGeoid: '08059' },
    ];
    const joined = joinColoradoDolaByLgId(
      [
        { lgId: '68141', name: 'Legacy Metropolitan District No. 5', countyGeoid: '08059' },
        { lgId: '68142', name: 'Legacy Metropolitan District No. 6', countyGeoid: '08059' },
        { lgId: '68143', name: 'Legacy Metropolitan District No. 7', countyGeoid: '08059' },
        { lgId: '68144', name: 'Legacy Metropolitan District No. 8', countyGeoid: '08059' },
      ],
      existingCo,
    );
    expect(joined.matched.map((m) => [m.row.lgId, m.unitKey])).toEqual([
      ['68141', 'co_dola:68141'],
      ['68143', 'census:220007'],
    ]);
    expect(joined.missing.map((m) => m.lgId)).toEqual(['68142', '68144']);

    const boardLines = stopBeforeCommunityAuthorityHeading([
      'Board of Directors',
      'Jordan Alvarez — President',
      'Morgan Reid — Treasurer',
      'Legacy Community Authority',
      'Separate Authority Member — Chair',
    ]);
    expect(boardLines).toEqual([
      'Board of Directors',
      'Jordan Alvarez — President',
      'Morgan Reid — Treasurer',
    ]);
  });

  it('maps misspelled Utopia-Vanderpool ESD 1 and dual-county Waller-Harris ESD 200 aliases and holds Orange County ESD 2 across its oath date', () => {
    const aliasMatch = (countyGeoid: string, stateName: string) =>
      TX_DISTRICT_NAME_ALIASES.find(
        (a) =>
          a.countyGeoid === countyGeoid &&
          districtNameKey(a.stateName) === districtNameKey(stateName),
      )?.unitKey;
    expect(aliasMatch('48463', 'Utopia Vanderpool Emergency SErvices DEistrict #1')).toBe(
      'census:247009',
    );
    expect(aliasMatch('48019', 'Utopia Vanderpool Emergency SErvices DEistrict #1')).toBe(
      'census:247009',
    );
    expect(aliasMatch('48201', 'Waller-Harris Emergency Services Distict #200')).toBe(
      'census:247126',
    );

    const orangeUnit: SdUnit = {
      key: 'census:247108',
      name: 'Orange County Emergency Services District 2',
      countyGeoid: '48361',
    };
    const orangeOffice: SdOffice = {
      slug: 'tx-orange-county-esd-2-commissioner',
      jurisdictionKey: orangeUnit.key,
      officeTypeId: 'fire-district-board',
      countyGeoid: '48361',
      inventory: 'modeled',
      label: null,
    };
    const orangeDistrict: SdDistrict = {
      source: 'tx-spdpid',
      state: 'TX',
      district_id: '247108',
      name: 'Orange County Emergency Services District #2',
      kind: 'Emergency Services District',
      county_geoids: ['48361'],
      website: null,
      website_quote: null,
      report_year: 2026,
      source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
    };
    const preElectionHolder = holder({
      district_id: '247108',
      district_name: orangeDistrict.name,
      full_name: 'Jordan Vale',
      as_of: '2026-03-10',
      report_year: 2026,
    });

    const beforeOath = linkSdHolders({
      districts: [orangeDistrict],
      holders: [preElectionHolder],
      units: [orangeUnit],
      offices: [orangeOffice],
      today: '2026-12-29',
    });
    expect(beforeOath.links).toHaveLength(1);
    expect(beforeOath.links[0]?.holder.term_end).toBe('2027-01-12');

    const onOathDay = linkSdHolders({
      districts: [orangeDistrict],
      holders: [preElectionHolder],
      units: [orangeUnit],
      offices: [orangeOffice],
      today: '2027-01-12',
    });
    expect(onOathDay.links).toHaveLength(0);
    expect(onOathDay.unmatched.some((u) => u.reason === 'stale_report')).toBe(true);

    const afterPostOathFiling = linkSdHolders({
      districts: [orangeDistrict],
      holders: [
        holder({
          district_id: '247108',
          district_name: orangeDistrict.name,
          full_name: 'Avery Brooks',
          as_of: '2027-01-20',
          report_year: 2027,
        }),
      ],
      units: [orangeUnit],
      offices: [orangeOffice],
      today: '2027-01-21',
    });
    expect(afterPostOathFiling.links).toHaveLength(1);
    expect(afterPostOathFiling.links[0]?.holder.full_name).toBe('Avery Brooks');
  });

  it('links special-act Texas hospital boards via SPDPID allowlist and lets live district site beat Comptroller CSV', () => {
    const hospitalUnit: SdUnit = {
      key: 'census:489910',
      name: 'FIXTURE SPECIAL ACT HOSPITAL DISTRICT',
      countyGeoid: '48201',
    };
    const hospitalOffice: SdOffice = {
      slug: 'tx-fixture-special-act-hospital-board',
      jurisdictionKey: hospitalUnit.key,
      officeTypeId: 'hospital-district-board',
      countyGeoid: '48201',
      inventory: 'placeholder',
      label: null,
    };
    const spdpidDistrict: SdDistrict = {
      source: 'tx-spdpid',
      state: 'TX',
      district_id: '103225518',
      name: 'Fixture Special Act Hospital District',
      kind: 'Hospital District',
      county_geoids: ['48201'],
      website: 'https://fixture-hospital.example.org/',
      website_quote: 'Fixture Special Act Hospital District',
      report_year: 2026,
      source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
    };
    const siteDistrict: SdDistrict = {
      ...spdpidDistrict,
      source: 'tx-district-site',
      district_id: '103225518',
      source_url: 'https://fixture-hospital.example.org/board',
    };

    const spdpidOnly = linkSdHolders({
      districts: [spdpidDistrict],
      holders: [
        holder({
          source: 'tx-spdpid',
          district_id: '103225518',
          district_name: spdpidDistrict.name,
          full_name: 'Morgan Spdpid',
          first_name: 'Morgan',
          last_name: 'Spdpid',
          as_of: '2026-04-01',
        }),
      ],
      units: [hospitalUnit],
      offices: [hospitalOffice],
      today: '2026-12-24',
    });
    expect(spdpidOnly.links.map((l) => [l.officeSlug, l.holder.full_name])).toEqual([
      ['tx-fixture-special-act-hospital-board', 'Morgan Spdpid'],
    ]);

    // When both live district site and Comptroller CSV report holders, the live district site wins
    // even if Comptroller CSV carries a later filing date.
    const bothSources = linkSdHolders({
      districts: [spdpidDistrict, siteDistrict],
      holders: [
        holder({
          source: 'tx-spdpid',
          district_id: '103225518',
          district_name: spdpidDistrict.name,
          full_name: 'Morgan Spdpid',
          first_name: 'Morgan',
          last_name: 'Spdpid',
          as_of: '2026-06-15',
        }),
        holder({
          source: 'tx-district-site',
          district_id: '103225518',
          district_name: siteDistrict.name,
          full_name: 'Taylor Liveboard',
          first_name: 'Taylor',
          last_name: 'Liveboard',
          as_of: '2026-03-01',
          source_url: 'https://fixture-hospital.example.org/board',
          quote: 'Board of Directors: Taylor Liveboard',
        }),
      ],
      units: [hospitalUnit],
      offices: [hospitalOffice],
      today: '2026-12-24',
    });
    expect(bothSources.links.map((l) => [l.holder.source, l.holder.full_name])).toEqual([
      ['tx-district-site', 'Taylor Liveboard'],
    ]);
  });
});
