import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BundlePointerSchema, EMAIL, PHONE } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { harness, html, htmlPage } from '../crawlers/discover.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { publishDiscovery } from '../ops/collection/discovery.ts';
import type { AllDiscoveredRegistries } from '../lib/exa-discovered.ts';
import type { LegistarDiscoveryClient } from '../lib/data-files-local.ts';
import { runStage } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { writeStageOutput } from '../testing/filings.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fixtureUnit } from './__fixtures__/inventory/zz-units.ts';
import {
  BodyUnitRowSchema,
  bodiesDiscoverStage,
  bodyOfficeTypeIds,
  choosePlatform,
  classifyPage,
  discoverBodies,
  discoverUnit,
  evaluateBoardMemberRosterGate,
  evaluatePageGateShadow,
  findBodyName,
  findSiteContactPage,
  isCaSchoolBoardNonStaffClerkTitle,
  isScriptOnlyHtml,
  mergeExtraCandidates,
  namesUnit,
  parseShortTermRangeEndYear,
  parseVacantLineWithTitle,
  planBodyUnits,
  schoolSites,
  unitNameRule,
  wwwAlternateUrl,
} from './bodies-discover.ts';
import type {
  BodiesRegisters,
  BodyUnit,
  BodyUnitRow,
  ListingFacts,
  SiteCandidate,
} from './bodies-discover.ts';
import { GoverningBodyRowSchema } from './registry-schema.ts';
import type { GoverningBodyRow } from './registry-schema.ts';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const TODAY = '2026-12-14';
const FIXTURES = join(import.meta.dirname, '__fixtures__', 'bodies');

function saved(name: string): FakeAnswer {
  return html(readFileSync(join(FIXTURES, `zz-${name}.html`), 'utf8'));
}

function page(title: string, body = ''): FakeAnswer {
  return html(htmlPage(title, [], body));
}

const REGISTERS: BodiesRegisters = {
  termsDecisions: new Map(),
  excludedHosts: new Set(),
  verifiedUnits: new Set(),
  legistarClients: [],
};

function unitsOf(
  jurisdictions: readonly BJurisdiction[],
  opts: {
    listing?: ReadonlyMap<string, ListingFacts>;
    legistar?: readonly LegistarDiscoveryClient[];
    extra?: ReadonlyMap<string, readonly SiteCandidate[]>;
  } = {},
): readonly BodyUnit[] {
  return planBodyUnits(
    'ZZ',
    jurisdictions,
    opts.listing ?? new Map(),
    opts.legistar ?? [],
    opts.extra ?? new Map(),
  );
}

function only(units: readonly BodyUnit[]): BodyUnit {
  const [unit] = units;
  if (unit === undefined || units.length !== 1) throw new Error('one unit expected');
  return unit;
}

// --- the saved sites ---

const C = 'https://www.fixture-county.example.gov';
const COUNTY = fixtureUnit({
  source_key: 'census:000101',
  state: 'ZZ',
  name: 'Fixture County',
  population: 210_000,
  website: `${C}/`,
});
const COUNTY_SITE: Record<string, FakeAnswer> = {
  [`${C}/`]: saved('county-home'),
  [`${C}/Terms`]: page('Terms of Use', '<p>Content is provided for public information.</p>'),
  [`${C}/170/Board-of-Commissioners`]: saved('county-board'),
  [`${C}/AgendaCenter`]: page('Agenda Center • Fixture County, ZZ'),
  [`${C}/171/Commissioners`]: page(
    'Commissioners | Fixture County, ZZ',
    '<p>Commissioner Fixture Person, District 1, fixture.person@fixture-county.example.gov, 919-555-0101</p>',
  ),
  [`${C}/172/Compensation`]: page('Commissioner Compensation | Fixture County, ZZ'),
  [`${C}/173/Contact-the-Board`]: page('Contact the Board of Commissioners | Fixture County, ZZ'),
  [`${C}/174/Meeting-Schedule`]: page('Board Meeting Schedule | Fixture County, ZZ'),
};

const T = 'https://fixtureville.example.org';
const PARKED = 'https://www.fixtureville-parked.example.com/';
const CITY = fixtureUnit({
  source_key: 'census:000102',
  state: 'ZZ',
  kind: 'city',
  name: 'Fixtureville city',
  population: 48_000,
  website: PARKED,
});
const CITY_LISTING: ReadonlyMap<string, ListingFacts> = new Map([
  [
    '000102',
    {
      web_address: 'fixtureville.example.org',
      function_name: null,
      school_level_description: null,
    },
  ],
]);
const CITY_SITE: Record<string, FakeAnswer> = {
  [PARKED]: html(
    '<html><head><title>www.fixtureville-parked.example.com is for sale</title></head><body><h1>fixtureville-parked.example.com</h1></body></html>',
  ),
  [`${T}/`]: saved('city-home'),
  [`${T}/privacy.php`]: page('Privacy Policy', '<p>We do not sell information.</p>'),
  [`${T}/government/city_council/index.php`]: saved('city-council'),
  [`${T}/government/city_council/members.php`]: page('Council Members | City of Fixtureville'),
  [`${T}/government/city_council/compensation.php`]: page(
    'Council Compensation | City of Fixtureville',
  ),
  [`${T}/government/city_council/contact.php`]: page('Contact Council | City of Fixtureville'),
};

const S = 'https://www.fixtureschools.example.org';
const BOARDDOCS = 'https://go.boarddocs.com/zz/fixture/Board.nsf/Public';
const SCHOOL = fixtureUnit({
  source_key: 'census:000103',
  state: 'ZZ',
  kind: 'school_district',
  name: 'Fixture County Schools',
  population: null,
  website: `${S}/`,
});
const SCHOOL_SITE: Record<string, FakeAnswer> = {
  [`${S}/`]: saved('school-home'),
  [`${S}/terms-of-use`]: page('Terms of Use', '<p>You may link to this site.</p>'),
  [`${S}/board-of-education`]: saved('school-board'),
  [`${S}/board-of-education/board-members`]: page('Board Members - Fixture County Schools'),
  [`${S}/board-of-education/meetings`]: page('Board Meetings - Fixture County Schools'),
};

const W = 'https://fixturevalleywater.example.org';
const DISTRICT = fixtureUnit({
  source_key: 'census:000104',
  state: 'ZZ',
  kind: 'special_district',
  name: 'Fixture Valley Water District',
});
const DISTRICT_EXTRA: ReadonlyMap<string, readonly SiteCandidate[]> = new Map([
  ['census:000104', [{ url: `${W}/`, found_via: 'state_directory' as const }]],
]);
const DISTRICT_SITE: Record<string, FakeAnswer> = {
  [`${W}/`]: saved('district-home'),
  [`${W}/disclaimer/`]: page('Disclaimer', '<p>Information is provided as is.</p>'),
  [`${W}/about-us/`]: saved('district-about'),
  [`${W}/board-of-directors/`]: page('Board of Directors – Fixture Valley Water District'),
  [`${W}/board-meetings/`]: page('Board Meetings – Fixture Valley Water District'),
  [`${W}/board-of-directors/compensation/`]: page(
    "Directors' Compensation – Fixture Valley Water District",
  ),
};

const NO_PERSONAL = (row: unknown) => {
  const text = JSON.stringify(row);
  expect(EMAIL.test(text)).toBe(false);
  expect(PHONE.test(text)).toBe(false);
  expect(text).not.toContain('Fixture Person');
};

describe('unitNameRule and namesUnit', () => {
  it('takes the kind words off the name and asks a county and a school for theirs', () => {
    expect(unitNameRule({ kind: 'county', name: 'Fixture County' }).core).toBe('fixture');
    expect(unitNameRule({ kind: 'city', name: 'Fixtureville city' }).core).toBe('fixtureville');
    expect(unitNameRule({ kind: 'city', name: 'City of St. Fixture' }).core).toBe('st fixture');
    expect(
      unitNameRule({ kind: 'school_district', name: 'Fixture Unified School District' }).core,
    ).toBe('fixture');
    expect(
      unitNameRule({ kind: 'special_district', name: 'Fixture Valley Water District' }).core,
    ).toBe('fixture valley water');
  });

  it('strips school words even when followed by a district number or code so numbered school sites pass', () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ['HUME SCH DIST R 8', 'hume', 'Hume R-VIII School District'],
      ['NORTHWESTERN SCH DIST R1', 'northwestern', 'Northwestern R-I Schools'],
      ['BRUNSWICK SCH DIST R 2', 'brunswick', 'Brunswick R-II School District'],
      ['PALERMO UNION ELEM SCH DIST', 'palermo', 'Palermo Union School District'],
      ['OREARVILLE SCH DIST R 4', 'orearville', 'Orearville R-IV School District'],
      ['BLUE SPRINGS SCH DIST R-4', 'blue springs', 'Blue Springs School District'],
      ['PLAINVIEW SCH DIST R 8', 'plainview', 'Plainview R-VIII School'],
      ['BEVIER SCH DIST C 4', 'bevier', 'Bevier C-4 School District'],
      ['COBB CO SCH DISTRICT', 'cobb', 'Cobb County School District'],
      ['CENTRAL SCHOOL DISTRICT R-3', 'central', 'Central R-3 School District'],
      ['FORSYTH SCH DIST R 3', 'forsyth', 'Forsyth R-III Schools'],
      ['BRANSON SCH DIST R 4', 'branson', 'Branson Public Schools'],
      ['HACKETTSTOWN SCH DIST', 'hackettstown', 'Hackettstown Public School District'],
      ['YUCCA SCHOOL DISTRICT 13', 'yucca', 'Yucca Elementary School District #13'],
      ['HALFWAY SCH DIST R-3', 'halfway', 'Halfway R-III School District'],
      ['PARIS SCH DIST R 2', 'paris', 'Paris R-II School District'],
      ['POTOSI SCH DIST R 3', 'potosi', 'Potosi R-3 School District'],
      [
        'BELLMORE-MERRICK CTL HIGH SCHOOL DIST',
        'bellmore merrick',
        'Bellmore-Merrick Central High School District',
      ],
      ['MELBA JOINT SCHOOL DISTRICT 136', 'melba', 'Melba School District #136'],
      [
        'WELLSVILLE-MIDDLETOWN SCH DIST R-I',
        'wellsville middletown',
        'Wellsville-Middletown R-I Schools',
      ],
      ['ELK MOUND SCHOOL DISTRICT', 'elk mound', 'Elk Mound Area School District'],
      [
        'NORWALK-ONTARIO-WILTON SCHOOL DISTRICT',
        'norwalk ontario wilton',
        'Norwalk-Ontario-Wilton School District',
      ],
      [
        'CHENANGO VALLEY CENTRAL SCHOOL DIST',
        'chenango valley',
        'Chenango Valley Central School District',
      ],
      ['KENWOOD SCHOOL DISTRICT', 'kenwood', 'Kenwood School District'],
      [
        'FREETOWN LAKEVILLE REGIONAL SCHOOLS',
        'freetown lakeville',
        'Freetown-Lakeville Regional School District',
      ],
      [
        'GREAT MEADOWS REGIONAL SCHOOL DISTRICT',
        'great meadows',
        'Great Meadows Regional School District',
      ],
      ['MILLER CREEK ELEMENTARY SCH DIST', 'miller creek', 'Miller Creek School District'],
      [
        'CHOWCHILLA UNION HIGH SCHOOL DISTRICT',
        'chowchilla',
        'Chowchilla Union High School District',
      ],
    ];
    let passed = 0;
    for (const [censusName, expectedCore, pageTitleText] of cases) {
      expect(unitNameRule({ kind: 'school_district', name: censusName }).core).toBe(expectedCore);
      if (
        namesUnit(`<title>${pageTitleText}</title>`, { kind: 'school_district', name: censusName })
      ) {
        passed += 1;
      }
    }
    expect(passed).toBeGreaterThanOrEqual(26);
  });

  it('finds the name in the title, a heading, a logo or the footer, never in a host name', () => {
    const county = { kind: 'county' as const, name: 'Fixture County' };
    expect(namesUnit('<title>Fixture County, ZZ</title>', county)).toBe(true);
    expect(namesUnit('<footer>© County of Fixture</footer>', county)).toBe(true);
    // Fixture alone is not Fixture County: another unit's site shares the word.
    expect(namesUnit('<title>Fixture Springs</title>', county)).toBe(false);
    expect(namesUnit('<main><p>Fixture County</p></main>', county)).toBe(false);
    const city = { kind: 'city' as const, name: 'Fixtureville city' };
    expect(namesUnit('<img src="/a.png" alt="City of Fixtureville seal">', city)).toBe(true);
    expect(namesUnit('<title>fixtureville.example.com is for sale</title>', city)).toBe(false);
  });
});

describe('classifyPage', () => {
  const role = (anchor: string, url: string, title: string | null = null) =>
    classifyPage({ anchor, title, url })?.role ?? null;

  it('gives each of the body pages its role', () => {
    expect(role('Board of Commissioners', 'https://x.example.gov/170/Board')).toBe('home');
    expect(role('City Council', 'https://x.example.gov/council')).toBe('home');
    expect(role('Meet the Commissioners', 'https://x.example.gov/171/Commissioners')).toBe(
      'members',
    );
    expect(role('Council Members', 'https://x.example.gov/members')).toBe('members');
    expect(role('Trustees', 'https://x.example.gov/t')).toBe('members');
    expect(role('Agendas & Minutes', 'https://x.example.gov/AgendaCenter')).toBe('meetings');
    expect(role('Board Meetings', 'https://x.example.gov/m')).toBe('meetings');
    expect(role('Council Compensation', 'https://x.example.gov/c')).toBe('compensation');
    expect(role('Contact the Board', 'https://x.example.gov/c2')).toBe('contact');
    expect(role('Town Officials', 'https://x.example.gov/town-officials')).toBe('members');
    expect(role('Directory of Officials', 'https://x.example.gov/officials')).toBe('members');
    expect(role('Village Officials', 'https://x.example.gov/officials')).toBe('members');
    expect(role('Mayor & Council', 'https://x.example.gov/mayor-council')).toBe('home');
    expect(role('Mayor/Council', 'https://x.example.gov/mc')).toBe('home');
    expect(
      role('Mayor and Board of Aldermen', 'https://x.example.gov/mayor-board-of-aldermen'),
    ).toBe('home');
    expect(role('Aldermen', 'https://x.example.gov/aldermen')).toBe('members');
    expect(role('Township Committee', 'https://x.example.gov/committee')).toBe('home');
    expect(role('Board of Selectpersons', 'https://x.example.gov/board-of-selectpersons')).toBe(
      'home',
    );
    expect(role('Selectpersons', 'https://x.example.gov/selectpersons')).toBe('members');
    expect(role('Board of Representatives', 'https://x.example.gov/reps')).toBe('home');
    expect(role('Board of School Trustees', 'https://x.example.gov/trustees')).toBe('members');
    expect(role('Borough Council', 'https://x.example.gov/borough-council')).toBe('home');
    expect(role('Governing Body', 'https://x.example.gov/governing-body')).toBe('home');
    expect(role('City Council Directory', 'https://x.example.gov/city_council_directory.php')).toBe(
      'members',
    );
    expect(role('Board Bios', 'https://x.example.gov/board-of-education/bios')).toBe('members');
    expect(role('Meeting Packets', 'https://x.example.gov/packets')).toBe('meetings');
  });

  it('gives no role to other boards, a member page or the site-wide pages', () => {
    expect(role('Planning Board', 'https://x.example.gov/200/Planning-Board')).toBeNull();
    expect(role('Board of Elections', 'https://x.example.gov/elections')).toBeNull();
    expect(role('Boards & Commissions', 'https://x.example.gov/boards')).toBeNull();
    expect(role('Board Policies', 'https://x.example.gov/policies')).toBeNull();
    expect(role('Planning Commission Minutes', 'https://x.example.gov/pc')).toBeNull();
    expect(
      role('Commissioner Fixture Person, District 1', 'https://x.example.gov/d?EID=5'),
    ).toBeNull();
    expect(role('Contact Us', 'https://x.example.gov/Directory.aspx')).toBeNull();
    expect(role('Pay Online', 'https://x.example.gov/pay')).toBeNull();
    expect(role('Former Town Officials', 'https://x.example.gov/former-officials')).toBeNull();
    expect(role('Past Board Members', 'https://x.example.gov/past-board-members')).not.toBe(
      'members',
    );
    expect(
      role('Former City Council Members', 'https://x.example.gov/former-council-members'),
    ).not.toBe('members');
    expect(role('Staff Directory', 'https://x.example.gov/staff-directory')).toBeNull();
  });

  it('rejects side pages, news items, dated paths, and school boards on non-school units', () => {
    expect(
      role('Council approves road map', 'https://x.example.gov/CivicAlerts.aspx?AID=412'),
    ).toBeNull();
    expect(role('Youth Town Council', 'https://x.example.gov/youth-council')).toBeNull();
    expect(role('Pension Board', 'https://x.example.gov/pension-board')).toBeNull();
    expect(role('City Council News', 'https://x.example.gov/city-council-news')).toBeNull();
    expect(role('City Council FAQ', 'https://x.example.gov/city-council/faq')).toBeNull();
    expect(
      role('City Council', 'https://x.example.gov/2025/04/city-council-resolution'),
    ).toBeNull();
    expect(
      classifyPage(
        {
          anchor: 'School Board',
          title: 'School Board',
          url: 'https://x.example.gov/school-board',
        },
        'city',
      ),
    ).toBeNull();
    expect(
      classifyPage(
        {
          anchor: 'School Board',
          title: 'School Board',
          url: 'https://x.example.gov/school-board',
        },
        'school_district',
      )?.role,
    ).toBe('home');
  });

  it('selects a site-wide Contact Us link and writes a row even when no body page exists', async () => {
    const H = 'https://www.contactonly.example.gov';
    expect(
      findSiteContactPage({
        url: `${H}/`,
        html: htmlPage('City of Contact Only', [
          ['/police/contact', 'Contact Police'],
          ['/cdn-cgi/l/email-protection', 'Contact Us'],
          ['/directory.aspx', 'Contact Us'],
          ['/contact-us', 'Contact Us'],
        ]),
      }),
    ).toEqual({ url: `${H}/contact-us`, page_kind: 'site', role: 'contact' });

    expect(
      findSiteContactPage({
        url: `${H}/`,
        html: htmlPage('City of Contact Only', [
          ['/police-contact', 'Contact Police Department'],
          ['/health-contact', 'Contact Health Department'],
          ['/directory.aspx', 'Contact Us'],
        ]),
      }),
    ).toEqual({ url: `${H}/directory.aspx`, page_kind: 'site', role: 'contact' });

    const { ctx } = harness(
      {
        [`${H}/`]: html(
          htmlPage('City of Contact Only', [
            ['/services', 'Services'],
            ['/contact-us', 'Contact Us'],
          ]),
        ),
      },
      NOW,
    );
    const unit = only(
      unitsOf([
        fixtureUnit({
          source_key: 'census:000199',
          state: 'ZZ',
          kind: 'city',
          name: 'Contact Only city',
          website: `${H}/`,
        }),
      ]),
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.unit.outcome).toBe('body');
    expect(result.body?.name).toBe('City Council');
    expect(result.body?.pages).toEqual([
      { url: `${H}/contact-us`, page_kind: 'site', role: 'contact' },
    ]);
  });

  it('discovers municipal boards via Boards & Commissions hubs, Town/Village Officials pages, and page headings', async () => {
    const V = 'https://www.fixture-village.example.gov';
    const { ctx } = harness(
      {
        [`${V}/`]: html(
          htmlPage('Village of Fixture Brook', [
            ['/officials', 'Village Officials'],
            ['/boards-and-commissions', 'Boards & Commissions'],
          ]),
        ),
        [`${V}/officials`]: page(
          'Officials | Village of Fixture Brook',
          '<h1>Village Officials</h1><h2>Village Board of Trustees</h2>',
        ),
        [`${V}/boards-and-commissions`]: html(
          htmlPage('Boards & Commissions | Village of Fixture Brook', [
            ['/village-board', 'Village Board'],
            ['/planning-board', 'Planning Board'],
          ]),
        ),
        [`${V}/village-board`]: page('Village Board | Village of Fixture Brook'),
      },
      NOW,
    );
    const villageUnit = only(
      unitsOf([
        fixtureUnit({
          source_key: 'census:000110',
          state: 'ZZ',
          kind: 'city',
          name: 'Fixture Brook village',
          website: `${V}/`,
        }),
      ]),
    );
    const villageResult = await discoverUnit(ctx, 'ZZ', villageUnit, REGISTERS);
    expect(villageResult.unit.outcome).toBe('body');
    expect(villageResult.body?.name).toBe('Village Board');
    expect(villageResult.body?.pages).toEqual([
      { url: `${V}/village-board`, page_kind: 'site', role: 'home' },
      { url: `${V}/officials`, page_kind: 'roster', role: 'members' },
    ]);

    // A Township Committee site whose home only links to "Township Officials" derives its name from page headings.
    const NJ = 'https://www.fixture-twp.example.gov';
    const { ctx: njCtx } = harness(
      {
        [`${NJ}/`]: html(htmlPage('Fixture Township', [['/officials', 'Township Officials']])),
        [`${NJ}/officials`]: page(
          'Officials | Fixture Township',
          '<h1>Township Officials</h1><h2>Township Committee</h2>',
        ),
      },
      NOW,
    );
    const twpUnit = only(
      unitsOf([
        fixtureUnit({
          source_key: 'census:000111',
          state: 'ZZ',
          kind: 'township',
          name: 'Fixture township',
          website: `${NJ}/`,
        }),
      ]),
    );
    const twpResult = await discoverUnit(njCtx, 'ZZ', twpUnit, REGISTERS);
    expect(twpResult.unit.outcome).toBe('body');
    expect(twpResult.body?.name).toBe('Township Committee');
    expect(twpResult.body?.pages).toEqual([
      { url: `${NJ}/officials`, page_kind: 'roster', role: 'members' },
    ]);
  });
});

describe('findBodyName and choosePlatform', () => {
  it('takes the first full body name, else the part of a title that names one', () => {
    expect(findBodyName(['Agendas', 'Meet the Board of Supervisors'])).toBe('Board of Supervisors');
    expect(findBodyName(['Council Members | City of Fixture'])).toBe('Council Members');
    expect(findBodyName(['Commissioner Fixture Person'])).toBeNull();
    expect(findBodyName(['Planning Board'])).toBeNull();
  });

  it('prefers a forbidden platform, then a meeting platform, then the site markers', () => {
    const home = '<link href="/wp-content/x.css">';
    expect(
      choosePlatform({ linkHosts: ['go.boarddocs.com', 'x.legistar.com'], homeHtml: home }),
    ).toBe('boarddocs');
    expect(
      choosePlatform({
        linkHosts: ['fixture.portal.civicclerk.com'],
        homeHtml: home,
      }),
    ).toBe('civicclerk');
    expect(
      choosePlatform({
        linkHosts: ['x.legistar.com', 'fixture.portal.civicclerk.com'],
        homeHtml: home,
      }),
    ).toBe('legistar');
    expect(choosePlatform({ linkHosts: ['x.legistar.com'], homeHtml: home })).toBe('legistar');
    expect(choosePlatform({ linkHosts: [], homeHtml: home })).toBe('wordpress');
    expect(choosePlatform({ linkHosts: [], homeHtml: '<p></p>' })).toBe('other');
  });
});

describe('planBodyUnits', () => {
  it('orders the candidates and maps each unit kind to its body office type', () => {
    const units = unitsOf(
      [
        { ...CITY, website: `${T}/` },
        COUNTY,
        fixtureUnit({ source_key: 'state:ZZ', kind: 'state', state: 'ZZ', name: 'Fixture State' }),
        fixtureUnit({ source_key: 'census:000105', kind: 'county', state: 'YY' }),
      ],
      {
        listing: new Map([
          [
            '000102',
            {
              web_address: 'http://fixtureville.example.org',
              function_name: null,
              school_level_description: null,
            },
          ],
        ]),
        legistar: [
          {
            client: 'fixtureville',
            pid6: '000102',
            jurisdiction: 'census:000102',
            state: 'ZZ',
            answer: 'ok',
            events_365: 3,
            last_event_on: '2026-12-01',
            checked_on: '2026-12-06',
          },
        ],
        extra: new Map([
          [
            'census:000102',
            [
              { url: 'https://nces.example.gov/fixtureville', found_via: 'nces' },
              { url: 'https://directory.example.gov/fixtureville', found_via: 'state_directory' },
            ],
          ],
        ]),
      },
    );
    expect(units.map((unit) => unit.key)).toEqual(['census:000101', 'census:000102']);
    const city = units[1];
    // The listing's address repeats the website once upgraded to https, so it is not tried twice.
    expect(city?.candidates.map((c) => [c.found_via, c.url])).toEqual([
      ['unit_website', `${T}/`],
      ['state_directory', 'https://directory.example.gov/fixtureville'],
      ['legistar', 'https://fixtureville.legistar.com/Calendar.aspx'],
      ['nces', 'https://nces.example.gov/fixtureville'],
    ]);
    expect(city?.officeTypeIds).toEqual(['city-council']);
    expect(city?.legistarPages.map((p) => p.role)).toEqual(['members', 'meetings']);
  });

  it('names the board office type of a school or special district', () => {
    expect(
      bodyOfficeTypeIds('school_district', 'Fixture Community College District', null),
    ).toEqual(['community-college-board']);
    expect(
      bodyOfficeTypeIds('special_district', 'Fixture District', {
        web_address: null,
        function_name: 'Fire Protection',
        school_level_description: null,
      }),
    ).toEqual(['fire-district-board']);
    expect(bodyOfficeTypeIds('special_district', 'Fixture Mosquito District', null)).toEqual([
      'special-district-other',
    ]);
    expect(
      bodyOfficeTypeIds('special_district', 'Fixture County Soil and Water Conservation District', {
        web_address: null,
        function_name: 'Natural Resources',
        school_level_description: null,
      }),
    ).toEqual(['soil-water-conservation-board']);
    expect(
      bodyOfficeTypeIds('special_district', 'Fixture Valley Water Conservation District', null),
    ).toEqual(['water-district-board']);
  });
});

describe('NCES district sites', () => {
  const school = { ...SCHOOL, name: 'Fixture Cnty Sch Dist', census_id: '000103' };
  const agency = {
    name: 'Fixture County Schools',
    leaid: '0999901',
    fips: '09',
    website: S,
    status: 1,
    leaType: 1,
    charter: false,
    gradeLow: null,
    gradeHigh: null,
  };
  const links = {
    directory: new Map([[agency.leaid, agency]]),
    byPid6: new Map([[school.census_id, agency]]),
  };
  const site = schoolSites(links).get(school.census_id);
  const listing = new Map([
    [
      school.census_id,
      {
        web_address: null,
        function_name: null,
        school_level_description: null,
        ...(site ? { school: site } : {}),
      },
    ],
  ]);
  const plan = (fields: Partial<BJurisdiction> = {}) =>
    only(unitsOf([{ ...school, ...fields }], { listing }));

  it('keeps the original site and its attribution while accepting a full agency name there', async () => {
    const original = only(unitsOf([school]));
    const { ctx } = harness(SCHOOL_SITE, NOW);
    expect((await discoverUnit(ctx, 'ZZ', original, REGISTERS)).unit.tried[0]?.result).toBe(
      'not_unit',
    );
    const unit = plan();
    expect(unit.candidates).toEqual(original.candidates);
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.body).toMatchObject({
      found_via: 'unit_website',
      unit_key: school.source_key,
      name: 'Board of Education',
    });
    NO_PERSONAL(result);
  });

  it('adds the unique directory homepage as a fallback and still screens terms and redirects', async () => {
    const unit = plan({ website: PARKED });
    const { ctx, urls, fetcher } = harness({ ...CITY_SITE, ...SCHOOL_SITE }, NOW);
    const { body } = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(body).toMatchObject({
      found_via: 'nces',
      site: S + '/',
      terms: { url: S + '/terms-of-use' },
    });
    expect(body?.pages.some((p) => p.role === 'members')).toBe(true);
    expect(urls().slice(0, 3)).toEqual([PARKED, S + '/', S + '/terms-of-use']);
    const follow = fetcher.requests[1]?.followRedirect;
    expect(follow?.(S + '/home')).toBe(true);
    expect(follow?.('https://elsewhere.example.org/')).toBe(false);
    expect(follow?.(S + '/login')).toBe(false);
    expect(urls()).not.toContain(BOARDDOCS);
    const held = harness(SCHOOL_SITE, NOW);
    const result = await discoverUnit(held.ctx, 'ZZ', plan({ website: null }), {
      ...REGISTERS,
      termsDecisions: new Map([[new URL(S).hostname, 'refuse']]),
    });
    expect(result.unit.tried[0]?.result).toBe('terms_refused');
    const excluded = await discoverUnit(held.ctx, 'ZZ', plan({ website: null }), {
      ...REGISTERS,
      excludedHosts: new Set(['fixtureschools.example.org']),
    });
    expect(excluded.unit.tried[0]?.result).toBe('excluded');
    expect(held.urls()).toEqual([]);
  });

  it('does not substitute one numbered district for another or accept an incidental logo', async () => {
    const district = 'Fixture County School District 42';
    const unit = plan({ website: null });
    if (!unit.school) throw new Error('missing school site');
    const numbered = { ...unit, school: { ...unit.school, name: district } };
    for (const [title, expected] of [
      [district, 'kept'],
      ['Fixture County School District 4', 'not_unit'],
      ['Other District', 'not_unit'],
    ] as const) {
      const { ctx } = harness(
        { [S + '/']: page(title, '<h2>' + district + '</h2><img alt="' + district + '">') },
        NOW,
      );
      expect((await discoverUnit(ctx, 'ZZ', numbered, REGISTERS)).unit.tried[0]?.result).toBe(
        expected,
      );
    }
  });

  it('withholds aliases on other sites, inactive units, colleges and inconsistent Census IDs', async () => {
    const { ctx } = harness({ [PARKED]: page(agency.name) }, NOW);
    const result = await discoverUnit(ctx, 'ZZ', plan({ website: PARKED }), REGISTERS);
    expect(result.unit.tried[0]?.result).toBe('not_unit');
    for (const fields of [
      { census_active: false },
      { census_id: '000104' },
      { kind: 'city' },
      { name: 'Fixture Community College District' },
    ] as const)
      expect(plan({ ...fields, website: null }).candidates).toEqual([]);
  });

  const recent: BodyUnitRow = {
    unit_key: school.source_key,
    kind: 'school_district',
    outcome: 'no_site',
    platform: null,
    tried: [{ found_via: 'census_listing', url: PARKED, result: 'unreachable' }],
    read_on: '2026-12-01',
  };
  async function supplement(
    before: BodyUnitRow,
    answers: Record<string, FakeAnswer> = {},
    options: {
      budget?: number;
      registers?: BodiesRegisters;
      unit?: BodyUnit;
      other?: BodyUnitRow;
    } = {},
  ) {
    const { ctx, urls } = harness(answers, NOW);
    const result = await discoverBodies(ctx, 'ZZ', [options.unit ?? plan({ website: PARKED })], {
      registers: options.registers ?? REGISTERS,
      previous: { bodies: [], units: options.other ? [before, options.other] : [before] },
      unitsInFlight: 1,
      refreshDays: 30,
      budgetMinutes: options.budget ?? null,
      clock: () => 0,
    });
    const row = BodyUnitRowSchema.parse(result.units[0]);
    return { row, requests: urls(), result };
  }

  it('accepts full district owner aliases only when the independent expansion agrees', () => {
    for (const [census, ccd, title] of [
      ['Fixture Community Unit School District 42', 'Fixture CUSD 42', 'Fixture CUSD 42'],
      [
        'Fixture Community Unit School District 42',
        'Fixture CUSD 42',
        'Fixture Community Unit School District No. 42',
      ],
      [
        'Fixture Township High School District 2',
        'Fixture Twp HSD 2',
        'Fixture Township High School District 2',
      ],
      ['Fixture Area School District', 'Fixture Area SD', 'Home | Fixture Area School District'],
      ['Fixture Local School District', 'Fixture Local', 'Fixture Local Schools'],
      [
        'Fixture Community School District',
        'Fixture Comm School District',
        'Fixture Community Schools',
      ],
      [
        'Fixture Community School District',
        'Fixture Comm School District',
        'Fixture Community School District',
      ],
      ['Fixture R-III School District', 'Fixture R-III', 'Fixture R-III Schools'],
    ] as const) {
      expect(
        namesUnit(
          '<title>' + title + '</title>',
          { kind: 'school_district', name: census },
          ccd,
          true,
        ),
      ).toBe(true);
    }
    const owner = {
      kind: 'school_district' as const,
      name: 'Fixture Community Unit School District 42',
    };
    for (const title of [
      'Fixture CUSD 43',
      'Fixture CUSD 42B',
      'Fixture SD 42',
      'Fixture CUSD',
      'Fixture Elementary School',
      'Foundation for Fixture CUSD 42',
      'Fixture CUSD 42 High School',
    ]) {
      expect(
        namesUnit(
          '<title>' + title + '</title><h2>Fixture CUSD 42</h2>',
          owner,
          'Fixture CUSD 42',
          true,
        ),
      ).toBe(false);
    }
    expect(
      namesUnit(
        '<title>Fixture CUSD 42</title><h1>Fixture District 43</h1>',
        owner,
        'Fixture CUSD 42',
        true,
      ),
    ).toBe(false);
    expect(namesUnit('<title>Fixture CUSD 42</title>', owner, 'Fixture CCSD 42', true)).toBe(false);
    expect(namesUnit('<title>Fixture CUSD 42</title>', owner, 'Fixture CUSD 43', true)).toBe(false);
    expect(namesUnit('<title>Fixture CUSD 42</title>', owner, undefined, true)).toBe(false);
  });

  const namedUnit: BodyUnit = {
    ...plan({ website: null }),
    name: 'Fixture Area School District',
    school: { name: 'Fixture Area SD', host: 'fixtureschools.example.org', url: S + '/' },
  };
  const missed = { found_via: 'nces', url: S + '/', result: 'not_unit' } as const;
  const priorName = { ...recent, tried: [...recent.tried, missed] };
  const matched = {
    ...SCHOOL_SITE,
    [S + '/']: page(namedUnit.name, '<a href="/board-of-education">Board of Education</a>'),
  };
  it('tries a changed identity check once on just the rejected district host', async () => {
    const { row, requests, result } = await supplement(priorName, matched, { unit: namedUnit });
    expect(requests[0]).toBe(S + '/');
    expect(requests).not.toContain(PARKED);
    expect(row.tried).toEqual([...priorName.tried, { ...missed, result: 'kept' }]);
    expect(result.bodies[0]?.unit_key).toBe(school.source_key);
    const fail = await supplement(
      priorName,
      { [S + '/']: page('Other Area School District') },
      { unit: namedUnit },
    );
    expect(fail.requests).toEqual([S + '/']);
    expect(fail.row.tried.at(-1)?.school_names).toBe('district-v1');
    expect((await supplement(fail.row, matched, { unit: namedUnit })).requests).toEqual([]);
    // A first visit with this code already considered the expansion.
    const fresh = await supplement(
      recent,
      { [S + '/']: page('Other Area School District') },
      { unit: namedUnit },
    );
    expect(fresh.row.tried).toHaveLength(2);
    expect((await supplement(fresh.row, matched, { unit: namedUnit })).requests).toEqual([]);
    const blocked = await supplement(priorName, matched, {
      unit: namedUnit,
      registers: {
        ...REGISTERS,
        termsDecisions: new Map([['fixtureschools.example.org', 'refuse']]),
      },
    });
    expect(blocked.requests).toEqual([]);
    expect(blocked.row.tried.at(-1)?.result).toBe('terms_refused');
    expect((await supplement(priorName, matched, { unit: namedUnit, budget: 0 })).row).toEqual(
      priorName,
    );
  });
  it('keeps ambiguous and refused site attempts out of the identity retry', async () => {
    for (const result of [
      'blocked',
      'challenged',
      'unreachable',
      'not_html',
      'deferred',
      'terms_unread',
      'terms_held',
      'terms_refused',
      'excluded',
      'forbidden_platform',
      'kept',
    ] as const) {
      expect(
        (
          await supplement({ ...recent, tried: [{ ...missed, result }] }, matched, {
            unit: namedUnit,
          })
        ).requests,
      ).toEqual([]);
    }
    for (const tried of [
      [missed, missed],
      [{ ...missed, url: S + '/other' }],
      [{ ...missed, found_via: 'unit_website' as const }, missed],
      [
        {
          ...missed,
          found_via: 'census_listing' as const,
          result: 'challenged' as const,
          url: PARKED,
        },
        missed,
      ],
    ])
      expect(
        (await supplement({ ...recent, tried }, matched, { unit: namedUnit })).requests,
      ).toEqual([]);
    expect(
      (await supplement(priorName, matched, { unit: { ...namedUnit, name: 'Other District' } }))
        .requests,
    ).toEqual([]);
    expect(
      (
        await supplement(priorName, matched, {
          unit: namedUnit,
          other: { ...priorName, unit_key: 'census:000108' },
        })
      ).requests,
    ).toEqual([]);
  });

  it('tries only the new verified address during the refresh window and preserves the original history', async () => {
    const { row, requests, result } = await supplement(recent, SCHOOL_SITE);
    expect(requests.length).toBeGreaterThan(1);
    expect(requests.every((url) => url.startsWith(S + '/'))).toBe(true);
    expect(row.tried).toEqual([
      ...recent.tried,
      { url: S + '/', found_via: 'nces', result: 'kept' },
    ]);
    expect(result.bodies[0]?.found_via).toBe('nces');
    expect(row.read_on).toBe(TODAY);
    const failed = await supplement(recent);
    expect(failed.requests).toEqual([S + '/']);
    expect(failed.row.outcome).toBe('no_site');
    expect(failed.row.tried).toEqual([
      ...recent.tried,
      { url: S + '/', found_via: 'nces', result: 'unreachable' },
    ]);
    expect((await supplement(failed.row, SCHOOL_SITE)).requests).toEqual([]);
  });
  it('does not advance a refusal, another host alias, a previous directory try, or an ambiguous history', async () => {
    const prior = recent.tried[0];
    if (!prior) throw new Error('missing fixture');
    const other: BodyUnitRow = {
      ...recent,
      unit_key: 'census:000107',
      tried: [{ ...prior, url: S + '/another-site' }],
    };
    expect((await supplement(recent, SCHOOL_SITE, { other })).requests).toEqual([]);
    for (const tried of [
      ...(
        [
          'blocked',
          'challenged',
          'terms_refused',
          'terms_unread',
          'excluded',
          'forbidden_platform',
          'kept',
        ] as const
      ).map((result) => [{ ...prior, result }]),
      [{ ...prior, url: S + '/directory' }],
      [{ ...prior, url: 'https://fixtureschools.example.org/old' }],
      [{ ...prior, url: 'https://old.fixtureschools.example.org/' }],
      [{ ...prior, found_via: 'nces' as const }],
      Array.from({ length: 10 }, () => prior),
    ]) {
      expect((await supplement({ ...recent, tried }, SCHOOL_SITE)).requests).toEqual([]);
    }
    for (const outcome of ['terms_held', 'no_body_pages', 'forbidden_platform'] as const)
      expect((await supplement({ ...recent, outcome }, SCHOOL_SITE)).requests).toEqual([]);
    const unproven = only(
      unitsOf([{ ...school, website: PARKED }], {
        extra: new Map([[school.source_key, [{ url: S + '/', found_via: 'nces' }]]]),
      }),
    );
    expect((await supplement(recent, SCHOOL_SITE, { unit: unproven })).requests).toEqual([]);
    expect((await supplement({ ...recent, read_on: '2026-12-30' }, SCHOOL_SITE)).requests).toEqual(
      [],
    );
    const verified = { ...REGISTERS, verifiedUnits: new Set([recent.unit_key]) };
    expect((await supplement(recent, SCHOOL_SITE, { registers: verified })).requests).toEqual([]);
    expect((await supplement(recent, SCHOOL_SITE, { budget: 0 })).row).toEqual(recent);
  });
  it('skips off-site terms without holding the site, respects the live budget and uses the regular order when stale', async () => {
    const offSite = await supplement(recent, {
      [S + '/']: page(
        agency.name,
        '<a href="https://legal.fixtureschools.example.org/terms">Terms of use</a>',
      ),
    });
    expect(offSite.requests).toEqual([S + '/', S + '/sitemap.xml']);
    expect(offSite.row.outcome).toBe('no_body_pages');
    const deferred = await supplement(recent, {
      [S + '/']: { kind: 'disallowed', reason: 'host_cap' },
    });
    expect(deferred.row).toEqual(recent);
    const unread = await supplement(recent, { [S + '/']: saved('school-home') });
    expect(unread.row.tried.at(-1)?.result).toBe('kept');
    const stale = await supplement({ ...recent, read_on: '2026-10-01' }, SCHOOL_SITE);
    expect(stale.requests[0]).toBe(PARKED);
    expect(stale.requests).toContain(S + '/');
    expect(stale.row.tried).toHaveLength(2);
  });

  it('rejects shared hosts, multi-tenant URLs, sign-in addresses and unsafe input', () => {
    const other = {
      ...agency,
      leaid: '0999902',
      status: 2,
      website: 'http://fixtureschools.example.org/other',
    };
    expect(
      schoolSites({ ...links, directory: new Map(links.directory).set(other.leaid, other) }).size,
    ).toBe(0);
    for (const website of [
      S + '/?district=1',
      S + '/district',
      'https://login.example.org',
      'https://user@district.example.org',
      'javascript:fixture',
    ]) {
      expect(
        schoolSites({ ...links, directory: new Map([[agency.leaid, { ...agency, website }]]) })
          .size,
      ).toBe(0);
    }
  });

  it('requires a full name on new leads even when part of the Census name would match', async () => {
    const unit = plan({ name: 'Fixture Schools', website: null });
    for (const name of [
      'North Fixture County Schools',
      'Fixture County Schools District 2',
      'Fixture Schools',
    ]) {
      const { ctx } = harness({ [S + '/']: page(name) }, NOW);
      expect((await discoverUnit(ctx, 'ZZ', unit, REGISTERS)).unit.tried[0]?.result).toBe(
        'not_unit',
      );
    }
  });
});

describe('discoverUnit over saved sites', () => {
  it('finds a county board and its pages on a CivicPlus site', async () => {
    const { ctx, urls } = harness(COUNTY_SITE, NOW);
    const result = await discoverUnit(ctx, 'ZZ', only(unitsOf([COUNTY])), REGISTERS);
    expect(result.body).toEqual({
      unit_key: 'census:000101',
      office_type_ids: ['county-commission'],
      name: 'Board of Commissioners',
      site: `${C}/`,
      platform: 'civicplus',
      pages: [
        { url: `${C}/170/Board-of-Commissioners`, page_kind: 'site', role: 'home' },
        { url: `${C}/171/Commissioners`, page_kind: 'roster', role: 'members' },
        { url: `${C}/174/Meeting-Schedule`, page_kind: 'site', role: 'meetings' },
        { url: `${C}/AgendaCenter`, page_kind: 'site', role: 'meetings' },
        { url: `${C}/172/Compensation`, page_kind: 'site', role: 'compensation' },
        { url: `${C}/173/Contact-the-Board`, page_kind: 'site', role: 'contact' },
      ],
      found_via: 'unit_website',
      read_on: TODAY,
      terms: { url: `${C}/Terms`, read_on: TODAY, decision: 'allow' },
    });
    expect(result.unit).toEqual({
      unit_key: 'census:000101',
      kind: 'county',
      outcome: 'body',
      platform: 'civicplus',
      tried: [{ found_via: 'unit_website', url: `${C}/`, result: 'kept' }],
      read_on: TODAY,
    });
    GoverningBodyRowSchema.parse(result.body);
    NO_PERSONAL(result);
    // Never a sign-in page, another board, a member's page or another host.
    expect(urls()).not.toContain(`${C}/Login.aspx`);
    expect(urls()).not.toContain(`${C}/200/Planning-Board`);
    expect(urls()).not.toContain(`${C}/Directory.aspx?EID=5`);
    expect(urls().every((url) => url.startsWith(`${C}/`))).toBe(true);
    expect(urls().length).toBeLessThanOrEqual(30);
  });

  it('passes over a parked site that does not name the city and keeps the listed one', async () => {
    const { ctx } = harness(CITY_SITE, NOW);
    const result = await discoverUnit(
      ctx,
      'ZZ',
      only(unitsOf([CITY], { listing: CITY_LISTING })),
      REGISTERS,
    );
    expect(result.unit.tried).toEqual([
      { found_via: 'unit_website', url: PARKED, result: 'not_unit' },
      { found_via: 'census_listing', url: `${T}/`, result: 'kept' },
    ]);
    expect(result.body).toMatchObject({
      unit_key: 'census:000102',
      office_type_ids: ['city-council'],
      name: 'City Council',
      site: `${T}/`,
      platform: 'primegov',
      found_via: 'census_listing',
      terms: { url: `${T}/privacy.php`, read_on: TODAY, decision: 'allow' },
    });
    expect(result.body?.pages).toEqual([
      { url: `${T}/government/city_council/index.php`, page_kind: 'site', role: 'home' },
      { url: `${T}/government/city_council/members.php`, page_kind: 'roster', role: 'members' },
      {
        url: 'https://fixtureville.primegov.com/public/portal',
        page_kind: 'site',
        role: 'meetings',
      },
      {
        url: `${T}/government/city_council/compensation.php`,
        page_kind: 'site',
        role: 'compensation',
      },
      { url: `${T}/government/city_council/contact.php`, page_kind: 'site', role: 'contact' },
    ]);
  });

  it('records a school board on BoardDocs and never requests BoardDocs', async () => {
    const { ctx, urls } = harness(SCHOOL_SITE, NOW);
    const result = await discoverUnit(ctx, 'ZZ', only(unitsOf([SCHOOL])), REGISTERS);
    expect(result.body).toMatchObject({
      unit_key: 'census:000103',
      office_type_ids: ['school-board'],
      name: 'Board of Education',
      platform: 'boarddocs',
      pages: [
        { url: `${S}/board-of-education`, page_kind: 'site', role: 'home' },
        { url: `${S}/board-of-education/board-members`, page_kind: 'roster', role: 'members' },
        { url: `${S}/board-of-education/meetings`, page_kind: 'site', role: 'meetings' },
      ],
    });
    expect(urls().some((url) => url.includes('boarddocs'))).toBe(false);
    expect(JSON.stringify(result.body)).not.toContain('boarddocs.com');
  });

  it('finds a water district board through a state directory and an about page', async () => {
    const { ctx } = harness(DISTRICT_SITE, NOW);
    const result = await discoverUnit(
      ctx,
      'ZZ',
      only(unitsOf([DISTRICT], { extra: DISTRICT_EXTRA })),
      REGISTERS,
    );
    expect(result.body).toEqual({
      unit_key: 'census:000104',
      office_type_ids: ['water-district-board'],
      name: 'Board of Directors',
      site: `${W}/`,
      platform: 'wordpress',
      pages: [
        { url: `${W}/board-of-directors/`, page_kind: 'site', role: 'home' },
        { url: `${W}/board-meetings/`, page_kind: 'site', role: 'meetings' },
        { url: `${W}/board-of-directors/compensation/`, page_kind: 'site', role: 'compensation' },
      ],
      found_via: 'state_directory',
      read_on: TODAY,
      terms: { url: `${W}/disclaimer/`, read_on: TODAY, decision: 'allow' },
    });
    NO_PERSONAL(result);
  });

  it('takes a Legistar client as the site of a city with no other', async () => {
    const L = 'https://fixtureharbor.legistar.com';
    const { ctx } = harness(
      {
        [`${L}/Calendar.aspx`]: html(
          '<html><head><title>Fixture Harbor - Calendar</title></head><body><header><h1>City of Fixture Harbor</h1></header><select><option>All Departments</option><option>Planning Commission</option><option>City Council</option></select></body></html>',
        ),
      },
      NOW,
    );
    const unit = only(
      unitsOf(
        [
          fixtureUnit({
            source_key: 'census:000106',
            state: 'ZZ',
            kind: 'city',
            name: 'Fixture Harbor city',
          }),
        ],
        {
          legistar: [
            {
              client: 'fixtureharbor',
              pid6: '000106',
              jurisdiction: 'census:000106',
              state: 'ZZ',
              answer: 'ok',
              events_365: 12,
              last_event_on: '2026-12-01',
              checked_on: '2026-12-06',
            },
          ],
        },
      ),
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.body).toEqual({
      unit_key: 'census:000106',
      office_type_ids: ['city-council'],
      name: 'City Council',
      site: `${L}/Calendar.aspx`,
      platform: 'legistar',
      pages: [
        { url: `${L}/People.aspx`, page_kind: 'roster', role: 'members' },
        { url: `${L}/Calendar.aspx`, page_kind: 'site', role: 'meetings' },
      ],
      found_via: 'legistar',
      read_on: TODAY,
      terms: { url: null, read_on: TODAY, decision: 'no_terms_found' },
    });
  });

  it('records a unit whose only site is on a forbidden platform without a request', async () => {
    const { ctx, urls } = harness({}, NOW);
    const unit = only(
      unitsOf([
        fixtureUnit({
          source_key: 'census:000107',
          state: 'ZZ',
          kind: 'school_district',
          name: 'Fixture Charter Schools',
          website: BOARDDOCS,
        }),
      ]),
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.body).toBeNull();
    expect(result.unit).toMatchObject({
      outcome: 'forbidden_platform',
      platform: 'boarddocs',
      tried: [{ found_via: 'unit_website', url: BOARDDOCS, result: 'forbidden_platform' }],
    });
    expect(urls()).toEqual([]);
  });

  it('counts a unit no_site with what was tried, the challenged address among them', async () => {
    const challenged = 'https://www.fixture-town.example.gov/';
    const gone = 'https://fixture-town.example.org/';
    const refused = 'https://refused.example.gov/';
    const { ctx, urls } = harness({ [challenged]: { kind: 'challenge', status: 403 } }, NOW);
    const unit = only(
      unitsOf(
        [
          fixtureUnit({
            source_key: 'census:000108',
            state: 'ZZ',
            kind: 'township',
            name: 'Fixture township',
            website: challenged,
          }),
        ],
        {
          listing: new Map([
            ['000108', { web_address: gone, function_name: null, school_level_description: null }],
          ]),
          extra: new Map([['census:000108', [{ url: refused, found_via: 'civic_platform' }]]]),
        },
      ),
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, {
      ...REGISTERS,
      termsDecisions: new Map([['refused.example.gov', 'refuse']]),
    });
    expect(result.unit).toEqual({
      unit_key: 'census:000108',
      kind: 'township',
      outcome: 'no_site',
      platform: null,
      tried: [
        { found_via: 'unit_website', url: challenged, result: 'challenged' },
        { found_via: 'census_listing', url: gone, result: 'unreachable' },
        { found_via: 'civic_platform', url: refused, result: 'terms_refused' },
      ],
      read_on: TODAY,
    });
    expect(urls()).toEqual([
      challenged,
      gone,
      'https://www.fixture-town.example.org/',
      'http://fixture-town.example.org/',
    ]);
  });

  it('wires confirmSiteIdentity: official lists allow name-test OR strict proof, while unverified guesses require strict proof and reject look-alikes', async () => {
    const officialUrl = 'https://portal.fixtureville.example.gov/';
    const guessUrl = 'https://fixtureville-guess.example.com/';
    const unitWithIdentity: BodyUnit = {
      ...only(
        unitsOf([
          fixtureUnit({
            source_key: 'census:000110',
            state: 'ZZ',
            kind: 'city',
            name: 'Fixtureville city',
          }),
        ]),
      ),
      identity: { city: 'Fixtureville', county: 'Fixture', zip: '99001', address1: '100 Main St' },
      candidates: [{ url: officialUrl, found_via: 'site_table', requireStrictIdentity: false }],
    };

    // Official curated list: generic title fails namesUnit, but postal address + ZIP passes confirmSiteIdentity.
    const official = harness(
      {
        [officialUrl]: html(
          htmlPage(
            'Municipal Portal',
            [['/council', 'City Council']],
            '100 Main St, Fixtureville, ZZ 99001. City Council agendas and minutes.',
          ),
        ),
        [`${officialUrl}council`]: page('City Council Members', '<h1>City Council</h1>'),
      },
      NOW,
    );
    const officialRes = await discoverUnit(official.ctx, 'ZZ', unitWithIdentity, REGISTERS);
    expect(officialRes.body?.site).toBe(officialUrl);
    expect(officialRes.unit.tried[0]?.result).toBe('kept');

    // Unverified guess (name_rule / requireStrictIdentity: true): look-alike title passes namesUnit,
    // but fails confirmSiteIdentity (guide / no ZIP / no governance) -> MUST be rejected as not_unit!
    const guessUnit: BodyUnit = {
      ...unitWithIdentity,
      candidates: [{ url: guessUrl, found_via: 'name_rule', requireStrictIdentity: true }],
    };
    const lookAlike = harness(
      {
        [guessUrl]: html(
          htmlPage(
            'Visit Fixtureville - Local Guide',
            [['/hotels', 'Hotels']],
            'Local guide and tourism for Fixtureville.',
          ),
        ),
      },
      NOW,
    );
    const guessRes = await discoverUnit(lookAlike.ctx, 'ZZ', guessUnit, REGISTERS);
    expect(guessRes.body).toBeNull();
    expect(guessRes.unit.tried[0]?.result).toBe('not_unit');
  });

  it('always appends the .gov registry address as the last candidate even when a unit already has a website', () => {
    const units = planBodyUnits(
      'ZZ',
      [{ ...CITY, website: PARKED }],
      new Map(),
      [],
      new Map([
        [
          CITY.source_key,
          [
            { url: 'https://table.fixtureville.example.org/', found_via: 'site_table' },
            {
              url: 'https://guess.fixtureville.example.com/',
              found_via: 'name_rule',
              requireStrictIdentity: true,
            },
          ],
        ],
      ]),
      new Map([[CITY.source_key, 'https://fixturevillezz.gov/']]),
    );
    expect(only(units).candidates.map((c) => [c.found_via, c.url])).toEqual([
      ['unit_website', PARKED],
      ['site_table', 'https://table.fixtureville.example.org/'],
      ['name_rule', 'https://guess.fixtureville.example.com/'],
      ['dotgov', 'https://fixturevillezz.gov/'],
    ]);
  });

  it('recovers a dead candidate URL via alternate www. and root fallbacks in discoverUnit without retrying challenges', async () => {
    const primary = 'https://fixture-recover.example.org/old-page';
    const root = 'https://fixture-recover.example.org/';
    const { ctx, urls } = harness(
      {
        [root]: html(htmlPage('City of Fixture Recover', [['/city-council', 'City Council']])),
        [`${root}city-council`]: page('City Council | Fixture Recover'),
      },
      NOW,
    );
    const unit = only(
      unitsOf([
        fixtureUnit({
          source_key: 'census:000111',
          state: 'ZZ',
          kind: 'city',
          name: 'Fixture Recover city',
          website: primary,
        }),
      ]),
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.body?.site).toBe(root);
    expect(urls()).toContain(primary);
    expect(urls()).toContain(root);
  });

  it('keeps official site tables independent from stage 9 site_candidates resets in bodiesDiscoverStage', async () => {
    const tableSite = 'https://fixture-table-only.example.org/';
    const tableUnit = fixtureUnit({
      source_key: 'census:000112',
      state: 'ZZ',
      kind: 'city',
      name: 'Fixture Table City',
      website: null,
    });
    const officialTables = new Map<string, readonly SiteCandidate[]>([
      [
        'census:000112',
        [{ url: tableSite, found_via: 'site_table', requireStrictIdentity: false }],
      ],
    ]);
    // Even when stage 9's extraCandidates (`site_candidates`) is wiped empty on every run,
    // officialSiteTables still supplies the unit's candidate.
    const merged = mergeExtraCandidates(new Map(), officialTables);
    expect(merged.get('census:000112')).toEqual(officialTables.get('census:000112'));

    const { ctx, bucket } = harness(
      {
        [tableSite]: html(htmlPage('Fixture Table City', [['/city-council', 'City Council']])),
        [`${tableSite}city-council`]: page('City Council | Fixture Table City'),
      },
      NOW,
    );
    await writeStageOutput(bucket, 's01-base', 'ZZ', { jurisdictions: [tableUnit] });
    const stage = bodiesDiscoverStage({
      registers: () => Promise.resolve(REGISTERS),
      extraCandidates: () => Promise.resolve(new Map()),
      officialSiteTables: () => officialTables,
      clock: () => NOW.getTime(),
    });
    const firstRun = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(firstRun.exitCode).toBe(0);
    const bodies =
      (await loadStageRows(ctx, 's09-bodies', 'ZZ', 'bodies', GoverningBodyRowSchema)) ?? [];
    expect(bodies.map((b) => [b.unit_key, b.found_via, b.site])).toEqual([
      ['census:000112', 'site_table', tableSite],
    ]);
  });

  it('proceeds past terms-only prose on a saved site while stopping on technical refusal', async () => {
    const H = 'https://www.fixture-village.example.gov';
    const { ctx, urls } = harness(
      {
        [`${H}/`]: html(
          htmlPage('Village of Fixture Glen', [
            ['/board-of-trustees', 'Board of Trustees'],
            ['/terms', 'Terms of Use'],
          ]),
        ),
        [`${H}/terms`]: page(
          'Terms',
          '<p>Automated scraping or crawling of this site is prohibited.</p>',
        ),
        [`${H}/board-of-trustees`]: page('Board of Trustees', '<h1>Board of Trustees</h1>'),
      },
      NOW,
    );
    const unit = only(
      unitsOf([
        fixtureUnit({
          source_key: 'census:000109',
          state: 'ZZ',
          kind: 'city',
          name: 'Fixture Glen village',
          website: `${H}/`,
        }),
      ]),
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.body).not.toBeNull();
    expect(result.unit.outcome).toBe('body');
    expect(urls()).toContain(`${H}/terms`);
    expect(urls()).toContain(`${H}/board-of-trustees`);

    const challenged = harness(
      {
        [`${H}/`]: html(
          htmlPage('Village of Fixture Glen', [
            ['/board-of-trustees', 'Board of Trustees'],
            ['/terms', 'Terms of Use'],
          ]),
        ),
        [`${H}/terms`]: { kind: 'challenge', status: 403 },
      },
      NOW,
    );
    const blocked = await discoverUnit(challenged.ctx, 'ZZ', unit, REGISTERS);
    expect(blocked.body).toBeNull();
    expect(blocked.unit.outcome).toBe('no_site');
    expect(blocked.unit.tried.at(-1)?.result).toBe('challenged');
    expect(challenged.urls()).toEqual([`${H}/`, `${H}/terms`]);
  });
});

describe('the stage', () => {
  const stage = (opts: Partial<Parameters<typeof bodiesDiscoverStage>[0]> = {}) =>
    bodiesDiscoverStage({
      registers: () => Promise.resolve(REGISTERS),
      extraCandidates: () => Promise.resolve(DISTRICT_EXTRA),
      clock: () => NOW.getTime(),
      ...opts,
    });

  async function outputs(ctx: Parameters<typeof loadStageRows>[0]) {
    return {
      bodies:
        (await loadStageRows(ctx, 's09-bodies', 'ZZ', 'bodies', GoverningBodyRowSchema)) ?? [],
      units: (await loadStageRows(ctx, 's09-bodies', 'ZZ', 'units', BodyUnitRowSchema)) ?? [],
    };
  }

  it('writes the bodies and the units of a state from stage 1, and skips a state without it', async () => {
    const { ctx, bucket } = harness({ ...COUNTY_SITE, ...SCHOOL_SITE, ...DISTRICT_SITE }, NOW);
    await writeStageOutput(bucket, 's01-base', 'ZZ', {
      jurisdictions: [
        COUNTY,
        SCHOOL,
        DISTRICT,
        fixtureUnit({ source_key: 'state:ZZ', kind: 'state', state: 'ZZ' }),
      ],
    });
    const run = await runStage(stage(), ctx, ['ZZ', 'YY'], { dryRun: false });
    expect(run.exitCode).toBe(0);
    expect(run.summaries.map((s) => [s.state, s.status])).toEqual([
      ['ZZ', 'done'],
      ['YY', 'skipped'],
    ]);
    const { bodies, units } = await outputs(ctx);
    expect(bodies.map((b) => [b.unit_key, b.platform])).toEqual([
      ['census:000101', 'civicplus'],
      ['census:000103', 'boarddocs'],
      ['census:000104', 'wordpress'],
    ]);
    expect(units.map((u) => [u.unit_key, u.outcome])).toEqual([
      ['census:000101', 'body'],
      ['census:000103', 'body'],
      ['census:000104', 'body'],
    ]);
  });

  it('tries a newly available source after an empty discovery, but honors cached refusals', async () => {
    const unit: BodyUnitRow = {
      unit_key: 'census:000101',
      kind: 'county',
      outcome: 'no_site',
      platform: null,
      tried: [],
      read_on: '2026-12-01',
    };
    const check = async (before: BodyUnitRow, available: boolean) => {
      const { ctx, urls } = harness(COUNTY_SITE, NOW);
      const result = await discoverBodies(
        ctx,
        'ZZ',
        unitsOf([available ? COUNTY : { ...COUNTY, website: null }]),
        {
          registers: REGISTERS,
          previous: { bodies: [], units: [before] },
          budgetMinutes: null,
          unitsInFlight: 1,
          refreshDays: 30,
          clock: () => NOW.getTime(),
        },
      );
      return { urls: urls(), count: result.bodies.length };
    };
    expect((await check(unit, true)).count).toBe(1);
    expect((await check(unit, false)).urls).toEqual([]);
    expect((await check({ ...unit, outcome: 'terms_held' }, true)).urls).toEqual([]);
    expect(
      (
        await check(
          { ...unit, tried: [{ found_via: 'unit_website', url: C + '/', result: 'excluded' }] },
          true,
        )
      ).urls,
    ).toEqual([]);
  });

  it('pairs due priorities with population order within each tier and respects the budget', async () => {
    const key = (n: number) => 'census:21000' + String(n);
    const url = (n: number) => 'https://fixture-' + String(n) + '.example.gov/';
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const units = unitsOf(
      ids.map((n) => ({ ...COUNTY, source_key: key(n), website: url(n), population: 100 - n })),
    );
    const { ctx, bucket, urls } = harness(
      Object.fromEntries(ids.map((n) => [url(n), page('Unrelated site')])),
      NOW,
    );
    const version = '20261214T050000Z-full';
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version,
        manifest: 'bundles/' + version + '/manifest.json',
        published_at: '2026-12-14T05:00:00.000Z',
      },
      BundlePointerSchema,
    );
    await publishDiscovery(bucket, 'KY', version, TODAY, [7, 8, 6, 4, 3].map(key));
    const before = [5, 6, 7].map((n): BodyUnitRow => ({
      unit_key: key(n),
      kind: 'county',
      outcome: 'terms_held',
      platform: null,
      tried: [],
      read_on: n === 7 ? TODAY : '2026-10-01',
    }));
    let tick = 0;
    const found = await discoverBodies(ctx, 'KY', units, {
      registers: { ...REGISTERS, verifiedUnits: new Set([key(8)]) },
      previous: { bodies: [], units: before },
      unitsInFlight: 1,
      refreshDays: 30,
      budgetMinutes: 1,
      clock: () => tick++ * 10000,
    });
    expect(urls()).toEqual([4, 1, 3, 2, 6].map(url));
    expect(found.counts.read).toBe(5);
    expect(found.units.filter((u) => u.unit_key === key(5) || u.unit_key === key(7))).toEqual([
      before[0],
      before[2],
    ]);
  });

  it('keeps a recent result without a request, leaves a verified unit alone, and stops at the budget', async () => {
    const previousBody: GoverningBodyRow = {
      unit_key: 'census:000101',
      office_type_ids: ['county-commission'],
      name: 'Board of Commissioners',
      site: `${C}/`,
      platform: 'civicplus',
      pages: [{ url: `${C}/170/Board-of-Commissioners`, page_kind: 'site', role: 'home' }],
      found_via: 'unit_website',
      read_on: '2026-12-01',
      terms: { url: null, read_on: '2026-12-01', decision: 'no_terms_found' },
    };
    const previousUnit: BodyUnitRow = {
      unit_key: 'census:000101',
      kind: 'county',
      outcome: 'body',
      platform: 'civicplus',
      tried: [{ found_via: 'unit_website', url: `${C}/`, result: 'kept' }],
      read_on: '2026-12-01',
    };
    const { ctx, urls } = harness({ ...SCHOOL_SITE }, NOW);
    const units = unitsOf([COUNTY, SCHOOL, DISTRICT], { extra: DISTRICT_EXTRA });
    const found = await discoverBodies(ctx, 'ZZ', units, {
      registers: { ...REGISTERS, verifiedUnits: new Set(['census:000104']) },
      previous: { bodies: [previousBody], units: [previousUnit] },
      budgetMinutes: null,
      unitsInFlight: 2,
      refreshDays: 30,
      clock: () => NOW.getTime(),
    });
    expect(found.bodies.map((b) => b.unit_key)).toEqual(['census:000101', 'census:000103']);
    expect(found.bodies[0]).toEqual(previousBody);
    expect(found.units.map((u) => [u.unit_key, u.outcome])).toEqual([
      ['census:000101', 'body'],
      ['census:000103', 'body'],
      ['census:000104', 'registry'],
    ]);
    expect(urls().every((url) => url.startsWith(`${S}/`))).toBe(true);
    expect(found.counts.read).toBe(1);

    // A cached body whose last page was retired must be rediscovered inside the refresh window.
    const retried = await discoverBodies(harness(COUNTY_SITE, NOW).ctx, 'ZZ', unitsOf([COUNTY]), {
      registers: REGISTERS,
      previous: { bodies: [], units: [previousUnit] },
      budgetMinutes: null,
      unitsInFlight: 1,
      refreshDays: 30,
      clock: () => NOW.getTime(),
    });
    expect(retried.counts.read).toBe(1);
    expect(retried.bodies.map((b) => b.unit_key)).toEqual([previousUnit.unit_key]);

    const stopped = await discoverBodies(harness({}, NOW).ctx, 'ZZ', units, {
      registers: REGISTERS,
      previous: { bodies: [], units: [] },
      budgetMinutes: 0,
      unitsInFlight: 2,
      refreshDays: 30,
      clock: () => NOW.getTime(),
    });
    expect(stopped.bodies).toEqual([]);
    expect(stopped.units.map((u) => [u.outcome, u.read_on])).toEqual([
      ['not_reached', null],
      ['not_reached', null],
      ['not_reached', null],
    ]);
  });
});

describe('supplemental same-site navigation', () => {
  const route = C + '/government/commissioners';
  const unit = {
    ...only(unitsOf([COUNTY])),
    candidates: [{ url: C + '/', found_via: 'unit_website' as const, directory: route }],
  };
  const home = page('Fixture County', '<h1>Fixture County</h1>');
  it('requires the live title or heading to establish the role', async () => {
    const { ctx, urls, fetcher } = harness(
      { [C + '/']: home, [route]: page('Fixture County', '<h1>County Commissioners Members</h1>') },
      NOW,
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(urls()).toEqual([C + '/', route]);
    expect(fetcher.requests.at(-1)?.followRedirect?.(C + '/another')).toBe(false);
    expect(result.body?.pages).toContainEqual(
      expect.objectContaining({ url: route, role: 'members' }),
    );
  });
  it('never promotes a path on its own or when a stale directory redirects', async () => {
    for (const title of [
      'Fixture County',
      'Former Council Members',
      'Planning Board Members',
      'Not Found',
      'Sign In',
    ]) {
      const { ctx } = harness({ [C + '/']: home, [route]: page(title) }, NOW);
      expect(
        (await discoverUnit(ctx, 'ZZ', unit, REGISTERS)).body?.pages.some((v) => v.url === route),
      ).not.toBe(true);
    }
  });
  it('cannot visit another host or override exclusions, site identity or existing membership', async () => {
    const denied = harness({ [C + '/']: home }, NOW);
    await discoverUnit(denied.ctx, 'ZZ', unit, {
      ...REGISTERS,
      excludedHosts: new Set([new URL(C).hostname]),
    });
    expect(denied.urls()).toEqual([]);
    const different = harness({ [C + '/']: page('Other County') }, NOW);
    await discoverUnit(different.ctx, 'ZZ', unit, REGISTERS);
    expect(different.urls()).toEqual([C + '/']);
    const known = harness(COUNTY_SITE, NOW);
    await discoverUnit(known.ctx, 'ZZ', unit, REGISTERS);
    expect(known.urls()).not.toContain(route);
    for (const directory of ['https://other.example.gov/commissioners', C + '/council/contacts']) {
      const { ctx, urls } = harness({ [C + '/']: home }, NOW);
      await discoverUnit(
        ctx,
        'ZZ',
        { ...unit, candidates: [{ url: C + '/', found_via: 'unit_website', directory }] },
        REGISTERS,
      );
      expect(urls()).toEqual([C + '/']);
    }
  });
});

describe('one incremental review of a newly available same-site directory', () => {
  const site = C + '/',
    route = C + '/government/commissioners';
  const unit: BodyUnit = {
    ...only(unitsOf([COUNTY])),
    candidates: [{ url: site, found_via: 'unit_website', directory: route }],
  };
  const old = '2026-12-01';
  const kept: BodyUnitRow = {
    unit_key: unit.key,
    kind: unit.kind,
    outcome: 'body',
    platform: 'civicplus',
    tried: [{ found_via: 'unit_website', url: site, result: 'kept' }],
    read_on: old,
  };
  const body: GoverningBodyRow = {
    unit_key: unit.key,
    office_type_ids: ['county-commission'],
    name: 'Board of Commissioners',
    found_via: 'unit_website',
    site,
    read_on: old,
    platform: 'civicplus',
    terms: { url: null, read_on: old, decision: 'no_terms_found' },
    pages: [
      { url: C + '/board', role: 'home', page_kind: 'site' },
      { url: C + '/meetings', role: 'meetings', page_kind: 'site' },
      { url: C + '/pay', role: 'compensation', page_kind: 'site' },
    ],
  };
  const previous = { units: [kept], bodies: [body] };
  const response = page('Fixture County', '<h1>County Commissioners Members</h1>');
  async function run(
    options: {
      before?: { units: readonly BodyUnitRow[]; bodies: readonly GoverningBodyRow[] };
      siteAnswers?: Record<string, FakeAnswer>;
      registers?: BodiesRegisters;
      budget?: number;
      plan?: BodyUnit;
    } = {},
  ) {
    const { ctx, urls, fetcher } = harness(
      { ...COUNTY_SITE, [route]: response, ...options.siteAnswers },
      NOW,
    );
    const result = await discoverBodies(ctx, 'ZZ', [options.plan ?? unit], {
      previous: options.before ?? previous,
      registers: options.registers ?? REGISTERS,
      budgetMinutes: options.budget ?? null,
      refreshDays: 30,
      unitsInFlight: 1,
      clock: () => NOW.getTime(),
    });
    return { result, urls: urls(), fetcher };
  }
  it('rechecks home and terms only before the hint, retaining older facts and their date', async () => {
    const { result, urls, fetcher } = await run();
    expect(urls).toEqual([site, C + '/Terms', route]);
    expect(fetcher.requests.at(-1)?.followRedirect?.(site)).toBe(false);
    expect(result.bodies).toEqual([
      {
        ...body,
        terms: { url: C + '/Terms', read_on: TODAY, decision: 'allow' },
        pages: [...body.pages, { url: route, role: 'members', page_kind: 'roster' }],
      },
    ]);
    expect(BodyUnitRowSchema.parse(result.units[0])).toEqual({
      ...kept,
      directory_review: { url: route, read_on: TODAY },
    });
    expect((await run({ before: result })).urls).toEqual([]);
  });
  it('can recover a kept site without a body, and requires an actual current body name', async () => {
    const before = { units: [{ ...kept, outcome: 'no_body_pages' as const }], bodies: [] };
    const result = await run({ before, siteAnswers: { [site]: page('Fixture County') } });
    expect(result.result.bodies[0]?.pages).toEqual([
      { url: route, role: 'members', page_kind: 'roster' },
    ]);
    expect(result.result.bodies[0]?.read_on).toBe(TODAY);
    const miss = await run({
      before,
      siteAnswers: { [site]: page('Fixture County'), [route]: page('Fixture County') },
    });
    expect(miss.result.bodies).toEqual([]);
    expect((await run({ before: miss.result })).urls).toEqual([]);
  });
  it('does not retry a path after a challenge on the ordinary site walk', async () => {
    const board = C + '/board-of-commissioners';
    const { ctx, urls } = harness(
      {
        [site]: page(
          'Fixture County',
          '<a href="/board-of-commissioners">Board of Commissioners</a>',
        ),
        [board]: { kind: 'challenge', status: 403 },
        [route]: response,
      },
      NOW,
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(urls()).toEqual([site, board]);
    expect(result.unit.directory_review).toEqual({ url: route, read_on: TODAY });
    const before = { units: [{ ...result.unit, read_on: old }], bodies: [] };
    expect((await run({ before })).urls).toEqual([]);
  });
  it('retains richer pages and closes the supplemental attempt on a failed or ambiguous route', async () => {
    for (const answer of [
      page('Former Commissioners'),
      page('Sign In'),
      { kind: 'challenge' as const, status: 403 },
    ]) {
      const { result } = await run({ siteAnswers: { [route]: answer } });
      expect(result.bodies).toEqual([body]);
      expect((await run({ before: result })).urls).toEqual([]);
    }
    const full = {
      ...body,
      pages: [
        ...body.pages,
        { url: C + '/council', role: 'home' as const, page_kind: 'site' as const },
      ],
    };
    const { result } = await run({
      before: { units: [kept], bodies: [full] },
      siteAnswers: { [route]: page('Board of Commissioners') },
    });
    expect(result.bodies).toEqual([full]);
  });
  it('does not re-open existing rosters, ambiguous hosts, prior site refusals or same-day reads', async () => {
    const roster: GoverningBodyRow = {
      ...body,
      pages: [...body.pages, { url: C + '/members', role: 'members', page_kind: 'roster' }],
    };
    const cases: Array<{ units: BodyUnitRow[]; bodies: GoverningBodyRow[] }> = [
      { units: [kept], bodies: [roster] },
      {
        units: [kept],
        bodies: [{ ...body, pages: [{ url: route + '/', role: 'home', page_kind: 'site' }] }],
      },
      { units: [kept, { ...kept, unit_key: 'census:000105' }], bodies: [body] },
      { units: [{ ...kept, read_on: TODAY }], bodies: [{ ...body, read_on: TODAY }] },
      {
        units: [{ ...kept, tried: [{ url: site, found_via: 'unit_website', result: 'blocked' }] }],
        bodies: [body],
      },
      { units: [kept], bodies: [{ ...body, read_on: '2026-10-01' }] },
    ];
    for (const before of cases) expect((await run({ before })).urls).toEqual([]);
    expect((await run({ budget: 0 })).urls).toEqual([]);
    const capped = await run({
      siteAnswers: { [site]: { kind: 'disallowed', reason: 'daily_cap' } },
    });
    expect(capped.result.units).toEqual([kept]);
    expect(capped.result.bodies).toEqual([body]);
  });
  it('proceeds past terms-only prose while honoring registry entries, origin, site identity and full refresh', async () => {
    const termsOnly = await run({
      siteAnswers: {
        [C + '/Terms']: page(
          'Terms',
          '<p>Automated scraping or crawling of this site is prohibited.</p>',
        ),
      },
    });
    expect(termsOnly.urls).toContain(C + '/Terms');
    expect(termsOnly.result.units[0]?.outcome).toBe('body');
    expect(termsOnly.result.bodies).toHaveLength(1);
    const refused = await run({
      siteAnswers: {
        [C + '/Terms']: { kind: 'challenge', status: 403 },
      },
    });
    expect(refused.result.units[0]?.outcome).toBe('no_site');
    expect(refused.result.units[0]?.tried.at(-1)?.result).toBe('challenged');
    expect(refused.result.bodies).toEqual([]);
    const changed = await run({ siteAnswers: { [site]: page('Unknown County') } });
    expect(changed.urls).toEqual([site]);
    expect(changed.result.bodies).toEqual([]);
    expect(
      (await run({ registers: { ...REGISTERS, excludedHosts: new Set([new URL(C).hostname]) } }))
        .urls,
    ).toEqual([]);
    expect(
      (await run({ registers: { ...REGISTERS, verifiedUnits: new Set([unit.key]) } })).urls,
    ).toEqual([]);
    const other = await run({
      plan: {
        ...unit,
        candidates: [
          { url: site, found_via: 'unit_website', directory: 'https://other.example.gov/council' },
        ],
      },
    });
    expect(other.urls).toEqual([]);
    const stale = '2026-10-01';
    const all = await run({
      before: { units: [{ ...kept, read_on: stale }], bodies: [{ ...body, read_on: stale }] },
    });
    expect(all.urls).toContain(C + '/171/Commissioners');
    expect(all.urls).not.toContain(route);
    expect(all.result.bodies[0]?.read_on).toBe(TODAY);
  });
});

describe('state_directory named board pages', () => {
  it('merges state_directory members pages onto an existing unit_website candidate', async () => {
    const boardPage = `${S}/governing-board`;
    const unit = only(
      unitsOf([{ ...SCHOOL, website: `${S}/` }], {
        extra: new Map([
          [
            SCHOOL.source_key,
            [
              {
                url: `${S}/`,
                found_via: 'state_directory',
                pages: [{ url: boardPage, role: 'members' }],
              },
            ],
          ],
        ]),
      }),
    );
    expect(unit.candidates).toHaveLength(1);
    expect(unit.candidates[0]?.found_via).toBe('unit_website');
    expect(unit.candidates[0]?.pages).toEqual([{ url: boardPage, role: 'members' }]);

    const { ctx } = harness(
      {
        [`${S}/`]: page(
          'Fixture County Schools',
          '<h1>Fixture County Schools</h1><h2>Governing Board</h2>',
        ),
      },
      NOW,
    );
    const { body } = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(body?.pages).toContainEqual({
      url: boardPage,
      page_kind: 'roster',
      role: 'members',
    });
  });

  it('attaches same-domain state_directory pages across www variants and drops off-domain pages', async () => {
    const apex = 'https://fixture-schools.example.org';
    const www = 'https://www.fixture-schools.example.org';
    const boardPage = `${www}/governing-board`;
    const offSite = 'https://other-district.example.org/governing-board';
    const unit = only(
      unitsOf([{ ...SCHOOL, website: `${apex}/` }], {
        extra: new Map([
          [
            SCHOOL.source_key,
            [
              {
                url: `${www}/`,
                found_via: 'state_directory',
                pages: [
                  { url: boardPage, role: 'members' },
                  { url: offSite, role: 'members' },
                ],
              },
            ],
          ],
        ]),
      }),
    );
    const { ctx } = harness(
      {
        [`${apex}/`]: page(
          'Fixture County Schools',
          '<h1>Fixture County Schools</h1><h2>Governing Board</h2>',
        ),
      },
      NOW,
    );
    const { body } = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(body?.pages).toContainEqual({
      url: boardPage,
      page_kind: 'roster',
      role: 'members',
    });
    expect(body?.pages.some((p) => p.url === offSite)).toBe(false);
  });

  it('saves a special district site via strict site identity fallback when bare name matching refuses it', async () => {
    const distUrl = 'https://oakvalleywater.example.org/';
    const distUnit: BodyUnit = {
      key: 'census:999801',
      kind: 'special_district',
      name: 'Oak Valley Municipal Utility District',
      state: 'OH',
      city: 'Fixtureville',
      county: 'Fixture County',
      zip: '43001',
      population: null,
      officeTypeIds: ['water-district-board'],
      candidates: [{ url: distUrl, found_via: 'unit_website' }],
      legistarPages: [],
    };
    const { ctx } = harness(
      {
        [distUrl]: page(
          'Oak Valley Services',
          '<h1>Oak Valley</h1><p>123 Main St, Fixtureville, OH 43001.</p> <a href="/board">Board of Directors</a>',
        ),
        ['https://oakvalleywater.example.org/board']: page(
          'Board of Directors | Oak Valley',
          '<h1>Board of Directors</h1>',
        ),
      },
      NOW,
    );
    const { unit: row, body } = await discoverUnit(ctx, 'OH', distUnit, REGISTERS);
    expect(row.outcome).toBe('body');
    expect(body?.unit_key).toBe('census:999801');
  });
});

describe('page-table proof words', () => {
  const collegeSite = 'https://www.mendocino.example.edu';
  const boardUrl = `${collegeSite}/board`;
  const collegeUnit: BodyUnit = {
    key: 'census:201480',
    kind: 'school_district',
    name: 'Mendocino-lake Community College District',
    population: null,
    officeTypeIds: ['community-college-board'],
    candidates: [
      {
        url: `${collegeSite}/`,
        found_via: 'registry',
        directory: boardUrl,
        directoryCheckedOn: '2026-12-27',
        directoryProofWords: 'mendocino college',
      },
    ],
    legistarPages: [],
  };

  it('passes a checked row without namesUnit when proof words appear on the home page', async () => {
    const homeHtml = page(
      'Home | Mendocino College',
      '<h1>Mendocino College</h1><a href="/board">Board of Trustees Members</a>',
    );
    const boardHtml = page(
      'Board of Trustees Members - Mendocino College',
      '<h1>Board of Trustees Members</h1><p>Trustees meet monthly.</p>',
    );
    const { ctx, urls } = harness({ [`${collegeSite}/`]: homeHtml, [boardUrl]: boardHtml }, NOW);
    const result = await discoverUnit(ctx, 'CA', collegeUnit, REGISTERS);
    expect(result.unit.outcome).toBe('body');
    expect(result.unit.tried).toEqual([
      { found_via: 'registry', url: `${collegeSite}/`, result: 'kept' },
    ]);
    expect(result.body?.pages).toContainEqual(
      expect.objectContaining({ url: boardUrl, role: 'members' }),
    );
    expect(urls()).toEqual([`${collegeSite}/`, boardUrl]);
  });

  it('falls back to verifying proof words on the checked board page after screening terms', async () => {
    const site = 'https://www.sandburg.example.edu';
    const board = `${site}/about/administration/board-of-trustees.html`;
    const unit: BodyUnit = {
      key: 'census:125950',
      kind: 'school_district',
      name: 'Carl Sandburg College',
      population: null,
      officeTypeIds: ['community-college-board'],
      candidates: [
        {
          url: `${site}/`,
          found_via: 'registry',
          directory: board,
          directoryCheckedOn: '2026-12-27',
          directoryProofWords: 'carl sandburg college',
        },
      ],
      legistarPages: [],
    };
    const { ctx, urls } = harness(
      {
        [`${site}/`]: page('Sandburg', '<h1>Sandburg</h1><a href="/terms">Terms of Use</a>'),
        [`${site}/terms`]: page('Terms of Use', '<p>Public information website.</p>'),
        [board]: page(
          'Board of Trustees | Carl Sandburg College',
          '<h1>Board of Trustees Members</h1>',
        ),
      },
      NOW,
    );
    const result = await discoverUnit(ctx, 'IL', unit, REGISTERS);
    expect(result.unit.outcome).toBe('body');
    expect(result.body?.pages).toContainEqual(
      expect.objectContaining({ url: board, role: 'members' }),
    );
    // Board page is fetched once for proof confirmation and reused without a duplicate request.
    expect(urls()).toEqual([`${site}/`, `${site}/terms`, board]);
  });

  it('refuses a checked row when proof words are gone, the page is parked, terms are held, or redirects leave the host', async () => {
    // Missing proof words on both home and board page -> not_unit + proofWordsMissing.
    const gone = harness(
      {
        [`${collegeSite}/`]: page('Unrelated Portal', '<h1>Unrelated Portal</h1>'),
        [boardUrl]: page('Board of Trustees', '<h1>Board of Trustees Members</h1>'),
      },
      NOW,
    );
    const goneResult = await discoverUnit(gone.ctx, 'CA', collegeUnit, REGISTERS);
    expect(goneResult.body).toBeNull();
    expect(goneResult.unit.outcome).toBe('no_site');
    expect(goneResult.unit.tried).toEqual([
      { found_via: 'registry', url: `${collegeSite}/`, result: 'not_unit' },
    ]);
    expect(goneResult.proofWordsMissing).toBe(true);

    // Parked page containing the proof words is still rejected.
    const parked = harness(
      {
        [`${collegeSite}/`]: page(
          'Buy this domain - Mendocino College',
          '<p>This domain is for sale via Sedo Domain Parking.</p>',
        ),
        [boardUrl]: page(
          'Buy this domain - Mendocino College',
          '<p>This domain is for sale via Sedo Domain Parking.</p>',
        ),
      },
      NOW,
    );
    const parkedResult = await discoverUnit(parked.ctx, 'CA', collegeUnit, REGISTERS);
    expect(parkedResult.body).toBeNull();
    expect(parkedResult.unit.outcome).toBe('no_site');

    // Terms prose does not prevent fetching the board page for proof-word fallback; technical refusal still does.
    const termsNote = harness(
      {
        [`${collegeSite}/`]: page('Portal', '<a href="/terms">Terms of Use</a>'),
        [`${collegeSite}/terms`]: page(
          'Terms',
          '<p>Automated scraping or crawling of this site is prohibited.</p>',
        ),
        [boardUrl]: page('Mendocino College Board of Trustees', '<h1>Board of Trustees</h1>'),
      },
      NOW,
    );
    const termsNoteResult = await discoverUnit(termsNote.ctx, 'CA', collegeUnit, REGISTERS);
    expect(termsNoteResult.body).not.toBeNull();
    expect(termsNoteResult.unit.outcome).toBe('body');
    expect(termsNote.urls()).toContain(boardUrl);

    const challenged = harness(
      {
        [`${collegeSite}/`]: page('Portal', '<a href="/terms">Terms of Use</a>'),
        [`${collegeSite}/terms`]: { kind: 'challenge', status: 403 },
        [boardUrl]: page('Mendocino College Board of Trustees', '<h1>Board of Trustees</h1>'),
      },
      NOW,
    );
    const challengedResult = await discoverUnit(challenged.ctx, 'CA', collegeUnit, REGISTERS);
    expect(challengedResult.body).toBeNull();
    expect(challengedResult.unit.outcome).toBe('no_site');
    expect(challengedResult.unit.tried.at(-1)?.result).toBe('challenged');
    expect(challenged.urls()).not.toContain(boardUrl);

    // Off-host redirect cannot inherit proof words bound to the row's host.
    const redirect = harness(
      {
        [`${collegeSite}/`]: page('Mendocino College', '<h1>Mendocino College</h1>'),
      },
      NOW,
    );
    const redirectCtx = {
      ...redirect.ctx,
      fetcher: {
        ...redirect.ctx.fetcher,
        async fetch(req: Parameters<typeof redirect.ctx.fetcher.fetch>[0]) {
          const res = await redirect.ctx.fetcher.fetch(req);
          return res.kind === 'ok' ? { ...res, finalUrl: 'https://other.example.org/' } : res;
        },
      },
    };
    const redirectResult = await discoverUnit(redirectCtx, 'CA', collegeUnit, REGISTERS);
    expect(redirectResult.body).toBeNull();
    expect(redirectResult.unit.outcome).toBe('no_site');
    expect(redirectResult.unit.tried).toEqual([
      { found_via: 'registry', url: `${collegeSite}/`, result: 'not_unit' },
    ]);
  });

  it('keeps the last good board when proof words disappear on a refresh read', async () => {
    const priorBody: GoverningBodyRow = {
      unit_key: collegeUnit.key,
      office_type_ids: ['community-college-board'],
      name: 'Board of Trustees',
      site: `${collegeSite}/`,
      platform: 'other',
      pages: [{ url: boardUrl, page_kind: 'roster', role: 'members' }],
      found_via: 'registry',
      read_on: '2026-10-01',
      terms: { url: null, read_on: '2026-10-01', decision: 'no_terms_found' },
    };
    const priorUnit: BodyUnitRow = {
      unit_key: collegeUnit.key,
      kind: 'school_district',
      outcome: 'body',
      platform: 'other',
      tried: [{ found_via: 'registry', url: `${collegeSite}/`, result: 'kept' }],
      read_on: '2026-10-01',
    };
    const { ctx } = harness(
      {
        [`${collegeSite}/`]: page('New Portal', '<h1>New Portal</h1>'),
        [boardUrl]: page('Board', '<h1>Board</h1>'),
      },
      NOW,
    );
    const discovered = await discoverBodies(ctx, 'CA', [collegeUnit], {
      registers: REGISTERS,
      previous: { bodies: [priorBody], units: [priorUnit] },
      budgetMinutes: null,
      unitsInFlight: 1,
      refreshDays: 30,
      clock: () => NOW.getTime(),
    });
    expect(discovered.bodies).toEqual([priorBody]);
    expect(discovered.units).toEqual([priorUnit]);
  });

  it('wires checked proof words from data/official-body-paths.json through planBodyUnits even when census_listing shares the site root', () => {
    const planned = planBodyUnits(
      'CA',
      [
        {
          ...SCHOOL,
          state: 'CA',
          source_key: 'census:201480',
          census_id: '201480',
          name: 'Mendocino-lake Community College District',
          website: null,
        },
        {
          ...DISTRICT,
          state: 'CA',
          source_key: 'census:142913',
          census_id: '142913',
          name: 'North San Joaquin Water Cons Dist',
          website: null,
        },
      ],
      new Map([
        [
          '201480',
          {
            web_address: 'https://www.mendocino.edu/',
            function_name: null,
            school_level_description: 'Community college',
          },
        ],
      ]),
      [],
      new Map(),
    );
    const mendocino = planned.find((u) => u.key === 'census:201480');
    expect(mendocino?.candidates[0]).toMatchObject({
      url: 'https://www.mendocino.edu/',
      found_via: 'census_listing',
      directory: 'https://www.mendocino.edu/board',
      directoryCheckedOn: '2026-12-27',
      directoryProofWords: 'mendocino college',
    });
    const water = planned.find((u) => u.key === 'census:142913');
    expect(water?.candidates[0]).toMatchObject({
      url: 'https://www.nsjwcd.com/',
      found_via: 'registry',
      directory: 'https://www.nsjwcd.com/board-of-directors',
      directoryCheckedOn: '2026-12-27',
      directoryProofWords: 'north san joaquin water conservation district',
    });
  });

  it('discovers a governing board page from sitemap.xml when home links omit it', async () => {
    const base = 'https://www.sampletown.example.gov';
    const homeUrl = `${base}/`;
    const sitemapUrl = `${base}/sitemap.xml`;
    const boardUrl = `${base}/school-board`;
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      `  <url><loc>${homeUrl}</loc></url>`,
      `  <url><loc>${base}/news/holiday-schedule</loc></url>`,
      `  <url><loc>${boardUrl}</loc><lastmod>2027-01-12</lastmod></url>`,
      '</urlset>',
    ].join('\n');
    const unit: BodyUnit = {
      key: 'census:000999',
      kind: 'school_district',
      name: 'Sampletown School District',
      population: 12_000,
      officeTypeIds: ['school-board'],
      candidates: [{ url: homeUrl, found_via: 'unit_website' }],
      legistarPages: [],
    };
    const { ctx } = harness(
      {
        [homeUrl]: page('Sampletown School District', '<p>Welcome to our schools.</p>'),
        [sitemapUrl]: {
          contentType: 'application/xml',
          body: xml,
        },
        [boardUrl]: page(
          'Board of Education Members',
          '<h1>School Board Members</h1><p>Sampletown School District Board of Education</p>',
        ),
      },
      NOW,
    );
    const result = await discoverUnit(ctx, 'ZZ', unit, REGISTERS);
    expect(result.unit.outcome).toBe('body');
    expect(result.body?.pages.some((p) => p.url === boardUrl && p.role === 'members')).toBe(true);
  });

  it('wires all 7 discovered registries into bodiesDiscoverStage while excluding unofficial, blocked, and forbidden hosts', async () => {
    const citySite = 'https://fixture-oakland.example.gov';
    const districtSite = 'https://fixture-water.example.gov';
    const blockedSite = 'https://fixture-blocked.example.gov';
    const unofficialHost = 'www.offorandbythepeople.com';

    const cityUnit = fixtureUnit({
      source_key: 'census:000801',
      state: 'ZZ',
      kind: 'city',
      name: 'Fixture Oakland city',
      website: null,
    });
    const districtUnit = fixtureUnit({
      source_key: 'census:000802',
      state: 'ZZ',
      kind: 'special_district',
      name: 'Fixture Valley Water District',
      website: null,
    });
    const blockedUnit = fixtureUnit({
      source_key: 'census:000803',
      state: 'ZZ',
      kind: 'city',
      name: 'Fixture Blocked Town',
      website: null,
    });

    const discoveredRegistries: AllDiscoveredRegistries = {
      countyDirectories: [
        {
          state: 'ZZ',
          geoid: '99001',
          name: 'Fixture County',
          bucket: 'county_directory',
          url: 'https://www.fixture-county.example.gov/officials',
          host: 'www.fixture-county.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          geoid: '99001',
          name: 'Fixture County',
          bucket: 'county_directory',
          url: `https://${unofficialHost}/zz/fixture-county`,
          host: unofficialHost,
          isPdf: false,
          official: false,
        },
      ],
      electionNotices: [
        {
          state: 'ZZ',
          geoid: '99001',
          name: 'Fixture County',
          bucket: 'canvass_filing',
          url: 'https://www.fixture-county.example.gov/elections/canvass',
          host: 'www.fixture-county.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          geoid: '99001',
          name: 'Fixture County',
          bucket: 'off_ballot_cancel',
          url: 'https://www.fixture-county.example.gov/elections/notices',
          host: 'www.fixture-county.example.gov',
          isPdf: false,
        },
      ],
      municipalCouncils: [
        {
          state: 'ZZ',
          unitKey: 'census:000801',
          name: 'Fixture Oakland city',
          bucket: 'muni_council',
          url: `${citySite}/city-council`,
          host: 'fixture-oakland.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          unitKey: 'census:000803',
          unitKeyStatus: 'blocked',
          unitKeyReason: 'state_mismatch',
          name: 'Fixture Blocked Town',
          bucket: 'muni_council',
          url: `${blockedSite}/town-council`,
          host: 'fixture-blocked.example.gov',
          isPdf: false,
        },
      ],
      schoolAndSpecialDistricts: [
        {
          state: 'ZZ',
          unitKey: 'census:000802',
          name: 'Fixture Valley Water District',
          bucket: 'ca_special_district',
          url: `${districtSite}/board-of-directors`,
          host: 'fixture-water.example.gov',
          isPdf: false,
        },
      ],
      civicLanes: [
        {
          state: 'ZZ',
          unitKey: 'census:000801',
          name: 'Fixture Oakland city',
          bucket: 'city_minutes_votes',
          url: `${citySite}/council-minutes`,
          host: 'fixture-oakland.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          unitKey: 'census:000801',
          name: 'Fixture Oakland city',
          bucket: 'city_elected_pay',
          url: `${citySite}/council-compensation`,
          host: 'fixture-oakland.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          geoid: '99001',
          name: 'Fixture County',
          bucket: 'county_ballot_measures',
          url: 'https://www.fixture-county.example.gov/ballot-measures',
          host: 'www.fixture-county.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          unitKey: 'census:000801',
          name: 'Fixture Oakland city',
          bucket: 'city_campaign_money',
          url: `${citySite}/campaign-finance`,
          host: 'fixture-oakland.example.gov',
          isPdf: false,
        },
        {
          state: 'ZZ',
          unitKey: 'census:000801',
          name: 'Fixture Oakland city',
          bucket: 'city_how_to_run',
          url: `${citySite}/run-for-office`,
          host: 'fixture-oakland.example.gov',
          isPdf: false,
        },
      ],
      meetingPortals: [
        {
          state: 'ZZ',
          platform: 'primegov',
          bucket: 'portal_primegov',
          slug: 'fixtureoakland',
          url: 'https://fixtureoakland.primegov.com/public/portal',
          host: 'fixtureoakland.primegov.com',
          isPdf: false,
          crawlable: true,
        },
        {
          state: 'ZZ',
          platform: 'civicclerk',
          bucket: 'portal_civicclerk',
          slug: 'fixturecounty',
          url: 'https://fixturecounty.portal.civicclerk.com/',
          host: 'fixturecounty.portal.civicclerk.com',
          isPdf: false,
          crawlable: false,
        },
      ],
      arcgisBoundaries: [
        {
          state: 'ZZ',
          unitKey: 'census:000801',
          name: 'Fixture Oakland city',
          bucket: 'arcgis_city_ward',
          url: 'https://gis.fixture-oakland.example.gov/arcgis/rest/services/Wards/MapServer/0',
          host: 'gis.fixture-oakland.example.gov',
          layerName: 'Council Wards',
          labelField: 'WARD',
          geometryType: 'esriGeometryPolygon',
        },
      ],
    };

    const { ctx, bucket, urls } = harness(
      {
        [`${citySite}/`]: html(
          htmlPage(
            'City of Fixture Oakland, ZZ',
            [['/city-council', 'City Council']],
            '<p>Official site of the City of Fixture Oakland. Contact clerk@fixture-oakland.example.gov or 555-0199.</p>',
          ),
        ),
        [`${citySite}/city-council`]: page(
          'City Council | City of Fixture Oakland',
          '<h1>City Council</h1><p>Councilmember Sample Person, 123 Main St</p>',
        ),
        [`${districtSite}/`]: html(
          htmlPage(
            'Fixture Valley Water District, ZZ',
            [['/board-of-directors', 'Board of Directors']],
            '<p>Official site of the Fixture Valley Water District. Board meetings, agendas, minutes, and budgets.</p>',
          ),
        ),
        [`${districtSite}/board-of-directors`]: page(
          'Board of Directors | Fixture Valley Water District',
          '<h1>Board of Directors</h1>',
        ),
      },
      NOW,
    );
    await writeStageOutput(bucket, 's01-base', 'ZZ', {
      jurisdictions: [cityUnit, districtUnit, blockedUnit],
    });
    const stage = bodiesDiscoverStage({
      registers: () =>
        Promise.resolve({
          ...REGISTERS,
          discoveredPortals: discoveredRegistries.meetingPortals,
          discoveredCountyDirectories: discoveredRegistries.countyDirectories,
          discoveredRegistries,
        }),
      extraCandidates: () => Promise.resolve(new Map()),
      officialSiteTables: () => new Map(),
      clock: () => NOW.getTime(),
    });
    const run = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(run.exitCode).toBe(0);

    const bodies =
      (await loadStageRows(ctx, 's09-bodies', 'ZZ', 'bodies', GoverningBodyRowSchema)) ?? [];
    const byUnit = new Map(bodies.map((b) => [b.unit_key, b]));

    // Municipal council + civic-lane pages (minutes, compensation) discovered for city unit.
    const oakland = byUnit.get('census:000801');
    expect(oakland).toBeDefined();
    expect(oakland?.found_via).toBe('exa_search');
    expect(
      oakland?.pages.some((p) => p.url === `${citySite}/city-council` && p.role === 'members'),
    ).toBe(true);
    expect(
      oakland?.pages.some((p) => p.url === `${citySite}/council-minutes` && p.role === 'meetings'),
    ).toBe(true);
    expect(
      oakland?.pages.some(
        (p) => p.url === `${citySite}/council-compensation` && p.role === 'compensation',
      ),
    ).toBe(true);

    // Special district discovered from schoolAndSpecialDistricts registry.
    const water = byUnit.get('census:000802');
    expect(water).toBeDefined();
    expect(water?.found_via).toBe('exa_search');
    expect(
      water?.pages.some(
        (p) => p.url === `${districtSite}/board-of-directors` && p.role === 'members',
      ),
    ).toBe(true);

    // Blocked unit-key entry, unofficial host, and metadata-only CivicClerk portal were never fetched.
    expect(byUnit.has('census:000803')).toBe(false);
    expect(urls().some((u) => u.includes('fixture-blocked.example.gov'))).toBe(false);
    expect(urls().some((u) => u.includes(unofficialHost))).toBe(false);
    expect(urls().some((u) => u.includes('portal.civicclerk.com'))).toBe(false);

    // Zero raw contact PII emitted in discovered body rows.
    const serialized = JSON.stringify(bodies);
    expect(EMAIL.test(serialized)).toBe(false);
    expect(PHONE.test(serialized)).toBe(false);
  });

  it('retries www once when a bare domain serves a script-only shell, includes CA school-board Clerk only when names + clerk === boardSize (excluding Clerk of the Board), and parses vacant-line-with-title entries', async () => {
    // 1. Script-only bare domain falls back once to www.<domain>
    const scriptHtml =
      '<html><head><script src="/app.js"></script></head><body><div id="root"></div></body></html>';
    expect(isScriptOnlyHtml(scriptHtml)).toBe(true);
    expect(wwwAlternateUrl('https://sampleunified.example.org/')).toBe(
      'https://www.sampleunified.example.org/',
    );
    expect(wwwAlternateUrl('https://www.sampleunified.example.org/')).toBeNull();

    const scriptUnit: BodyUnit = {
      key: 'census:069991',
      kind: 'school_district',
      name: 'Sample Unified School District',
      population: 8_000,
      officeTypeIds: ['school-board'],
      candidates: [{ url: 'https://sampleunified.example.org/', found_via: 'unit_website' }],
      legistarPages: [],
    };
    const { ctx, urls } = harness(
      {
        'https://sampleunified.example.org/': html(scriptHtml),
        'https://www.sampleunified.example.org/': page(
          'Sample Unified School District',
          '<h1>Sample Unified School District</h1><a href="/board-members">Board of Trustees Members</a>',
        ),
        'https://www.sampleunified.example.org/board-members': page(
          'Board of Trustees Members',
          '<h1>Board of Trustees Members</h1><p>Sample Unified School District</p>',
        ),
      },
      NOW,
    );
    const discovered = await discoverUnit(ctx, 'CA', scriptUnit, REGISTERS);
    expect(discovered.unit.outcome).toBe('body');
    expect(urls()).toContain('https://www.sampleunified.example.org/');
    expect(
      discovered.body?.pages.some(
        (p) =>
          p.url === 'https://www.sampleunified.example.org/board-members' && p.role === 'members',
      ),
    ).toBe(true);

    // 2. CA school-board Clerk inclusion rule & Clerk of the Board exclusion.
    expect(isCaSchoolBoardNonStaffClerkTitle('Clerk')).toBe(true);
    expect(isCaSchoolBoardNonStaffClerkTitle('Clerk, Trustee Area 3')).toBe(true);
    expect(isCaSchoolBoardNonStaffClerkTitle('Clerk of the Board')).toBe(false);
    expect(isCaSchoolBoardNonStaffClerkTitle('Deputy Clerk')).toBe(false);

    const caWithClerk = evaluateBoardMemberRosterGate({
      state: 'CA',
      kind: 'school_district',
      boardSize: 5,
      entries: [
        { name: 'Morgan Ellis', title: 'President' },
        { name: 'Jordan Rivera', title: 'Vice President' },
        { name: 'Casey Brooks', title: 'Trustee' },
        { name: 'Devon Park', title: 'Trustee' },
        { name: 'Robin Chen', title: 'Clerk' },
      ],
    });
    expect(caWithClerk.accepted).toBe(true);
    expect(caWithClerk.members).toHaveLength(5);
    expect(caWithClerk.includedClerks.map((c) => c.name)).toEqual(['Robin Chen']);

    // Clerk of the Board is hired staff and must NOT be included to reach boardSize.
    const caWithStaffClerk = evaluateBoardMemberRosterGate({
      state: 'CA',
      kind: 'school_district',
      boardSize: 5,
      entries: [
        { name: 'Morgan Ellis', title: 'President' },
        { name: 'Jordan Rivera', title: 'Vice President' },
        { name: 'Casey Brooks', title: 'Trustee' },
        { name: 'Devon Park', title: 'Trustee' },
        { name: 'Pat Staff', title: 'Clerk of the Board' },
      ],
    });
    expect(caWithStaffClerk.accepted).toBe(false);
    expect(caWithStaffClerk.includedClerks).toEqual([]);
    expect(caWithStaffClerk.rejectedStaff.map((s) => s.name)).toEqual(['Pat Staff']);

    // Outside CA, bare school board Clerk stays excluded as staff.
    const ohWithClerk = evaluateBoardMemberRosterGate({
      state: 'OH',
      kind: 'school_district',
      boardSize: 5,
      entries: [
        { name: 'Morgan Ellis', title: 'President' },
        { name: 'Jordan Rivera', title: 'Vice President' },
        { name: 'Casey Brooks', title: 'Member' },
        { name: 'Devon Park', title: 'Member' },
        { name: 'Robin Chen', title: 'Clerk' },
      ],
    });
    expect(ohWithClerk.accepted).toBe(false);
    expect(ohWithClerk.includedClerks).toEqual([]);

    // 3. Vacant-line-with-title handling + 2024-28 short-range parsing (e.g. 4 members + 1 vacant on 5 seats).
    expect(parseShortTermRangeEndYear('2024-28')).toBe(2028);
    expect(parseVacantLineWithTitle('Trustee Area 5 - Vacant (2024-28)')).toEqual({
      vacant: true,
      title: 'Trustee Area 5',
      termEndYear: 2028,
    });
    expect(
      parseVacantLineWithTitle('Apply now for board vacancy by submitting a letter'),
    ).toBeNull();

    const withVacancy = evaluateBoardMemberRosterGate({
      state: 'CA',
      kind: 'school_district',
      boardSize: 5,
      entries: [
        { name: 'Morgan Ellis', title: 'President' },
        { name: 'Jordan Rivera', title: 'Clerk' },
        { name: 'Casey Brooks', title: 'Trustee Area 2' },
        { name: 'Devon Park', title: 'Trustee Area 4' },
        { name: null, title: 'Trustee Area 5', rawLine: 'Trustee Area 5 - Vacant (2024-28)' },
      ],
    });
    expect(withVacancy.accepted).toBe(true);
    expect(withVacancy.members).toHaveLength(4);
    expect(withVacancy.includedClerks.map((c) => c.name)).toEqual(['Jordan Rivera']);
    expect(withVacancy.vacantSeats).toEqual([{ title: 'Trustee Area 5', termEndYear: 2028 }]);
  });

  it('wires net-new discovered US Legistar clients into planBodyUnits without overriding listed clients', () => {
    const chicago = fixtureUnit({
      source_key: 'census:100501',
      state: 'IL',
      kind: 'city',
      name: 'Chicago city',
      website: 'https://www.chicago.gov/',
    });
    const planned = planBodyUnits('IL', [chicago], new Map(), [], new Map(), new Map(), [
      {
        client: 'chicago',
        state: 'IL',
        host: 'chicago.legistar.com',
        portalUrl: 'https://chicago.legistar.com/',
        apiUrl: 'https://webapi.legistar.com/v1/chicago/',
      },
    ]);
    expect(planned).toHaveLength(1);
    expect(planned[0]?.legistarPages).toEqual([
      { url: 'https://chicago.legistar.com/People.aspx', role: 'members' },
      { url: 'https://chicago.legistar.com/Calendar.aspx', role: 'meetings' },
    ]);
    expect(
      planned[0]?.candidates.some(
        (c) => c.found_via === 'legistar' && c.url === 'https://chicago.legistar.com/Calendar.aspx',
      ),
    ).toBe(true);
  });
});

describe('page gate and judge shadow run wiring', () => {
  it('runs routeAndCheckPages in shadow mode inside discoverUnit and discoverBodies with zero-PII counts', async () => {
    const base = 'https://www.shadowville.example.gov';
    const cityUnit = fixtureUnit({
      source_key: 'census:009901',
      state: 'ZZ',
      kind: 'city',
      name: 'Shadowville city',
      population: 12_000,
      website: `${base}/`,
    });
    const homeHtml = `<!doctype html>
      <html>
        <head><title>City of Shadowville, ZZ</title></head>
        <body>
          <header><nav>
            <a href="/city-council">City Council</a>
            <a href="/terms">Terms</a>
          </nav></header>
          <main>
            <h1>Welcome to the City of Shadowville</h1>
            <p>Shadowville, ZZ 99901</p>
          </main>
        </body>
      </html>`;
    const councilHtml = `<!doctype html>
      <html>
        <head><title>City Council | City of Shadowville</title></head>
        <body>
          <header><nav>
            <a href="/city-council">City Council</a>
            <a href="/terms">Terms</a>
          </nav></header>
          <main>
            <h1>City Council</h1>
            <p>Mayor: Avery Quill</p>
            <p>Council Member Ward 1: Jordan Brooks</p>
            <p>Council Member Ward 2: Casey Mercer</p>
            <p>City Manager: Pat Holloway</p>
          </main>
        </body>
      </html>`;
    const site: Record<string, FakeAnswer> = {
      [`${base}/`]: html(homeHtml),
      [`${base}/terms`]: page('Terms of Use', '<p>Public records for informational use.</p>'),
      [`${base}/city-council`]: html(councilHtml),
    };

    const { ctx: baseCtx } = harness(site, NOW);
    const { log, lines } = captureLogger();
    const ctx = { ...baseCtx, log };
    const units = unitsOf([cityUnit]);
    const single = await discoverUnit(ctx, 'ZZ', only(units), REGISTERS);
    expect(single.body).not.toBeNull();
    expect(single.pageGateShadow).toBeDefined();
    expect(single.pageGateShadow?.unitsEvaluated).toBe(1);
    expect(single.pageGateShadow?.pagesSent).toBeGreaterThanOrEqual(1);
    expect(single.pageGateShadow?.rowsExtracted).toBeGreaterThanOrEqual(3);
    expect(single.pageGateShadow?.rowsKept).toBeGreaterThanOrEqual(2);
    expect(single.pageGateShadow?.droppedStaff).toBeGreaterThanOrEqual(1);
    // Zero-PII check: neither the discovered body nor unit record nor shadow summary holds names.
    const serializedSingle = JSON.stringify(single);
    expect(serializedSingle).not.toContain('Avery Quill');
    expect(serializedSingle).not.toContain('Jordan Brooks');
    expect(serializedSingle).not.toContain('Pat Holloway');

    const batch = await discoverBodies(ctx, 'ZZ', units, {
      registers: REGISTERS,
      previous: { bodies: [], units: [] },
      budgetMinutes: null,
      unitsInFlight: 2,
      refreshDays: 30,
      clock: () => NOW.getTime(),
    });
    expect(batch.counts.pageGateShadow.unitsEvaluated).toBe(1);
    expect(batch.counts.pageGateShadow.rowsKept).toBeGreaterThanOrEqual(2);
    expect(batch.counts.pageGateShadow.droppedStaff).toBeGreaterThanOrEqual(1);
    expect(batch.counts.pageGateShadow.byKind.city.units).toBe(1);
    expect(batch.counts.pageGateShadow.byKind.city.rowsKept).toBeGreaterThanOrEqual(2);

    const shadowLog = lines.find((line) => line.parsed.event === 'bodies.page_gate_shadow');
    expect(shadowLog).toBeDefined();
    expect(shadowLog?.parsed).toMatchObject({
      state: 'ZZ',
      units_evaluated: 1,
      kind_city_units: 1,
    });
    expect(Number(shadowLog?.parsed['rows_kept'])).toBeGreaterThanOrEqual(2);
    expect(Number(shadowLog?.parsed['dropped_staff'])).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(shadowLog)).not.toContain('Avery Quill');
    expect(JSON.stringify(shadowLog)).not.toContain('Pat Holloway');

    // Direct helper check confirms evaluatePageGateShadow accepts home + walked pages cleanly.
    const direct = evaluatePageGateShadow(only(units), 'ZZ', { url: `${base}/`, html: homeHtml }, [
      {
        url: `${base}/city-council`,
        anchor: 'City Council',
        title: 'City Council | City of Shadowville',
        depth: 1,
        html: councilHtml,
      },
    ]);
    expect(direct.rowsKept).toBeGreaterThanOrEqual(2);
    expect(direct.droppedStaff).toBeGreaterThanOrEqual(1);
  });
});
