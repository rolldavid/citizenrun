// Body page facts: seat placement, the stated facts with their proof, the body page and contact
// page links, and the two loaders, over the made-up pages of each parser family.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BODY_FIXTURES,
  bodyFixtureHtml,
} from '../../crawlers/parsers/bodies/__fixtures__/zz-bodies.ts';
import type { BodyFixture } from '../../crawlers/parsers/bodies/__fixtures__/zz-bodies.ts';
import type { GoverningBodyEntry, GoverningBodyRow } from '../../crawl/registry-schema.ts';
import { cacheRaw, harness } from '../../crawlers/discover.fixtures.ts';
import { writePageIndex } from '../../crawlers/page-index.ts';
import type { PageIndexRow } from '../../extract/stage6-files.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { FactSchema } from '../../lib/facts.ts';
import type { Fact } from '../../lib/facts.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import {
  BodyMemberRowSchema,
  ListedMemberRowSchema,
  boardGovernmentKindOf,
  bodyFacts,
  bodyOfficeOf,
  canKeepNonLosingIncumbents,
  classifyMemberCurrency,
  cleanBodyMemberName,
  hasPreTermStartBaseline,
  isUnitDirectionPlaceName,
  linkProof,
  loadStateBodies,
  memberMatchesCertifiedWinner,
  namedSeatLabel,
  officeSeatLabel,
  pageChangedAfterTermStart,
  payKindOf,
  placeMember,
  readBodyPages,
  resolveBodyOffices,
  shouldHoldPostElectionPageMember,
  stripUnitNameFromTitle,
  termRunsPastStart,
  unitHomePageContactFacts,
  winnerKeyForBody,
} from './bodies.ts';
import type { BodyOffice, RecentOfficeTermStart, StoredBodyPage } from './bodies.ts';

const TODAY = '2026-12-14';
const CHECKED = '2026-12-13T06:00:00.000Z';
const TERMS = { url: null, read_on: '2026-12-01', decision: 'no_terms_found' } as const;

const TOWN = 'census:990101';
const COUNTY = 'census:990102';
const WATER = 'census:990103';
const CITY = 'census:990104';
const SCHOOLS = 'census:990105';

function office(
  slug: string,
  unit: string,
  type: string,
  title: string,
  seats = 1,
  districtKey = `fixture:${slug}`,
): BodyOffice {
  return bodyOfficeOf({
    slug,
    jurisdiction_key: unit,
    office_type_id: type,
    seats,
    title,
    district_key: districtKey,
  });
}

const OFFICES: readonly BodyOffice[] = [
  office('zz-town-council', TOWN, 'city-council', 'Fixture Town City Council', 5),
  office('zz-town-mayor', TOWN, 'mayor', 'Fixture Town Mayor'),
  ...[1, 2, 3].map((n) =>
    office(
      `zz-county-commission-${String(n)}`,
      COUNTY,
      'county-commission',
      `Fixture County Commission District ${String(n)}`,
    ),
  ),
  ...[1, 2, 3].map((n) =>
    office(
      `zz-water-board-${String(n)}`,
      WATER,
      'water-district-board',
      `Fixture Valley Water District Director Division ${String(n)}`,
    ),
  ),
  ...[1, 2, 3, 4].map((n) =>
    office(
      `zz-city-council-${String(n)}`,
      CITY,
      'city-council',
      `Fixture City Council District ${String(n)}`,
    ),
  ),
];

const TOWN_SITE = 'https://www.fixturetown.example.gov/';
const TOWN_HOME = BODY_FIXTURES.civicplusWidget.url;
const TOWN_CONTACT = 'https://www.fixturetown.example.gov/150/Contact-the-Council';
const TOWN_PAY = 'https://www.fixturetown.example.gov/160/Council-Pay';

function body(
  unit: string,
  types: readonly string[],
  name: string,
  site: string,
  pages: readonly { url: string; role: GoverningBodyRow['pages'][number]['role'] }[],
): GoverningBodyRow {
  return {
    unit_key: unit,
    office_type_ids: [...types],
    name,
    site,
    platform: 'other',
    pages: pages.map((p) => ({ ...p, page_kind: p.role === 'members' ? 'roster' : 'site' })),
    found_via: 'unit_website',
    read_on: '2026-12-01',
    terms: TERMS,
  };
}

const TOWN_BODY = body(TOWN, ['city-council'], 'City Council', TOWN_SITE, [
  { url: TOWN_HOME, role: 'home' },
  { url: TOWN_PAY, role: 'compensation' },
  { url: TOWN_CONTACT, role: 'contact' },
]);
const COUNTY_BODY = body(
  COUNTY,
  ['county-commission'],
  'Board of Commissioners',
  'https://www.fixturecounty.example.gov/',
  [{ url: BODY_FIXTURES.civicplusDirectory.url, role: 'members' }],
);
const WATER_BODY = body(
  WATER,
  ['water-district-board'],
  'Board of Directors',
  'https://www.fixturevalleywater.example.org/',
  [{ url: BODY_FIXTURES.table.url, role: 'members' }],
);
const CITY_BODY = body(
  CITY,
  ['city-council'],
  'City Council',
  'https://www.fixturecity.example.gov/',
  [{ url: BODY_FIXTURES.legistar.url, role: 'members' }],
);
const SCHOOL_BODY = body(
  SCHOOLS,
  ['school-board'],
  'Board of Education',
  'https://www.fixtureschools.example.org/',
  [{ url: BODY_FIXTURES.finalsite.url, role: 'members' }],
);

function stored(url: string, html: string): StoredBodyPage {
  return { url, html, checkedAt: CHECKED };
}

function fixturePage(name: BodyFixture): StoredBodyPage {
  return stored(BODY_FIXTURES[name].url, bodyFixtureHtml(name));
}

const TOWN_CONTACT_HTML =
  '<!doctype html><html><head><title>Contact the Council</title></head><body><main><h1>Contact the Council</h1><p><a href="/140/City-Council">Fixture Town City Council</a></p><p>Write to the council at Town Hall.</p></main></body></html>';
/** A compensation page whose pay no sentence reader can state: stage 6 extracts it. */
const TOWN_PAY_HTML =
  '<!doctype html><html><head><title>Council Pay</title></head><body><main><h1>Council Pay</h1><table><tr><th>Office</th><th>Monthly</th></tr><tr><td>Council Member</td><td>$600</td></tr></table></main></body></html>';

const PAGES = new Map<string, StoredBodyPage>(
  [
    fixturePage('civicplusWidget'),
    fixturePage('civicplusDirectory'),
    fixturePage('table'),
    fixturePage('legistar'),
    fixturePage('finalsite'),
    stored(TOWN_CONTACT, TOWN_CONTACT_HTML),
    stored(TOWN_PAY, TOWN_PAY_HTML),
  ].map((page) => [page.url, page]),
);

function factsOf(facts: readonly Fact[], key: string) {
  return Object.fromEntries(
    facts.filter((f) => f.key === key).map((f) => [f.field, f.value] as const),
  );
}

describe('body facts', () => {
  const out = bodyFacts({
    bodies: [TOWN_BODY, COUNTY_BODY, WATER_BODY, CITY_BODY, SCHOOL_BODY],
    offices: OFFICES,
    pages: PAGES,
    today: TODAY,
  });

  it('places an at-large body’s members on its one office and the mayor on the mayor’s office', () => {
    expect(
      out.members
        .filter((m) => m.unit_key === TOWN)
        .map((m) => [m.office_key, m.name, m.seat_label, m.term_end]),
    ).toEqual([
      ['zz-town-council', 'Jordan Pike', null, '2027-12'],
      ['zz-town-council', 'Logan Reese', null, null],
      ['zz-town-mayor', 'Harper Lune', null, null],
    ]);
    // Kendall Ashby's term ended in December 2025.
    expect(out.members.some((m) => m.name === 'Kendall Ashby')).toBe(false);
    expect(out.counts['members_not_current']).toBe(2);
    const pike = out.members.find((m) => m.name === 'Jordan Pike');
    expect(pike).toMatchObject({
      first_name: 'Jordan',
      last_name: 'Pike',
      member_page: 'https://www.fixturetown.example.gov/Directory.aspx?EID=32',
      source_url: TOWN_HOME,
      quote: 'Jordan Pike Council Member',
      term_quote: 'Jordan Pike Council Member Term expires December 2027',
      checked_at: CHECKED,
    });
  });

  it('places a by-district member by the seat label the page states, with the term as written', () => {
    expect(
      out.members
        .filter((m) => m.unit_key === CITY)
        .map((m) => [m.office_key, m.name, m.seat_label, m.since, m.term_end]),
    ).toEqual([
      ['zz-city-council-1', 'Avery Quill', 'District 1', '2023-01-03', '2027-01-05'],
      ['zz-city-council-2', 'Blake Marrow', 'District 2', '2025-01-02', '2029-01-04'],
      ['zz-city-council-3', 'Dana Okafor-Reyes', 'District 3', '2023-01-03', '2027-01-05'],
    ]);
    expect(
      out.members.filter((m) => m.unit_key === COUNTY).map((m) => [m.office_key, m.name]),
    ).toEqual([
      ['zz-county-commission-1', 'Casey Thornbury'],
      ['zz-county-commission-2', 'Morgan Lindqvist'],
      ['zz-county-commission-3', 'Quinn Harrow'],
    ]);
  });

  it('lists, and never places, a member with no seat label on a by-district body', () => {
    expect(out.members.filter((m) => m.unit_key === WATER).map((m) => m.name)).toEqual([
      'Sloane Brandt',
      'Wren Halvorsen',
      'Ellis Nakamura',
    ]);
    expect(out.listed.filter((m) => m.unit_key === WATER)).toEqual([
      {
        unit_key: WATER,
        name: 'Marlowe Fitch',
        title: 'Director',
        seat_label: null,
        reason: 'seat_unknown',
        source_url: BODY_FIXTURES.table.url,
        checked_at: CHECKED,
      },
    ]);
  });

  it('lists the members of a body whose unit has no office of its type yet', () => {
    expect(out.listed.filter((m) => m.unit_key === SCHOOLS).map((m) => [m.name, m.reason])).toEqual(
      [
        ['Morgan Ellery', 'no_office'],
        ['Reese Calloway', 'no_office'],
        ['Tatum Greer', 'no_office'],
      ],
    );
    expect(out.counts['bodies_no_offices']).toBe(1);
    expect(out.facts.some((f) => f.key.startsWith('zz-school'))).toBe(false);
  });

  it('writes the stated facts on the body’s offices with the page, quote and checked_at', () => {
    expect(factsOf(out.facts, 'zz-town-council')).toEqual({
      meeting_times: ['evenings'],
      pay_amount_cents: 60000,
      pay_period: 'month',
      pay_change_note:
        'Effective January 1, 2099, council member pay will increase to $650 per month.',
      benefits: [],
      body_size: 5,
      term_years: 4,
      body_page_url: TOWN_HOME,
      contact_url: TOWN_CONTACT,
    });
    expect(factsOf(out.facts, 'zz-town-mayor')).toEqual({
      pay_amount_cents: 90000,
      pay_period: 'month',
      contact_url: TOWN_CONTACT,
    });
    expect(factsOf(out.facts, 'zz-county-commission-2')).toEqual({
      meeting_times: ['daytime'],
      pay_amount_cents: 3850000,
      pay_period: 'year',
      pay_annual_cents: 3850000,
      pay_kind: 'salary',
      body_page_url: BODY_FIXTURES.civicplusDirectory.url,
    });
    expect(factsOf(out.facts, 'zz-water-board-1')).toMatchObject({
      meeting_times: ['daytime'],
      hours_per_week: 10,
      body_size: 5,
      term_years: 4,
    });
    const pay = out.facts.find(
      (f) => f.key === 'zz-town-council' && f.field === 'pay_amount_cents',
    );
    expect(pay?.evidence).toEqual({
      kind: 'page',
      value: 60000,
      source_url: TOWN_HOME,
      quote: 'Council members receive $600 per month',
      rule_citation: null,
      checked_at: CHECKED,
    });
    for (const fact of out.facts) expect(FactSchema.parse(fact)).toEqual(fact);
    for (const row of out.members) expect(BodyMemberRowSchema.parse(row)).toEqual(row);
    for (const row of out.listed) expect(ListedMemberRowSchema.parse(row)).toEqual(row);
  });

  it('proves the body page and the contact page by the link text of the page that links to them', () => {
    const home = out.facts.find((f) => f.key === 'zz-town-council' && f.field === 'body_page_url');
    expect(home?.evidence).toMatchObject({
      source_url: TOWN_CONTACT,
      quote: 'Fixture Town City Council',
    });
    const contact = out.facts.find((f) => f.key === 'zz-town-council' && f.field === 'contact_url');
    expect(contact?.evidence).toMatchObject({
      source_url: TOWN_HOME,
      quote: 'Contact the City Council',
    });
    // No page links to the county board's members page: its own heading is the quote.
    const county = out.facts.find(
      (f) => f.key === 'zz-county-commission-1' && f.field === 'body_page_url',
    );
    expect(county?.evidence).toMatchObject({
      source_url: BODY_FIXTURES.civicplusDirectory.url,
      quote: 'Board of Commissioners',
    });
    expect(out.counts['body_page_url_heading_quote']).toBe(3);
  });

  it('lists the registered pages code did not read, for stage 6 to extract', () => {
    expect(out.unread).toEqual([TOWN_PAY, TOWN_CONTACT]);
  });

  it('propagates contact_url to non-board elected offices while excluding judges and prosecutors', () => {
    const unit = 'census:990201';
    const siteUrl = 'https://www.propcounty.example.gov/';
    const contactUrl = 'https://www.propcounty.example.gov/contact-us';
    const unitOffices: readonly BodyOffice[] = [
      office('zz-prop-commission', unit, 'county-commission', 'Prop County Commission', 3),
      office('zz-prop-sheriff', unit, 'sheriff', 'Prop County Sheriff'),
      office('zz-prop-clerk', unit, 'county-clerk', 'Prop County Clerk'),
      office('zz-prop-judge', unit, 'trial-judge', 'Prop County Circuit Judge'),
      office('zz-prop-da', unit, 'district-attorney', 'Prop County District Attorney'),
    ];
    const row = body(unit, ['county-commission'], 'County Board', siteUrl, [
      { url: contactUrl, role: 'contact' },
    ]);
    const pages = new Map<string, StoredBodyPage>([
      [
        siteUrl,
        {
          url: siteUrl,
          html: `<html><body><a href="${contactUrl}">Contact Us</a></body></html>`,
          checkedAt: CHECKED,
        },
      ],
    ]);
    const res = bodyFacts({ today: TODAY, bodies: [row], offices: unitOffices, pages });
    expect(factsOf(res.facts, 'zz-prop-commission')).toEqual({ contact_url: contactUrl });
    expect(factsOf(res.facts, 'zz-prop-sheriff')).toEqual({ contact_url: contactUrl });
    expect(factsOf(res.facts, 'zz-prop-clerk')).toEqual({ contact_url: contactUrl });
    expect(factsOf(res.facts, 'zz-prop-judge')).toEqual({});
    expect(factsOf(res.facts, 'zz-prop-da')).toEqual({});
  });

  it('never writes contact data', () => {
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/@|555-01|\(555\)|mailto/);
  });
});

describe('seat placement', () => {
  const byDistrict = [1, 2].map((n) =>
    office(`zz-d${String(n)}`, CITY, 'city-council', `Fixture City Council Ward ${String(n)}`),
  );
  const atLarge = office(
    'zz-al',
    CITY,
    'city-council',
    'Fixture City Council At Large',
    2,
    `parent_fallback:${CITY}:all`,
  );
  const mayor = office('zz-mayor', CITY, 'mayor', 'Fixture City Mayor');

  it.each([
    [{ role: 'member', seat: 'Ward 2' }, [...byDistrict], { slug: 'zz-d2', seat: 'Ward 2' }],
    [
      { role: 'member', seat: 'District 2' },
      [...byDistrict],
      { slug: 'zz-d2', seat: 'District 2' },
    ],
    [{ role: 'member', seat: 'Ward 3' }, [...byDistrict], { listed: 'seat_unknown' }],
    [{ role: 'member', seat: null }, [...byDistrict], { listed: 'seat_unknown' }],
    [
      { role: 'member', seat: 'At Large' },
      [...byDistrict, atLarge],
      { slug: 'zz-al', seat: 'At Large' },
    ],
    [{ role: 'member', seat: null }, [atLarge], { slug: 'zz-al', seat: null }],
    [{ role: 'member', seat: null }, [], { listed: 'no_office' }],
    [{ role: 'mayor', seat: null }, [...byDistrict], { slug: 'zz-mayor', seat: null }],
    [{ role: 'executive', seat: null }, [...byDistrict], { listed: 'no_office' }],
  ] as const)('%o on %#', (member, offices, placement) => {
    expect(placeMember(member, offices, [...offices, mayor])).toEqual(placement);
  });

  it.each([
    ['county-commission', 'district-2', 'Dist. 2'],
    ['school-board', 'zone-2', 'Zone 2'],
    ['city-council', 'ward-2', 'Ward Two'],
    ['water-district-board', 'division-2', 'Division 2'],
  ])(
    'matches a typed district key on %s only once and with the same seat kind',
    (type, key, seat) => {
      const ref = office(
        'zz-two',
        CITY,
        type,
        'Fixture Board',
        1,
        'parent_fallback:' + CITY + ':' + key,
      );
      const fromPage = { role: 'member', seat } as const;
      expect(placeMember(fromPage, [ref], [ref])).toEqual({ slug: ref.slug, seat });
      for (const invalid of [
        'Seat 2',
        '2',
        'District-2-3',
        'Dist. 2 and 3',
        'Dist. 02',
        'Dist. 2 (former)',
        'Zone 3',
        'unknown-2',
      ]) {
        expect(placeMember({ role: 'member', seat: invalid }, [ref], [ref])).toEqual({
          listed: 'seat_unknown',
        });
      }
      const second = { ...ref, slug: 'zz-duplicate', label: 'District 2' };
      expect(placeMember(fromPage, [ref, second], [ref, second])).toEqual({
        listed: 'seat_unknown',
      });
    },
  );

  it('matches qualified district labels, dotless Dist, and lettered district keys', () => {
    const dist2 = office(
      'zz-d2-qual',
      CITY,
      'county-commission',
      'Fixture Board',
      1,
      'parent_fallback:' + CITY + ':district-2',
    );
    const distA = office(
      'zz-da',
      CITY,
      'city-council',
      'Fixture Council',
      1,
      'parent_fallback:' + CITY + ':district-a',
    );
    for (const seat of [
      'Councilmanic District 2',
      'Supervisorial District 2',
      'Commissioner District 2',
      'Dist 2',
    ]) {
      expect(placeMember({ role: 'member', seat }, [dist2], [dist2])).toEqual({
        slug: dist2.slug,
        seat,
      });
    }
    expect(placeMember({ role: 'member', seat: 'Dist. A' }, [distA], [distA])).toEqual({
      slug: distA.slug,
      seat: 'Dist. A',
    });
  });

  it('places numbered at-large positions on a single multi-seat at-large office while refusing district guesses and ambiguity', () => {
    const councilAtLarge = office('zz-al-council', CITY, 'city-council', 'Fixture City Council', 7);
    const singleSeat = office('zz-one-seat', CITY, 'city-council', 'Fixture Single Seat', 1);
    for (const seat of ['Position 1', 'Pos. 2', 'Seat A', 'Place 3', 'Post 4', 'Group 5']) {
      expect(placeMember({ role: 'member', seat }, [councilAtLarge], [councilAtLarge])).toEqual({
        slug: 'zz-al-council',
        seat,
      });
    }
    // Geographic ward/district seats must not guess onto a generic unlabeled at-large office.
    expect(
      placeMember({ role: 'member', seat: 'Ward 3' }, [councilAtLarge], [councilAtLarge]),
    ).toEqual({ listed: 'seat_unknown' });
    expect(
      placeMember({ role: 'member', seat: 'District 3' }, [councilAtLarge], [councilAtLarge]),
    ).toEqual({ listed: 'seat_unknown' });
    // Single-seat and multi-office bodies still refuse unmatched numbered positions.
    expect(placeMember({ role: 'member', seat: 'Position 2' }, [singleSeat], [singleSeat])).toEqual(
      { listed: 'seat_unknown' },
    );
    expect(
      placeMember(
        { role: 'member', seat: 'Position 9' },
        [...byDistrict, atLarge],
        [...byDistrict, atLarge],
      ),
    ).toEqual({ listed: 'seat_unknown' });
    // Numbered jurisdiction names (`School District 1`, `Fire Protection District 2`) are not seat labels.
    const sd1 = office('zz-sd-1', SCHOOLS, 'school-board', 'Seattle School District 1 Director', 5);
    expect(sd1.jurisdictionDistrictLabel).toBe(true);
    expect(placeMember({ role: 'member', seat: null }, [sd1], [sd1])).toEqual({
      slug: 'zz-sd-1',
      seat: null,
    });
    const fpd2 = office(
      'zz-fpd-2',
      WATER,
      'fire-district-board',
      'King County Fire Protection District 2 Commissioner',
      3,
    );
    expect(fpd2.jurisdictionDistrictLabel).toBe(true);
    expect(placeMember({ role: 'member', seat: 'Position 2' }, [fpd2], [fpd2])).toEqual({
      slug: 'zz-fpd-2',
      seat: 'Position 2',
    });
    expect(
      office(
        'zz-pud-d2',
        WATER,
        'public-power-board',
        'Snohomish County Public Utility District 1 Commissioner, District 2',
        1,
      ).label,
    ).toBe('District 2');
  });

  it('lists every member placed on an office beyond its seats', () => {
    const page = stored(
      'https://www.fixturecity.example.gov/council',
      '<main><table><tr><th>Name</th><th>Seat</th></tr><tr><td>Avery Quill</td><td>Ward 1</td></tr><tr><td>Blake Marrow</td><td>Ward 1</td></tr></table></main>',
    );
    const out = bodyFacts({
      bodies: [
        body(CITY, ['city-council'], 'City Council', 'https://www.fixturecity.example.gov/', [
          { url: page.url, role: 'members' },
        ]),
      ],
      offices: byDistrict,
      pages: new Map([[page.url, page]]),
      today: TODAY,
    });
    expect(out.members).toEqual([]);
    expect(out.listed.map((m) => [m.name, m.reason])).toEqual([
      ['Avery Quill', 'over_seats'],
      ['Blake Marrow', 'over_seats'],
    ]);
  });

  it('records zero-yield body-page attempts when fetched roster pages produce no placement', () => {
    const emptyRoster = stored(
      'https://www.fixturecity.example.gov/council',
      '<main><h1>City Council</h1><p>Meetings are held on the first Tuesday.</p></main>',
    );
    const out = bodyFacts({
      bodies: [
        body(CITY, ['city-council'], 'City Council', 'https://www.fixturecity.example.gov/', [
          { url: emptyRoster.url, role: 'members' },
          { url: 'https://www.fixturecity.example.gov/contact', role: 'contact' },
        ]),
      ],
      offices: byDistrict,
      pages: new Map([[emptyRoster.url, emptyRoster]]),
      today: TODAY,
    });
    expect(out.members).toEqual([]);
    expect(out.counts['body_roster_zero_yield']).toBe(byDistrict.length);
    expect(out.zeroYields.filter((z) => z.field === undefined)).toEqual(
      byDistrict.map((o) => ({ office: o.slug, checked: CHECKED, cost: 1 })),
    );
    expect(out.zeroYields.filter((z) => z.field === 'contact')).toEqual(
      byDistrict.map((o) => ({ office: o.slug, field: 'contact', checked: CHECKED, cost: 1 })),
    );
    expect(out.zeroYields.filter((z) => z.field === 'bodyPage')).toEqual([]);
  });
});

describe('pay kind and plausibility', () => {
  it('derives the pay kind from the period, the amount and the quote', () => {
    expect(payKindOf(5000, 'meeting', 'per meeting')).toBe('per_meeting');
    expect(payKindOf(0, 'month', '$0 per month')).toBe('none');
    expect(payKindOf(100000, 'year', 'an annual salary of $1,000')).toBe('salary');
    expect(payKindOf(50000, 'month', 'a monthly stipend of $500')).toBe('stipend');
    expect(payKindOf(50000, 'month', 'receive $500 per month')).toBeNull();
  });

  it('drops pay above the generic bounds and hours above 80', () => {
    const page = stored(
      'https://www.fixturetown.example.gov/pay',
      '<main><p>Council members receive $9,000 per meeting.</p><p>Council members spend about 90 hours per week on council business.</p></main>',
    );
    const out = bodyFacts({
      bodies: [
        body(TOWN, ['city-council'], 'City Council', TOWN_SITE, [
          { url: page.url, role: 'compensation' },
        ]),
      ],
      offices: OFFICES,
      pages: new Map([[page.url, page]]),
      today: TODAY,
    });
    expect(out.counts['pay_implausible']).toBe(1);
    expect(out.counts['hours_implausible']).toBe(1);
    expect(out.facts.filter((f) => f.field !== 'body_page_url')).toEqual([]);
  });
});

describe('governing-board office type resolution', () => {
  it('resolves unambiguous same-family board mismatches (SWCD, CSD, MUD, college, town/county)', () => {
    const swcdUnit = 'census:990201';
    const swcdOffices = [
      office('zz-swcd-board', swcdUnit, 'soil-water-conservation-board', 'Fixture SWCD Board', 5),
    ];
    expect(resolveBodyOffices({ office_type_ids: ['water-district-board'] }, swcdOffices)).toEqual({
      offices: swcdOffices,
      resolved: true,
    });

    const mudUnit = 'census:990202';
    const mudOffices = [
      office('zz-mud-board', mudUnit, 'water-district-board', 'Fixture MUD Board', 5),
    ];
    expect(resolveBodyOffices({ office_type_ids: ['special-district-other'] }, mudOffices)).toEqual(
      { offices: mudOffices, resolved: true },
    );

    const collegeUnit = 'census:990203';
    const collegeOffices = [
      office('zz-cc-board', collegeUnit, 'community-college-board', 'Fixture College Board', 7),
    ];
    expect(resolveBodyOffices({ office_type_ids: ['school-board'] }, collegeOffices)).toEqual({
      offices: collegeOffices,
      resolved: true,
    });

    const townUnit = 'census:990204';
    const townOffices = [
      office('zz-town-board', townUnit, 'township-board', 'Fixture Town Board', 5),
      office('zz-town-clerk', townUnit, 'township-officer', 'Fixture Town Clerk', 1),
    ];
    expect(resolveBodyOffices({ office_type_ids: ['city-council'] }, townOffices)).toEqual({
      offices: [townOffices[0]],
      resolved: true,
    });

    const stateEdUnit = 'census:990207';
    const stateEdOffices = [
      office(
        'zz-state-ed',
        stateEdUnit,
        'state-education-board',
        'Fixture State Board of Education',
        9,
      ),
    ];
    expect(resolveBodyOffices({ office_type_ids: ['school-board'] }, stateEdOffices)).toEqual({
      offices: stateEdOffices,
      resolved: true,
    });
  });

  it('routes meeting_times to a placed executive when board offices are unmodeled and avoids double-counting bodies_no_offices', () => {
    const unmodeledCounty = 'census:990208';
    const sheriffOnly = [
      office('zz-va-sheriff', unmodeledCounty, 'sheriff', 'Fixture County Sheriff'),
    ];
    const countyUrl = 'https://www.fixturecounty-va.example.gov/supervisors';
    const countyPage = stored(
      countyUrl,
      '<main><h1>Board of Supervisors</h1><p>Regular meetings are held on the first Tuesday of each month at 7:00 PM.</p></main>',
    );
    const countyOut = bodyFacts({
      bodies: [
        body(
          unmodeledCounty,
          ['county-commission'],
          'Board of Supervisors',
          'https://www.fixturecounty-va.example.gov/',
          [{ url: countyUrl, role: 'home' }],
        ),
      ],
      offices: sheriffOnly,
      pages: new Map([[countyUrl, countyPage]]),
      today: TODAY,
    });
    expect(countyOut.counts['bodies_no_offices']).toBe(1);
    expect(countyOut.counts['meeting_times_no_office']).toBeUndefined();
    expect(countyOut.facts).toEqual([]);

    const mayorCity = 'census:990209';
    const mayorOnly = [office('zz-mayor-only', mayorCity, 'mayor', 'Fixture City Mayor')];
    const cityUrl = 'https://www.fixturemayor.example.gov/council';
    const cityPage = stored(
      cityUrl,
      '<main><h1>City Council</h1><p>Regular meetings are held every second Monday at 6:30 PM.</p><table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Mayor</td></tr></table></main>',
    );
    const cityOut = bodyFacts({
      bodies: [
        body(mayorCity, ['city-council'], 'City Council', 'https://www.fixturemayor.example.gov/', [
          { url: cityUrl, role: 'members' },
        ]),
      ],
      offices: mayorOnly,
      pages: new Map([[cityUrl, cityPage]]),
      today: TODAY,
    });
    expect(cityOut.members.map((m) => [m.office_key, m.name])).toEqual([
      ['zz-mayor-only', 'Avery Quill'],
    ]);
    expect(factsOf(cityOut.facts, 'zz-mayor-only')).toEqual({ meeting_times: ['evenings'] });
    expect(cityOut.counts['meeting_times_no_office']).toBeUndefined();
  });

  it('refuses ambiguous multi-type units and never crosses board families or hits non-governing offices', () => {
    const unit = 'census:990205';
    const mixedSpecial = [
      office('zz-sd-water', unit, 'water-district-board', 'Water Board', 5),
      office('zz-sd-fire', unit, 'fire-district-board', 'Fire Board', 5),
    ];
    expect(
      resolveBodyOffices({ office_type_ids: ['special-district-other'] }, mixedSpecial),
    ).toEqual({ offices: [], resolved: false });

    // A county body must never fall back to a county school board or sheriff.
    const countyOther = [
      office('zz-county-school', unit, 'school-board', 'County School Board', 5),
      office('zz-county-sheriff', unit, 'sheriff', 'County Sheriff', 1),
    ];
    expect(resolveBodyOffices({ office_type_ids: ['county-commission'] }, countyOther)).toEqual({
      offices: [],
      resolved: false,
    });
  });

  it('places members and emits facts when a special-district body resolves unambiguously in bodyFacts', () => {
    const swcdUnit = 'census:990206';
    const swcdBoard = office(
      'zz-swcd',
      swcdUnit,
      'soil-water-conservation-board',
      'Fixture County SWCD Supervisors',
      5,
    );
    const pageUrl = 'https://www.fixtureswcd.example.org/board';
    const page = stored(
      pageUrl,
      '<main><h1>Board of Supervisors</h1><p>The Board of Supervisors consists of five supervisors elected for four-year terms.</p><table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Supervisor</td></tr><tr><td>Blake Marrow</td><td>Supervisor</td></tr></table></main>',
    );
    const out = bodyFacts({
      bodies: [
        body(
          swcdUnit,
          ['water-district-board'],
          'Board of Supervisors',
          'https://www.fixtureswcd.example.org/',
          [{ url: pageUrl, role: 'members' }],
        ),
      ],
      offices: [swcdBoard],
      pages: new Map([[pageUrl, page]]),
      today: TODAY,
    });
    expect(out.counts['bodies_office_type_resolved']).toBe(1);
    expect(out.counts['bodies_no_offices']).toBeUndefined();
    expect(out.members.map((m) => [m.office_key, m.name])).toEqual([
      ['zz-swcd', 'Avery Quill'],
      ['zz-swcd', 'Blake Marrow'],
    ]);
    expect(factsOf(out.facts, 'zz-swcd')).toMatchObject({
      body_size: 5,
      term_years: 4,
      body_page_url: pageUrl,
    });
  });
});

describe('link proof', () => {
  it('prefers another page’s link text to the target’s own heading', () => {
    const target = stored(TOWN_HOME, '<main><h1>City Council</h1></main>');
    const linking = stored(TOWN_CONTACT, TOWN_CONTACT_HTML);
    expect(linkProof(TOWN_HOME, [target, linking], target)).toEqual({
      sourceUrl: TOWN_CONTACT,
      quote: 'Fixture Town City Council',
      checkedAt: CHECKED,
      fromHeading: false,
    });
    expect(linkProof(TOWN_HOME, [target], target)).toEqual({
      sourceUrl: TOWN_HOME,
      quote: 'City Council',
      checkedAt: CHECKED,
      fromHeading: true,
    });
    expect(linkProof(TOWN_HOME, [], undefined)).toBeNull();
  });

  it('matches www/index variants, aria-label links, and falls back past personal-data headings', () => {
    const targetUrl = 'https://www.fixtureny.example.gov/town-board';
    const bareLinkPage = stored(
      'https://fixtureny.example.gov/',
      '<main><a href="https://fixtureny.example.gov/town-board/index.html" aria-label="Town Board Home"></a></main>',
    );
    expect(linkProof(targetUrl, [bareLinkPage], undefined)).toEqual({
      sourceUrl: bareLinkPage.url,
      quote: 'Town Board Home',
      checkedAt: CHECKED,
      fromHeading: false,
    });

    const noisyHeadingPage = stored(
      targetUrl,
      '<html><head><title>Town Board - Town of Fixture</title></head><body><main><h1>Town Hall - 123 Main St (518) 555-0199</h1><h2>Board of Trustees</h2></main></body></html>',
    );
    expect(linkProof(targetUrl, [noisyHeadingPage], noisyHeadingPage)).toEqual({
      sourceUrl: targetUrl,
      quote: 'Town Board - Town of Fixture',
      checkedAt: CHECKED,
      fromHeading: true,
    });

    const h2OnlyPage = stored(
      targetUrl,
      '<html><head><title>Contact 518-555-0199</title></head><body><main><h2>Village Board of Trustees</h2></main></body></html>',
    );
    expect(linkProof(targetUrl, [h2OnlyPage], h2OnlyPage)).toEqual({
      sourceUrl: targetUrl,
      quote: 'Village Board of Trustees',
      checkedAt: CHECKED,
      fromHeading: true,
    });
  });

  it('falls back from an unfetched home page to a fetched members page and skips unfetched bodies', () => {
    const unit = 'census:990210';
    const board = office('zz-ny-board', unit, 'township-board', 'Fixture Town Board', 5);
    const homeUrl = 'https://www.fixtureny2.example.gov/board';
    const membersUrl = 'https://www.fixtureny2.example.gov/board/members';
    const membersPage = stored(membersUrl, '<main><h1>Town Board Members</h1></main>');

    const fallbackOut = bodyFacts({
      bodies: [
        body(unit, ['township-board'], 'Town Board', 'https://www.fixtureny2.example.gov/', [
          { url: homeUrl, role: 'home' },
          { url: membersUrl, role: 'members' },
        ]),
      ],
      offices: [board],
      pages: new Map([[membersUrl, membersPage]]),
      today: TODAY,
    });
    expect(fallbackOut.counts['body_page_url_no_proof']).toBeUndefined();
    expect(factsOf(fallbackOut.facts, 'zz-ny-board')).toMatchObject({
      body_page_url: membersUrl,
    });

    const unfetchedOut = bodyFacts({
      bodies: [
        body(unit, ['township-board'], 'Town Board', 'https://www.fixtureny2.example.gov/', [
          { url: homeUrl, role: 'home' },
        ]),
      ],
      offices: [board],
      pages: new Map(),
      today: TODAY,
    });
    expect(unfetchedOut.counts['pages_not_fetched']).toBe(1);
    expect(unfetchedOut.counts['body_page_url_no_proof']).toBeUndefined();
  });
});

describe('the loaders', () => {
  const row = (url: string, raw: string | null, kind: 'html' | 'pdf' = 'html'): PageIndexRow => ({
    url,
    host: new URL(url).hostname,
    jurisdiction_key: TOWN,
    kind,
    status: 200,
    etag: null,
    last_modified: null,
    raw_sha256: raw,
    text_sha256: null,
    fetched_at: CHECKED,
    checked_at: CHECKED,
    selected: true,
    reason: 'body_code:home',
  });

  it('reads the discovered bodies and lets a verified entry replace or add a unit', async () => {
    const { ctx, bucket } = harness({}, new Date('2026-12-14T00:00:00.000Z'));
    await writeStageOutput(bucket, 's09-bodies', 'WA', { bodies: [TOWN_BODY, COUNTY_BODY] });
    const entry = (row: GoverningBodyRow): GoverningBodyEntry => ({ state: 'WA', ...row });
    const corrected = { ...COUNTY_BODY, name: 'Board of County Commissioners' };
    const bodies = await loadStateBodies(ctx, 'WA', [
      entry(corrected),
      entry(WATER_BODY),
      { ...entry(CITY_BODY), state: 'OR' },
    ]);
    expect(bodies.map((b) => [b.unit_key, b.name])).toEqual([
      [TOWN, 'City Council'],
      [COUNTY, 'Board of County Commissioners'],
      [WATER, 'Board of Directors'],
    ]);
    expect(await loadStateBodies(ctx, 'OR', [])).toEqual([]);
  });

  it('reads the stored HTML of the bodies’ pages from the page index', async () => {
    const { ctx, bucket } = harness({}, new Date('2026-12-14T00:00:00.000Z'));
    const html = bodyFixtureHtml('civicplusWidget');
    const sha = await cacheRaw(bucket, html, 'html');
    await writePageIndex(bucket, 'WA', [
      row(TOWN_HOME, sha),
      row(TOWN_CONTACT, null),
      row(TOWN_PAY, sha, 'pdf'),
      row('https://www.fixturetown.example.gov/unrelated', sha),
    ]);
    const pages = await readBodyPages(ctx, 'WA', [TOWN_BODY]);
    expect([...pages.keys()]).toEqual([TOWN_HOME]);
    expect(pages.get(TOWN_HOME)).toEqual({ url: TOWN_HOME, html, checkedAt: CHECKED });
  });

  it('bounds bucket reads, decodes once per hash and returns URL order with independent check times', async () => {
    const { ctx, bucket } = harness({}, new Date(CHECKED));
    const urls = Array.from({ length: 18 }, (_, i) => TOWN_SITE + String(i).padStart(2, '0'));
    const rows: PageIndexRow[] = [];
    for (const url of urls) {
      rows.push(row(url, await cacheRaw(bucket, url, 'html')));
    }
    const later = '2026-12-14T00:00:00.000Z';
    rows.push({
      ...row(TOWN_SITE, await cacheRaw(bucket, urls[0] ?? '', 'html')),
      checked_at: later,
    });
    await writePageIndex(bucket, 'WA', rows);
    const getStream = bucket.getStream.bind(bucket);
    let active = 0;
    let peak = 0;
    let reads = 0;
    bucket.getStream = async (key) => {
      if (!key.startsWith(bucketKeys.rawCachePrefix())) return getStream(key);
      active += 1;
      peak = Math.max(peak, active);
      reads += 1;
      if (reads === 1) await Promise.resolve();
      const found = await getStream(key);
      active -= 1;
      return found;
    };
    bucket.head = () => Promise.reject(new Error('unexpected HEAD'));
    const town = body(
      TOWN,
      ['city-council'],
      'Council',
      TOWN_SITE,
      urls.map((url) => ({ url, role: 'home' as const })).reverse(),
    );
    const pages = await readBodyPages(ctx, 'WA', [town, town]);
    expect([...pages.keys()]).toEqual([TOWN_SITE, ...urls]);
    expect(pages.get(TOWN_SITE)).toEqual({ url: TOWN_SITE, html: urls[0], checkedAt: later });
    expect(pages.get(urls[0] ?? '')?.checkedAt).toBe(CHECKED);
    expect(reads).toBe(urls.length);
    expect(peak).toBe(8);
  });

  it('decodes a legacy .bin with its declared charset and skips absent bodies and unchecked pages', async () => {
    const { ctx, bucket } = harness({}, new Date(CHECKED));
    const bytes = Buffer.from('caf\xe9', 'latin1');
    const sha = createHash('sha256').update(bytes).digest('hex');
    await bucket.putBytes(
      bucketKeys.rawCache(sha, 'bin'),
      bytes,
      'text/html; charset=windows-1252',
    );
    await writePageIndex(bucket, 'WA', [
      row(TOWN_HOME, sha),
      row(TOWN_PAY, 'b'.repeat(64)),
      { ...row(TOWN_CONTACT, sha), checked_at: null },
    ]);
    const pages = await readBodyPages(ctx, 'WA', [TOWN_BODY]);
    expect([...pages.values()]).toEqual([{ url: TOWN_HOME, html: 'café', checkedAt: CHECKED }]);
  });

  it('propagates storage errors without falling back on a failed GET', async () => {
    const { ctx, bucket } = harness({}, new Date(CHECKED));
    await writePageIndex(bucket, 'WA', [
      row(TOWN_SITE, 'a'.repeat(64)),
      row(TOWN_HOME, 'b'.repeat(64)),
    ]);
    const getStream = bucket.getStream.bind(bucket);
    const error = new Error('bucket read failed');
    let reads = 0;
    bucket.getStream = async (key) => {
      if (!key.startsWith(bucketKeys.rawCachePrefix())) return getStream(key);
      reads += 1;
      if (reads === 1) {
        await Promise.resolve();
        throw error;
      }
      throw new Error('second failure');
    };
    await expect(readBodyPages(ctx, 'WA', [TOWN_BODY])).rejects.toBe(error);
    expect(reads).toBe(2);
  });

  it('places numbered and lettered at-large seats onto a single pooled multi-seat office without colliding with geographic districts', () => {
    const pooled = office(
      'zz-council-at-large',
      CITY,
      'city-council',
      'Fixture City Council, At-Large',
      3,
    );
    const districtOne = office(
      'zz-council-d1',
      CITY,
      'city-council',
      'Fixture City Council, District 1',
      1,
    );
    const body = [pooled, districtOne];

    expect(placeMember({ role: 'member', seat: 'At-Large 1' }, body, body)).toEqual({
      slug: pooled.slug,
      seat: 'At-Large 1',
    });
    expect(placeMember({ role: 'member', seat: 'At Large 2' }, body, body)).toEqual({
      slug: pooled.slug,
      seat: 'At Large 2',
    });
    expect(placeMember({ role: 'member', seat: 'At-Large A' }, body, body)).toEqual({
      slug: pooled.slug,
      seat: 'At-Large A',
    });
    expect(placeMember({ role: 'member', seat: 'At-Large B' }, body, body)).toEqual({
      slug: pooled.slug,
      seat: 'At-Large B',
    });
    // Geographic districts still require an exact district office and never fall onto At-Large.
    expect(placeMember({ role: 'member', seat: 'District 1' }, body, body)).toEqual({
      slug: districtOne.slug,
      seat: 'District 1',
    });
    expect(placeMember({ role: 'member', seat: 'District 2' }, body, body)).toEqual({
      listed: 'seat_unknown',
    });
    expect(placeMember({ role: 'member', seat: 'Ward 2' }, body, body)).toEqual({
      listed: 'seat_unknown',
    });
  });

  it('seats a full single-page roster on an unsized placeholder board without mutating seat count, and fails closed otherwise', () => {
    const placeholderCouncil = office(
      'zz-placeholder-council',
      CITY,
      'city-council',
      'Fixture City Council',
      1,
    );
    const placeholderMayor = office('zz-placeholder-mayor', CITY, 'mayor', 'Fixture City Mayor', 1);
    const sevenMembersHtml = `<main><h1>City Council</h1><table><tr><th>Name</th><th>Title</th></tr>${[
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Emery Pine',
      'Finley Oak',
      'Glenn Cedar',
    ]
      .map((name) => `<tr><td>${name}</td><td>Council Member</td></tr>`)
      .join('')}</table></main>`;
    const page = stored('https://www.fixturecity.example.gov/council', sevenMembersHtml);
    const councilBody = body(
      CITY,
      ['city-council'],
      'City Council',
      'https://www.fixturecity.example.gov/',
      [{ url: page.url, role: 'members' }],
    );

    // 7-member official page on a 1-seat unsized placeholder council: all 7 seated, seats stays 1.
    const seated = bodyFacts({
      bodies: [councilBody],
      offices: [placeholderCouncil],
      pages: new Map([[page.url, page]]),
      today: TODAY,
      placeholderBodies: new Set([placeholderCouncil.slug]),
    });
    expect(seated.members).toHaveLength(7);
    expect(seated.listed).toEqual([]);
    expect(placeholderCouncil.seats).toBe(1);

    // Seat-labeled members on an unsized placeholder board preserve their written seat labels.
    const labeledPage = stored(
      'https://www.fixturecity.example.gov/council-wards',
      '<main><h1>City Council</h1><table><tr><th>Name</th><th>Seat</th></tr><tr><td>Avery Quill</td><td>Ward 1</td></tr><tr><td>Blake Marrow</td><td>Ward 2</td></tr><tr><td>Casey Birch</td><td>At Large</td></tr></table></main>',
    );
    const labeledBody = body(
      CITY,
      ['city-council'],
      'City Council',
      'https://www.fixturecity.example.gov/',
      [{ url: labeledPage.url, role: 'members' }],
    );
    const labeled = bodyFacts({
      bodies: [labeledBody],
      offices: [placeholderCouncil],
      pages: new Map([[labeledPage.url, labeledPage]]),
      today: TODAY,
      placeholderBodies: new Set([placeholderCouncil.slug]),
    });
    expect(labeled.members.map((m) => [m.name, m.seat_label])).toEqual([
      ['Avery Quill', 'Ward 1'],
      ['Blake Marrow', 'Ward 2'],
      ['Casey Birch', 'At Large'],
    ]);
    expect(labeled.listed).toEqual([]);

    // Non-placeholder board with known seats: 3 and 5 names still fails closed as over_seats.
    const sizedCouncil = office(
      'zz-sized-council',
      CITY,
      'city-council',
      'Fixture City Council',
      3,
    );
    const fiveHtml = `<main><table><tr><th>Name</th><th>Title</th></tr>${[
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Emery Pine',
    ]
      .map((name) => `<tr><td>${name}</td><td>Council Member</td></tr>`)
      .join('')}</table></main>`;
    const fivePage = stored('https://www.fixturecity.example.gov/five', fiveHtml);
    const sizedOut = bodyFacts({
      bodies: [
        body(CITY, ['city-council'], 'City Council', 'https://www.fixturecity.example.gov/', [
          { url: fivePage.url, role: 'members' },
        ]),
      ],
      offices: [sizedCouncil],
      pages: new Map([[fivePage.url, fivePage]]),
      today: TODAY,
      placeholderBodies: new Set([sizedCouncil.slug]),
    });
    expect(sizedOut.members).toEqual([]);
    expect(sizedOut.listed).toHaveLength(5);
    expect(sizedOut.listed.every((r) => r.reason === 'over_seats')).toBe(true);

    // Single-seat executive office (mayor) with 2 names fails closed even if listed in placeholderBodies.
    const twoMayorsPage = stored(
      'https://www.fixturecity.example.gov/mayors',
      '<main><table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Mayor</td></tr><tr><td>Blake Marrow</td><td>Mayor</td></tr></table></main>',
    );
    const mayorOut = bodyFacts({
      bodies: [
        body(CITY, ['city-council'], 'City Council', 'https://www.fixturecity.example.gov/', [
          { url: twoMayorsPage.url, role: 'members' },
        ]),
      ],
      offices: [placeholderCouncil, placeholderMayor],
      pages: new Map([[twoMayorsPage.url, twoMayorsPage]]),
      today: TODAY,
      placeholderBodies: new Set([placeholderCouncil.slug, placeholderMayor.slug]),
    });
    expect(mayorOut.members).toEqual([]);
    expect(mayorOut.listed.map((r) => [r.name, r.reason])).toEqual([
      ['Avery Quill', 'over_seats'],
      ['Blake Marrow', 'over_seats'],
    ]);

    // Fragmented members pooled from two distinct official pages still fail closed.
    const pageA = stored(
      'https://www.fixturecity.example.gov/council-a',
      '<main><table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Council Member</td></tr></table></main>',
    );
    const pageB = stored(
      'https://www.fixturecity.example.gov/council-b',
      '<main><table><tr><th>Name</th><th>Title</th></tr><tr><td>Blake Marrow</td><td>Council Member</td></tr></table></main>',
    );
    const splitPagesOut = bodyFacts({
      bodies: [
        body(CITY, ['city-council'], 'City Council', 'https://www.fixturecity.example.gov/', [
          { url: pageA.url, role: 'members' },
          { url: pageB.url, role: 'home' },
        ]),
      ],
      offices: [placeholderCouncil],
      pages: new Map([
        [pageA.url, pageA],
        [pageB.url, pageB],
      ]),
      today: TODAY,
      placeholderBodies: new Set([placeholderCouncil.slug]),
    });
    expect(splitPagesOut.members).toEqual([]);
    expect(splitPagesOut.listed.map((r) => [r.name, r.reason])).toEqual([
      ['Avery Quill', 'over_seats'],
      ['Blake Marrow', 'over_seats'],
    ]);

    // Special districts stay excluded from single-page unsized placeholder seating.
    const placeholderWater = office(
      'zz-placeholder-water',
      CITY,
      'water-district-board',
      'Fixture Water District Board',
      1,
    );
    const waterPage = stored(
      'https://www.fixturewater.example.gov/board',
      '<main><h1>Board of Directors</h1><table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Director</td></tr><tr><td>Blake Marrow</td><td>Director</td></tr><tr><td>Casey Birch</td><td>Director</td></tr></table></main>',
    );
    const waterOut = bodyFacts({
      bodies: [
        body(
          CITY,
          ['water-district-board'],
          'Board of Directors',
          'https://www.fixturewater.example.gov/',
          [{ url: waterPage.url, role: 'members' }],
        ),
      ],
      offices: [placeholderWater],
      pages: new Map([[waterPage.url, waterPage]]),
      today: TODAY,
      placeholderBodies: new Set([placeholderWater.slug]),
    });
    expect(waterOut.members).toEqual([]);
    expect(waterOut.listed.every((r) => r.reason === 'over_seats')).toBe(true);

    // Pages headed "Past Board Members" or "Library Board of Trustees" are rejected on placeholders.
    for (const [slugSuffix, heading] of [
      ['past', 'Past City Council Members'],
      ['library', 'Library Board of Trustees'],
      ['no-heading', ''],
    ] as const) {
      const badPage = stored(
        `https://www.fixturecity.example.gov/${slugSuffix}`,
        `<main>${heading ? `<h1>${heading}</h1>` : ''}<table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Council Member</td></tr><tr><td>Blake Marrow</td><td>Council Member</td></tr></table></main>`,
      );
      const badOut = bodyFacts({
        bodies: [
          body(CITY, ['city-council'], 'City Council', 'https://www.fixturecity.example.gov/', [
            { url: badPage.url, role: 'members' },
          ]),
        ],
        offices: [placeholderCouncil],
        pages: new Map([[badPage.url, badPage]]),
        today: TODAY,
        placeholderBodies: new Set([placeholderCouncil.slug]),
      });
      expect(badOut.members, slugSuffix).toEqual([]);
      expect(
        badOut.listed.every((r) => r.reason === 'over_seats'),
        slugSuffix,
      ).toBe(true);
    }
  });

  it('matches named district/residency seats, election sections, and ignores hyphenated jurisdiction numbers', () => {
    const braddock = office(
      'zz-sb-braddock',
      CITY,
      'school-board',
      'Fixture County Public Schools Board, Braddock District',
      1,
    );
    const mtVernon = office(
      'zz-sb-mtvernon',
      CITY,
      'school-board',
      'Fixture County Public Schools Board, Mount Vernon District',
      1,
    );
    const mauiSeat = office(
      'zz-maui-makawao',
      CITY,
      'county-commission',
      'Fixture County Council Member, Makawao-Haiku-Paia Residency Seat',
      1,
    );
    const atLarge = office(
      'zz-sb-atlarge',
      CITY,
      'school-board',
      'Fixture County Public Schools Board, At Large',
      3,
    );
    const namedBody = [braddock, mtVernon, mauiSeat, atLarge];

    expect(
      placeMember({ role: 'member', seat: 'Braddock District' }, namedBody, namedBody),
    ).toEqual({ slug: 'zz-sb-braddock', seat: 'Braddock District' });
    expect(
      placeMember(
        { role: 'member', seat: 'Mount Vernon Magisterial District' },
        namedBody,
        namedBody,
      ),
    ).toEqual({ slug: 'zz-sb-mtvernon', seat: 'Mount Vernon Magisterial District' });
    expect(
      placeMember(
        { role: 'member', seat: 'Makawao-Haiku-Paia Residency Seat' },
        namedBody,
        namedBody,
      ),
    ).toEqual({ slug: 'zz-maui-makawao', seat: 'Makawao-Haiku-Paia Residency Seat' });
    expect(placeMember({ role: 'member', seat: 'Unknown District' }, namedBody, namedBody)).toEqual(
      { listed: 'seat_unknown' },
    );

    const deeds = office(
      'zz-deeds-north',
      CITY,
      'county-row-other',
      'Fixture County Register of Deeds, Northern District',
      1,
    );
    expect(deeds.label).toBeNull();

    const sec2 = office('zz-sec2', CITY, 'city-council', 'Fixture Council, Section 2', 1);
    expect(placeMember({ role: 'member', seat: 'Election Sect. 2' }, [sec2], [sec2])).toEqual({
      slug: 'zz-sec2',
      seat: 'Election Sect. 2',
    });

    const hosp = office(
      'zz-hosp',
      CITY,
      'hospital-district-board',
      'Fixture County Public Hospital District 1-A Board of Commissioners',
      5,
    );
    expect(hosp.jurisdictionDistrictLabel).toBe(true);
    expect(placeMember({ role: 'member', seat: 'Position 2' }, [hosp], [hosp])).toEqual({
      slug: 'zz-hosp',
      seat: 'Position 2',
    });
  });

  it('passes winnerKey to readBodyPage and places verified winner_key members', () => {
    expect(boardGovernmentKindOf(['city-council'])).toBe('city');
    expect(boardGovernmentKindOf(['county-commission'])).toBe('county');
    expect(boardGovernmentKindOf(['township-board'])).toBe('township');
    expect(boardGovernmentKindOf(['school-board'])).toBe('school');
    expect(boardGovernmentKindOf(['fire-district-board'])).toBe('special');
    expect(boardGovernmentKindOf(['city-council', 'school-board'])).toBeNull();

    const council = office('zz-wk-council', CITY, 'city-council', 'Fixture City Council', 3);
    const url = 'https://www.fixture.example.gov/city-council';
    const b = body(
      CITY,
      ['city-council'],
      'Fixture City Council',
      'https://www.fixture.example.gov/',
      [{ url, role: 'members' }],
    );
    const html = [
      '<html><head><title>Fixture City Council</title></head><body><main>',
      '<h1>Fixture City Council</h1>',
      '<div class="roster-grid">',
      '  <div class="person-box"><span class="nm">Alice Alvarez</span><span class="rl">Council Member</span></div>',
      '  <div class="person-box"><span class="nm">Bernard Brooks</span><span class="rl">Council Member</span></div>',
      '  <div class="person-box"><span class="nm">Carmen Chavez</span><span class="rl">Council Member</span></div>',
      '</div>',
      '</main></body></html>',
    ].join('\n');
    const pages = new Map<string, StoredBodyPage>([[url, { url, html, checkedAt: CHECKED }]]);

    const resolved = winnerKeyForBody(
      b,
      [council],
      new Map([[council.slug, { winners: ['Alice Alvarez', 'Bernard Brooks', 'Carmen Chavez'] }]]),
    );
    expect(resolved).toEqual({
      kind: 'city',
      winners: ['Alice Alvarez', 'Bernard Brooks', 'Carmen Chavez'],
    });

    const withoutKey = bodyFacts({
      bodies: [b],
      offices: [council],
      pages,
      today: TODAY,
    });
    const withKey = bodyFacts({
      bodies: [b],
      offices: [council],
      pages,
      today: TODAY,
      winnerKeys: new Map([
        [CITY, { winners: ['Alice Alvarez', 'Bernard Brooks', 'Carmen Chavez'] }],
      ]),
    });
    expect(withoutKey.members.length).toBeLessThan(3);
    expect(withKey.members.map((m) => m.name).sort()).toEqual([
      'Alice Alvarez',
      'Bernard Brooks',
      'Carmen Chavez',
    ]);
    expect(withKey.members.every((m) => m.office_key === council.slug)).toBe(true);
  });

  it('disambiguates multi-office unlabeled bodies (IL/MI townships and CT towns) by member title without guessing on ambiguity', () => {
    const township = 'census:990106';
    const supervisor = office(
      'il-dekalb-supervisor',
      township,
      'township-board',
      'DeKalb Township Supervisor',
      1,
      'tiger:cousub:1703719161',
    );
    const trustees = office(
      'il-dekalb-trustees',
      township,
      'township-board',
      'DeKalb Township Board of Trustees',
      4,
      'tiger:cousub:1703719161',
    );
    const twpBody = [supervisor, trustees];

    expect(
      placeMember({ role: 'member', seat: null, title: 'Supervisor' }, twpBody, twpBody),
    ).toEqual({ slug: 'il-dekalb-supervisor', seat: null });
    expect(
      placeMember({ role: 'member', seat: null, title: 'Township Supervisor' }, twpBody, twpBody),
    ).toEqual({ slug: 'il-dekalb-supervisor', seat: null });
    expect(placeMember({ role: 'member', seat: null, title: 'Trustee' }, twpBody, twpBody)).toEqual(
      { slug: 'il-dekalb-trustees', seat: null },
    );
    expect(
      placeMember({ role: 'member', seat: null, title: 'Township Trustee' }, twpBody, twpBody),
    ).toEqual({ slug: 'il-dekalb-trustees', seat: null });
    // Without a matching title, multi-office bodies still fail closed.
    expect(placeMember({ role: 'member', seat: null }, twpBody, twpBody)).toEqual({
      listed: 'seat_unknown',
    });
    expect(
      placeMember({ role: 'member', seat: null, title: 'Board Member' }, twpBody, twpBody),
    ).toEqual({ listed: 'seat_unknown' });

    // Connecticut First Selectman vs Selectmen.
    const ctTown = 'census:990107';
    const firstSelect = office(
      'ct-ashford-first',
      ctTown,
      'township-board',
      'First selectman, Ashford town',
      1,
      'tiger:cousub:0915001430',
    );
    const selectmen = office(
      'ct-ashford-selectmen',
      ctTown,
      'township-board',
      'Selectman, Ashford town',
      2,
      'tiger:cousub:0915001430',
    );
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'First Selectman' },
        [firstSelect, selectmen],
        [firstSelect, selectmen],
      ),
    ).toEqual({ slug: 'ct-ashford-first', seat: null });
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'Selectman' },
        [firstSelect, selectmen],
        [firstSelect, selectmen],
      ),
    ).toEqual({ slug: 'ct-ashford-selectmen', seat: null });

    // Two offices matching the same role title fail closed (`seat_unknown`).
    const dupTrustee = office(
      'il-dup-trustees',
      township,
      'township-board',
      'DeKalb Township Trustees',
      4,
      'tiger:cousub:1703719161',
    );
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'Trustee' },
        [trustees, dupTrustee],
        [trustees, dupTrustee],
      ),
    ).toEqual({ listed: 'seat_unknown' });

    // Districted seats are never matched by title when seat is null.
    const distComm = [
      office('mn-c1', COUNTY, 'county-commission', 'Fixture County Commissioner District 1', 1),
      office('mn-c2', COUNTY, 'county-commission', 'Fixture County Commissioner District 2', 1),
    ];
    expect(
      placeMember({ role: 'member', seat: null, title: 'County Commissioner' }, distComm, distComm),
    ).toEqual({ listed: 'seat_unknown' });
  });
});

describe('post-election undated-page guard', () => {
  it('holds Alma, Arkansas council members in January until the page changes', () => {
    const almaUnit = 'census:050101';
    const almaUrl = 'https://www.cityofalma.example.gov/council';
    const almaBody = body(
      almaUnit,
      ['city-council'],
      'City Council',
      'https://www.cityofalma.example.gov/',
      [{ url: almaUrl, role: 'members' }],
    );
    const almaOffices: readonly BodyOffice[] = [
      office('ar-alma-mayor', almaUnit, 'mayor', 'Alma Mayor', 1),
      office('ar-alma-council', almaUnit, 'city-council', 'Alma City Council', 6),
    ];

    // Part A: printed December 2026 terms pass on Dec 26 and drop on Jan 1 until updated.
    const almaDatedHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th><th>Term Expires</th></tr>
      <tr><td>Alice Adams</td><td>Mayor</td><td>December 2026</td></tr>
      <tr><td>Bob Baker</td><td>Council Member</td><td>December 2026</td></tr>
      <tr><td>Carol Clark</td><td>Council Member</td><td>December 2026</td></tr>
      <tr><td>David Davis</td><td>Council Member</td><td>December 2026</td></tr>
      <tr><td>Frank Evans</td><td>Council Member</td><td>December 2026</td></tr>
      <tr><td>Grace Green</td><td>Council Member</td><td>December 2026</td></tr>
      <tr><td>Henry Hall</td><td>Council Member</td><td>December 2026</td></tr>
    </table></main>`;
    const dec26Dated = bodyFacts({
      bodies: [almaBody],
      offices: almaOffices,
      pages: new Map([
        [almaUrl, { url: almaUrl, html: almaDatedHtml, checkedAt: '2026-12-26T06:00:00.000Z' }],
      ]),
      today: '2026-12-26',
    });
    expect(dec26Dated.members).toHaveLength(7);

    const jan1Dated = bodyFacts({
      bodies: [almaBody],
      offices: almaOffices,
      pages: new Map([
        [almaUrl, { url: almaUrl, html: almaDatedHtml, checkedAt: '2027-01-01T06:00:00.000Z' }],
      ]),
      today: '2027-01-01',
    });
    expect(jan1Dated.members).toEqual([]);

    // Part B: undated Alma page after a Nov 2026 election / Jan 1 handover is held when unchanged
    // relative to the Dec 31 snapshot, and accepted once the page changes after Jan 1.
    const almaUndatedHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Alice Adams</td><td>Mayor</td></tr>
      <tr><td>Bob Baker</td><td>Council Member</td></tr>
      <tr><td>Carol Clark</td><td>Council Member</td></tr>
      <tr><td>David Davis</td><td>Council Member</td></tr>
      <tr><td>Frank Evans</td><td>Council Member</td></tr>
      <tr><td>Grace Green</td><td>Council Member</td></tr>
      <tr><td>Henry Hall</td><td>Council Member</td></tr>
    </table></main>`;
    const oldHash = '1'.repeat(64);
    const newHash = '2'.repeat(64);
    const recentTermStarts = new Map<string, RecentOfficeTermStart>([
      ['ar-alma-mayor', { electionDate: '2026-11-03', termStartsOn: '2027-01-01' }],
      ['ar-alma-council', { electionDate: '2026-11-03', termStartsOn: '2027-01-01' }],
    ]);

    const dec26Undated = bodyFacts({
      bodies: [almaBody],
      offices: almaOffices,
      pages: new Map([
        [
          almaUrl,
          {
            url: almaUrl,
            html: almaUndatedHtml,
            checkedAt: '2026-12-26T06:00:00.000Z',
            contentSha256: oldHash,
            priorContentSha256: oldHash,
            priorCapturedAt: '2026-12-26T06:00:00.000Z',
          },
        ],
      ]),
      today: '2026-12-26',
      recentTermStarts,
    });
    expect(dec26Undated.members).toHaveLength(7);

    const jan1Unchanged = bodyFacts({
      bodies: [almaBody],
      offices: almaOffices,
      pages: new Map([
        [
          almaUrl,
          {
            url: almaUrl,
            html: almaUndatedHtml,
            checkedAt: '2027-01-01T06:00:00.000Z',
            contentSha256: oldHash,
            priorContentSha256: oldHash,
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-01',
      recentTermStarts,
    });
    expect(jan1Unchanged.members).toEqual([]);
    expect(jan1Unchanged.listed).toHaveLength(7);
    expect(jan1Unchanged.listed.every((r) => r.reason === 'awaiting_page_update')).toBe(true);
    expect(jan1Unchanged.counts['members_awaiting_page_update']).toBe(7);

    const jan5Changed = bodyFacts({
      bodies: [almaBody],
      offices: almaOffices,
      pages: new Map([
        [
          almaUrl,
          {
            url: almaUrl,
            html: almaUndatedHtml,
            checkedAt: '2027-01-05T06:00:00.000Z',
            contentSha256: newHash,
            priorContentSha256: oldHash,
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-05',
      recentTermStarts,
    });
    expect(jan5Changed.members).toHaveLength(7);
  });

  it('protects Elysian, Minnesota from Jan 4 stale names while allowing certified winners and post-handover page updates', () => {
    const elysianUnit = 'census:270101';
    const elysianUrl = 'https://www.elysianmn.example.gov/council';
    const elysianBody = body(
      elysianUnit,
      ['city-council'],
      'City Council',
      'https://www.elysianmn.example.gov/',
      [{ url: elysianUrl, role: 'members' }],
    );
    const elysianOffices: readonly BodyOffice[] = [
      office('mn-elysian-mayor', elysianUnit, 'mayor', 'Elysian Mayor', 1),
      office('mn-elysian-council', elysianUnit, 'city-council', 'Elysian City Council', 4),
    ];
    // Old page lists outgoing Mayor (Tom Mack), defeated Councilor (Pat Doyle),
    // Councilor who won Mayor (Sam Miller), and returning Councilor (Dana Reed) plus Carol Clark.
    const oldHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Tom Mack</td><td>Mayor</td></tr>
      <tr><td>Sam Miller</td><td>Council Member</td></tr>
      <tr><td>Pat Doyle</td><td>Council Member</td></tr>
      <tr><td>Dana Reed</td><td>Council Member</td></tr>
      <tr><td>Carol Clark</td><td>Council Member</td></tr>
    </table></main>`;
    const dec31Hash = 'a'.repeat(64);
    const jan6Hash = 'b'.repeat(64);

    const withoutResults = new Map<string, RecentOfficeTermStart>([
      ['mn-elysian-mayor', { electionDate: '2026-11-03', termStartsOn: '2027-01-04' }],
      ['mn-elysian-council', { electionDate: '2026-11-03', termStartsOn: '2027-01-04' }],
    ]);

    // On Jan 3 (before first Monday Jan 4), all five sitting names still pass.
    const jan3 = bodyFacts({
      bodies: [elysianBody],
      offices: elysianOffices,
      pages: new Map([
        [
          elysianUrl,
          {
            url: elysianUrl,
            html: oldHtml,
            checkedAt: '2027-01-03T06:00:00.000Z',
            contentSha256: dec31Hash,
            priorContentSha256: dec31Hash,
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-03',
      recentTermStarts: withoutResults,
    });
    expect(jan3.members).toHaveLength(5);

    // On Jan 4 with unchanged page and no official results: all 5 undated names are held.
    const jan4NoResults = bodyFacts({
      bodies: [elysianBody],
      offices: elysianOffices,
      pages: new Map([
        [
          elysianUrl,
          {
            url: elysianUrl,
            html: oldHtml,
            checkedAt: '2027-01-04T06:00:00.000Z',
            contentSha256: dec31Hash,
            priorContentSha256: dec31Hash,
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-04',
      recentTermStarts: withoutResults,
    });
    expect(jan4NoResults.members).toEqual([]);
    expect(jan4NoResults.listed).toHaveLength(5);

    // On Jan 4 with official certified results: Sam Miller won Mayor (not Council), Tom Mack and
    // Pat Doyle lost, Dana Reed won re-election to Council -> only Dana Reed passes on Council.
    const withResults = new Map<string, RecentOfficeTermStart>([
      [
        'mn-elysian-mayor',
        {
          electionDate: '2026-11-03',
          termStartsOn: '2027-01-04',
          certifiedWinners: ['Sam Miller'],
        },
      ],
      [
        'mn-elysian-council',
        {
          electionDate: '2026-11-03',
          termStartsOn: '2027-01-04',
          certifiedWinners: ['Dana Reed', 'Nina Ortiz'],
        },
      ],
    ]);
    const jan4WithResults = bodyFacts({
      bodies: [elysianBody],
      offices: elysianOffices,
      pages: new Map([
        [
          elysianUrl,
          {
            url: elysianUrl,
            html: oldHtml,
            checkedAt: '2027-01-04T06:00:00.000Z',
            contentSha256: dec31Hash,
            priorContentSha256: dec31Hash,
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-04',
      recentTermStarts: withResults,
    });
    expect(jan4WithResults.members.map((m) => [m.office_key, m.name])).toEqual([
      ['mn-elysian-council', 'Dana Reed'],
    ]);
    expect(jan4WithResults.listed.map((r) => [r.name, r.reason])).toEqual([
      ['Tom Mack', 'awaiting_page_update'],
      ['Sam Miller', 'awaiting_page_update'],
      ['Pat Doyle', 'awaiting_page_update'],
      ['Carol Clark', 'awaiting_page_update'],
    ]);

    // On Jan 6 after the page updates (new hash or lastChangedAt >= 2027-01-04), the updated page passes.
    const updatedHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Sam Miller</td><td>Mayor</td></tr>
      <tr><td>Dana Reed</td><td>Council Member</td></tr>
      <tr><td>Nina Ortiz</td><td>Council Member</td></tr>
      <tr><td>Carol Clark</td><td>Council Member</td></tr>
      <tr><td>Owen Park</td><td>Council Member</td></tr>
    </table></main>`;
    const jan6Updated = bodyFacts({
      bodies: [elysianBody],
      offices: elysianOffices,
      pages: new Map([
        [
          elysianUrl,
          {
            url: elysianUrl,
            html: updatedHtml,
            checkedAt: '2027-01-06T06:00:00.000Z',
            contentSha256: jan6Hash,
            priorContentSha256: dec31Hash,
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-06',
      recentTermStarts: withResults,
    });
    expect(jan6Updated.members).toHaveLength(5);
    expect(jan6Updated.listed).toEqual([]);
  });

  it('never holds a body that had no recent election, and keeps members whose printed term runs past handover', () => {
    const quietUnit = 'census:990901';
    const quietUrl = 'https://www.quiettown.example.gov/council';
    const quietBody = body(
      quietUnit,
      ['city-council'],
      'City Council',
      'https://www.quiettown.example.gov/',
      [{ url: quietUrl, role: 'members' }],
    );
    const quietOffice = office(
      'zz-quiet-council',
      quietUnit,
      'city-council',
      'Quiet City Council',
      3,
    );
    const quietHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Alice Adams</td><td>Council Member</td></tr>
      <tr><td>Bob Baker</td><td>Council Member</td></tr>
      <tr><td>Carol Clark</td><td>Council Member</td></tr>
    </table></main>`;

    // No entry in recentTermStarts -> guard never holds undated members on Jan 4.
    const noVote = bodyFacts({
      bodies: [quietBody],
      offices: [quietOffice],
      pages: new Map([
        [
          quietUrl,
          {
            url: quietUrl,
            html: quietHtml,
            checkedAt: '2027-01-04T06:00:00.000Z',
            contentSha256: 'c'.repeat(64),
            priorContentSha256: 'c'.repeat(64),
            priorCapturedAt: '2026-12-31T06:00:00.000Z',
          },
        ],
      ]),
      today: '2027-01-04',
      recentTermStarts: new Map(),
    });
    expect(noVote.members).toHaveLength(3);
    expect(noVote.listed).toEqual([]);

    // Mixed board on an office with a recent election: a printed term running past 2027-01-04 (2029)
    // stays seated even on an unchanged page, while undated or bare-2027 rows are held.
    expect(termRunsPastStart('2029', '2027-01-04')).toBe(true);
    expect(termRunsPastStart('2027-12', '2027-01-04')).toBe(true);
    expect(termRunsPastStart('2027', '2027-01-04')).toBe(false);
    expect(termRunsPastStart('2027-01-04', '2027-01-04')).toBe(false);
    expect(termRunsPastStart(null, '2027-01-04')).toBe(false);

    // Suffix conflict guard on certified winners (father vs son).
    expect(
      memberMatchesCertifiedWinner(
        {
          name: {
            full: 'Robert Cole Jr',
            first: 'Robert',
            middle: null,
            last: 'Cole',
            suffix: 'jr',
            nickname: null,
          },
        },
        ['Robert Cole Sr'],
      ),
    ).toBe(false);
    expect(
      memberMatchesCertifiedWinner(
        {
          name: {
            full: 'Robert Cole Jr',
            first: 'Robert',
            middle: null,
            last: 'Cole',
            suffix: 'jr',
            nickname: null,
          },
        },
        ['Robert Cole Jr.'],
      ),
    ).toBe(true);

    // Direct helper checks for lastChangedAt and checkedAt timing.
    const stalePage: StoredBodyPage = {
      url: quietUrl,
      html: quietHtml,
      checkedAt: '2027-01-05T06:00:00.000Z',
      lastChangedAt: '2026-12-10T06:00:00.000Z',
    };
    expect(pageChangedAfterTermStart(stalePage, '2027-01-04')).toBe(false);
    expect(
      pageChangedAfterTermStart(
        { ...stalePage, lastChangedAt: '2027-01-05T06:00:00.000Z' },
        '2027-01-04',
      ),
    ).toBe(true);
    expect(
      shouldHoldPostElectionPageMember({
        member: {
          name: {
            full: 'Alice Adams',
            first: 'Alice',
            middle: null,
            last: 'Adams',
            suffix: null,
            nickname: null,
          },
          termEnd: '2029',
        },
        page: stalePage,
        recentTermStart: { electionDate: '2026-11-03', termStartsOn: '2027-01-04' },
        today: '2027-01-05',
      }),
    ).toBe(false);

    // Michigan school boards require a post-January-meeting text change or a printed term past 2026,
    // even when no pre-handover baseline was captured yet.
    const miSchoolTermStart: RecentOfficeTermStart = {
      electionDate: '2026-11-03',
      termStartsOn: '2027-01-01',
      enforcedOn: '2027-01-01',
      changeAfter: '2027-01-11',
      requirePostMeetingChangeOrTerm: true,
    };
    const miMemberUndated = {
      name: {
        full: 'Morgan Linden',
        first: 'Morgan',
        middle: null,
        last: 'Linden',
        suffix: null,
        nickname: null,
      },
      termEnd: null,
    };
    // First-time read on Jan 12 with no change proof and no printed term -> HELD
    expect(
      shouldHoldPostElectionPageMember({
        member: miMemberUndated,
        page: { url: quietUrl, html: quietHtml, checkedAt: '2027-01-12T06:00:00.000Z' },
        recentTermStart: miSchoolTermStart,
        today: '2027-01-12',
      }),
    ).toBe(true);
    // Page changed before Jan 11 (e.g. Jan 3) -> still HELD until after the January meeting
    expect(
      shouldHoldPostElectionPageMember({
        member: miMemberUndated,
        page: {
          url: quietUrl,
          html: quietHtml,
          checkedAt: '2027-01-12T06:00:00.000Z',
          lastChangedAt: '2027-01-03T06:00:00.000Z',
        },
        recentTermStart: miSchoolTermStart,
        today: '2027-01-12',
      }),
    ).toBe(true);
    // Page changed on/after Jan 11 -> LOADS
    expect(
      shouldHoldPostElectionPageMember({
        member: miMemberUndated,
        page: {
          url: quietUrl,
          html: quietHtml,
          checkedAt: '2027-01-15T06:00:00.000Z',
          lastChangedAt: '2027-01-12T06:00:00.000Z',
        },
        recentTermStart: miSchoolTermStart,
        today: '2027-01-15',
      }),
    ).toBe(false);
    // Printed term past 2026 (e.g. 2028) -> LOADS even without a page change
    expect(
      shouldHoldPostElectionPageMember({
        member: { ...miMemberUndated, termEnd: '2028' },
        page: { url: quietUrl, html: quietHtml, checkedAt: '2027-01-12T06:00:00.000Z' },
        recentTermStart: miSchoolTermStart,
        today: '2027-01-12',
      }),
    ).toBe(false);
  });

  it('wires priorIndex snapshots through readBodyPages so unchanged vs changed pages flow into bodyFacts', async () => {
    const { ctx, bucket } = harness({}, new Date('2027-01-05T00:00:00.000Z'));
    const htmlOld =
      '<main><h1>City Council</h1><table><tr><th>Name</th><th>Title</th></tr><tr><td>Alice Adams</td><td>Council Member</td></tr></table></main>';
    const htmlNew =
      '<main><h1>City Council</h1><table><tr><th>Name</th><th>Title</th></tr><tr><td>Bob Baker</td><td>Council Member</td></tr></table></main>';
    const shaOld = await cacheRaw(bucket, htmlOld, 'html');
    const shaNew = await cacheRaw(bucket, htmlNew, 'html');

    const priorRow: PageIndexRow = {
      url: TOWN_HOME,
      host: 'www.fixturetown.example.gov',
      jurisdiction_key: TOWN,
      kind: 'html',
      status: 200,
      etag: null,
      last_modified: null,
      raw_sha256: shaOld,
      text_sha256: shaOld,
      fetched_at: '2026-12-31T06:00:00.000Z',
      checked_at: '2026-12-31T06:00:00.000Z',
      selected: true,
      reason: 'body',
    };
    const priorIndex = new Map<string, PageIndexRow>([[TOWN_HOME, priorRow]]);

    // Case 1: current index on Jan 5 has the exact same hash as Dec 31 -> unchanged -> held.
    await writePageIndex(bucket, 'MN', [
      {
        ...priorRow,
        fetched_at: '2027-01-05T06:00:00.000Z',
        checked_at: '2027-01-05T06:00:00.000Z',
      },
    ]);
    const unchangedPages = await readBodyPages(ctx, 'MN', [TOWN_BODY], { priorIndex });
    const termStarts = new Map<string, RecentOfficeTermStart>([
      ['zz-town-council', { electionDate: '2026-11-03', termStartsOn: '2027-01-04' }],
    ]);
    const heldOut = bodyFacts({
      bodies: [TOWN_BODY],
      offices: OFFICES,
      pages: unchangedPages,
      today: '2027-01-05',
      recentTermStarts: termStarts,
    });
    expect(heldOut.members).toEqual([]);
    expect(heldOut.listed.map((r) => r.reason)).toEqual(['awaiting_page_update']);

    // Case 2: current index on Jan 5 has a new hash -> changed -> new member seated.
    await writePageIndex(bucket, 'MN', [
      {
        ...priorRow,
        raw_sha256: shaNew,
        text_sha256: shaNew,
        fetched_at: '2027-01-05T06:00:00.000Z',
        checked_at: '2027-01-05T06:00:00.000Z',
      },
    ]);
    const changedPages = await readBodyPages(ctx, 'MN', [TOWN_BODY], { priorIndex });
    const updatedOut = bodyFacts({
      bodies: [TOWN_BODY],
      offices: OFFICES,
      pages: changedPages,
      today: '2027-01-05',
      recentTermStarts: termStarts,
    });
    expect(updatedOut.members.map((m) => m.name)).toEqual(['Bob Baker']);
  });

  it('keeps December-start boards and newly crawled pages when no pre-term-start baseline copy exists', () => {
    const caUnit = 'census:060401';
    const caUrl = 'https://www.pacificcity.example.gov/council';
    const caBody = body(
      caUnit,
      ['city-council'],
      'City Council',
      'https://www.pacificcity.example.gov/',
      [{ url: caUrl, role: 'members' }],
    );
    const caOffice = office(
      'ca-pacific-council',
      caUnit,
      'city-council',
      'Pacific City Council',
      5,
    );
    const caHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Alice Alvarez</td><td>Council Member</td></tr>
      <tr><td>Brian Brooks</td><td>Council Member</td></tr>
      <tr><td>Carla Chen</td><td>Council Member</td></tr>
      <tr><td>David Diaz</td><td>Council Member</td></tr>
      <tr><td>Elena Evans</td><td>Council Member</td></tr>
    </table></main>`;
    const decStarts = new Map<string, RecentOfficeTermStart>([
      ['ca-pacific-council', { electionDate: '2026-11-03', termStartsOn: '2026-12-14' }],
    ]);

    // Case 1: Page updated/checked on Dec 16 (after Dec 14 term start) with NO prior copy at all -> keep all 5.
    const noPriorPage: StoredBodyPage = {
      url: caUrl,
      html: caHtml,
      checkedAt: '2026-12-16T06:00:00.000Z',
    };
    expect(hasPreTermStartBaseline(noPriorPage, '2026-12-14')).toBe(false);
    const dec27NoPrior = bodyFacts({
      bodies: [caBody],
      offices: [caOffice],
      pages: new Map([[caUrl, noPriorPage]]),
      today: '2026-12-27',
      recentTermStarts: decStarts,
    });
    expect(dec27NoPrior.members).toHaveLength(5);
    expect(dec27NoPrior.listed).toEqual([]);

    // Case 2: Only snapshot available was captured AFTER Dec 14 (e.g. Dec 26) -> NOT a pre-term baseline -> keep all 5.
    const sameHash = 'd'.repeat(64);
    const postStartPriorPage: StoredBodyPage = {
      url: caUrl,
      html: caHtml,
      checkedAt: '2027-01-05T06:00:00.000Z',
      contentSha256: sameHash,
      priorContentSha256: sameHash,
      priorCapturedAt: '2026-12-26T06:00:00.000Z',
    };
    expect(hasPreTermStartBaseline(postStartPriorPage, '2026-12-14')).toBe(false);
    const jan5PostStartPrior = bodyFacts({
      bodies: [caBody],
      offices: [caOffice],
      pages: new Map([[caUrl, postStartPriorPage]]),
      today: '2027-01-05',
      recentTermStarts: decStarts,
    });
    expect(jan5PostStartPrior.members).toHaveLength(5);
    expect(jan5PostStartPrior.listed).toEqual([]);

    // Case 3: Page first crawled in January (checkedAt Jan 5, no Dec baseline) -> keep all 5.
    const janStarts = new Map<string, RecentOfficeTermStart>([
      ['ca-pacific-council', { electionDate: '2026-11-03', termStartsOn: '2027-01-01' }],
    ]);
    const janFirstCrawl = bodyFacts({
      bodies: [caBody],
      offices: [caOffice],
      pages: new Map([
        [caUrl, { url: caUrl, html: caHtml, checkedAt: '2027-01-05T06:00:00.000Z' }],
      ]),
      today: '2027-01-05',
      recentTermStarts: janStarts,
    });
    expect(janFirstCrawl.members).toHaveLength(5);
    expect(janFirstCrawl.listed).toEqual([]);

    // Case 4: Page itself was last crawled BEFORE Dec 14 (Dec 10) -> provably pre-term copy -> hold.
    const stalePreTermPage: StoredBodyPage = {
      url: caUrl,
      html: caHtml,
      checkedAt: '2026-12-10T06:00:00.000Z',
    };
    expect(hasPreTermStartBaseline(stalePreTermPage, '2026-12-14')).toBe(true);
    const dec27StaleCrawl = bodyFacts({
      bodies: [caBody],
      offices: [caOffice],
      pages: new Map([[caUrl, stalePreTermPage]]),
      today: '2026-12-27',
      recentTermStarts: decStarts,
    });
    expect(dec27StaleCrawl.members).toEqual([]);
    expect(dec27StaleCrawl.listed).toHaveLength(5);
  });

  it('keeps non-losing incumbents on a partial-turnover council of 5 when they plus certified winners fit within 5 seats', () => {
    const unit = 'census:270505';
    const url = 'https://www.staggerville.example.gov/council';
    const councilBody = body(
      unit,
      ['city-council'],
      'City Council',
      'https://www.staggerville.example.gov/',
      [{ url, role: 'members' }],
    );
    const councilOffice = office(
      'mn-staggerville-council',
      unit,
      'city-council',
      'Staggerville City Council',
      5,
    );
    const unchangedHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Alice Adams</td><td>Council Member</td></tr>
      <tr><td>Bob Baker</td><td>Council Member</td></tr>
      <tr><td>Carol Clark</td><td>Council Member</td></tr>
      <tr><td>Dave Davis</td><td>Council Member</td></tr>
      <tr><td>Eve Evans</td><td>Council Member</td></tr>
    </table></main>`;
    const hash = 'e'.repeat(64);
    const unchangedPage: StoredBodyPage = {
      url,
      html: unchangedHtml,
      checkedAt: '2027-01-05T06:00:00.000Z',
      contentSha256: hash,
      priorContentSha256: hash,
      priorCapturedAt: '2026-12-31T06:00:00.000Z',
    };

    // 2 of 5 seats up in Nov: Dave Davis & Eve Evans lost; Frank Foster & Grace Green won.
    // Non-losing sitting incumbents (3) + certified winners (2) = 5 <= 5 seats -> keep the 3 non-losers, hold the 2 losers.
    const twoLostStarts = new Map<string, RecentOfficeTermStart>([
      [
        'mn-staggerville-council',
        {
          electionDate: '2026-11-03',
          termStartsOn: '2027-01-04',
          certifiedWinners: ['Frank Foster', 'Grace Green'],
          certifiedLosers: ['Dave Davis', 'Eve Evans'],
        },
      ],
    ]);
    const twoLostOut = bodyFacts({
      bodies: [councilBody],
      offices: [councilOffice],
      pages: new Map([[url, unchangedPage]]),
      today: '2027-01-05',
      recentTermStarts: twoLostStarts,
    });
    expect(twoLostOut.members.map((m) => m.name)).toEqual([
      'Alice Adams',
      'Bob Baker',
      'Carol Clark',
    ]);
    expect(twoLostOut.listed.map((r) => [r.name, r.reason])).toEqual([
      ['Dave Davis', 'awaiting_page_update'],
      ['Eve Evans', 'awaiting_page_update'],
    ]);

    // 1 returning winner (Dave) + 1 new winner (Frank), 1 loser (Eve) -> 4 non-losing + 1 new = 5 <= 5 -> keep 4, hold Eve.
    const oneReelectedStarts = new Map<string, RecentOfficeTermStart>([
      [
        'mn-staggerville-council',
        {
          electionDate: '2026-11-03',
          termStartsOn: '2027-01-04',
          certifiedWinners: ['Dave Davis', 'Frank Foster'],
          certifiedLosers: ['Eve Evans'],
        },
      ],
    ]);
    const oneReelectedOut = bodyFacts({
      bodies: [councilBody],
      offices: [councilOffice],
      pages: new Map([[url, unchangedPage]]),
      today: '2027-01-05',
      recentTermStarts: oneReelectedStarts,
    });
    expect(oneReelectedOut.members.map((m) => m.name)).toEqual([
      'Alice Adams',
      'Bob Baker',
      'Carol Clark',
      'Dave Davis',
    ]);
    expect(oneReelectedOut.listed.map((r) => [r.name, r.reason])).toEqual([
      ['Eve Evans', 'awaiting_page_update'],
    ]);

    // When an incumbent retired (not in certifiedLosers), 4 non-losing + 2 new winners = 6 > 5 -> cannot distinguish
    // who retired, so undated non-winner members stay held.
    const retiredStarts = new Map<string, RecentOfficeTermStart>([
      [
        'mn-staggerville-council',
        {
          electionDate: '2026-11-03',
          termStartsOn: '2027-01-04',
          certifiedWinners: ['Frank Foster', 'Grace Green'],
          certifiedLosers: ['Dave Davis'],
        },
      ],
    ]);
    expect(
      canKeepNonLosingIncumbents({
        members: ['Alice Adams', 'Bob Baker', 'Carol Clark', 'Dave Davis', 'Eve Evans'].map(
          (full) => {
            const [first = '', last = ''] = full.split(' ');
            return {
              name: { full, first, middle: null, last, suffix: null, nickname: null },
              termEnd: null,
            };
          },
        ),
        recentTermStart: retiredStarts.get('mn-staggerville-council'),
        seats: 5,
      }),
    ).toBe(false);
    const retiredOut = bodyFacts({
      bodies: [councilBody],
      offices: [councilOffice],
      pages: new Map([[url, unchangedPage]]),
      today: '2027-01-05',
      recentTermStarts: retiredStarts,
    });
    expect(retiredOut.members).toEqual([]);
    expect(retiredOut.listed).toHaveLength(5);
  });

  it('strips the unit name before extracting seat labels without breaking divided boards', () => {
    expect(
      stripUnitNameFromTitle(
        'Village Community Development District No. 11 Board of Supervisors',
        'Village Community Development District No. 11',
      ),
    ).toBe('Board of Supervisors');

    // Numbered CDD and special-district names no longer invent a false seat label (`District 11`).
    const cdd11 = bodyOfficeOf(
      {
        slug: 'fl-village-cdd-11-board',
        jurisdiction_key: 'census:999011',
        office_type_id: 'special-district-other',
        seats: 5,
        title: 'Village Community Development District No. 11 Board of Supervisors',
        district_key: 'special:fl:village-cdd-11',
      },
      'Village Community Development District No. 11',
    );
    expect(
      officeSeatLabel(
        'Village Community Development District No. 11 Board of Supervisors',
        'special:fl:village-cdd-11',
        'Village Community Development District No. 11',
      ),
    ).toBeNull();
    expect(cdd11.jurisdictionDistrictLabel).toBe(true);
    expect(placeMember({ role: 'member', seat: null }, [cdd11], [cdd11])).toEqual({
      slug: 'fl-village-cdd-11-board',
      seat: null,
    });
    expect(placeMember({ role: 'member', seat: 'Seat 1' }, [cdd11], [cdd11])).toEqual({
      slug: 'fl-village-cdd-11-board',
      seat: 'Seat 1',
    });

    // Water supply, watershed, special road, and sanitary districts also strip cleanly.
    for (const [unitName, title] of [
      ['Cedar Creek Water Supply District No. 4', 'Cedar Creek Water Supply District No. 4 Board'],
      ['Little River Watershed District 2', 'Little River Watershed District 2 Board of Managers'],
      [
        'Oak Ridge Special Road District No. 7',
        'Oak Ridge Special Road District No. 7 Commissioners',
      ],
      [
        'North Shore Sanitary District No. 3',
        'North Shore Sanitary District No. 3 Board of Trustees',
      ],
    ] as const) {
      expect(officeSeatLabel(title, 'all', unitName), unitName).toBeNull();
      expect(officeSeatLabel(title, 'all'), `${unitName} (fallback)`).toBeNull();
    }

    // Trailing jurisdiction school-district name after a comma never becomes a named seat label.
    const autauga = bodyOfficeOf(
      {
        slug: 'al-autauga-boe',
        jurisdiction_key: 'census:999012',
        office_type_id: 'school-board',
        seats: 5,
        title: 'County Board of Education, Autauga County School District',
        district_key: 'tiger:unsd:0100001',
      },
      'Autauga County School District',
    );
    expect(
      namedSeatLabel(
        'County Board of Education, Autauga County School District',
        'school-board',
        'Autauga County School District',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel('County Board of Education, Autauga County School District', 'school-board'),
    ).toBeNull();
    expect(autauga.label).toBeNull();
    expect(placeMember({ role: 'member', seat: null }, [autauga], [autauga])).toEqual({
      slug: 'al-autauga-boe',
      seat: null,
    });

    // Divided boards in Arizona and Washington whose unit names carry a number preserve their
    // true district labels instead of taking the number in the unit name.
    const azDivided = [1, 2, 3, 4, 5].map((n) =>
      bodyOfficeOf(
        {
          slug: `az-maricopa-health-d${String(n)}`,
          jurisdiction_key: 'census:999013',
          office_type_id: 'hospital-district-board',
          seats: 1,
          title: `Maricopa County Special Health Care District No. 1 Board of Directors, District ${String(n)}`,
          district_key: `parent_fallback:census:999013:district-${String(n)}`,
        },
        'Maricopa County Special Health Care District No. 1',
      ),
    );
    expect(azDivided.map((o) => [o.label, o.jurisdictionDistrictLabel])).toEqual([
      ['District 1', undefined],
      ['District 2', undefined],
      ['District 3', undefined],
      ['District 4', undefined],
      ['District 5', undefined],
    ]);
    expect(placeMember({ role: 'member', seat: 'District 3' }, azDivided, azDivided)).toEqual({
      slug: 'az-maricopa-health-d3',
      seat: 'District 3',
    });

    const waDivided = [1, 2, 3].map((n) =>
      bodyOfficeOf(
        {
          slug: `wa-king-water-90-d${String(n)}`,
          jurisdiction_key: 'census:999014',
          office_type_id: 'water-district-board',
          seats: 1,
          title: `King County Water District No. 90 Board of Commissioners, Commissioner District ${String(n)}`,
          district_key: `parent_fallback:census:999014:district-${String(n)}`,
        },
        'King County Water District No. 90',
      ),
    );
    expect(waDivided.map((o) => [o.label, o.jurisdictionDistrictLabel])).toEqual([
      ['District 1', undefined],
      ['District 2', undefined],
      ['District 3', undefined],
    ]);
    expect(
      placeMember({ role: 'member', seat: 'Commissioner District 2' }, waDivided, waDivided),
    ).toEqual({
      slug: 'wa-king-water-90-d2',
      seat: 'Commissioner District 2',
    });
  });

  it('strips trailing election/term labels and glued titles from member names, and holds direction + unit-name placeholders', () => {
    expect(cleanBodyMemberName('Jane Sample Elected')).toBe('Jane Sample');
    expect(cleanBodyMemberName('John Sample Appointed')).toBe('John Sample');
    expect(cleanBodyMemberName('Alex Sample Term ends 2027')).toBe('Alex Sample');
    expect(cleanBodyMemberName('Dana SampleMayor')).toBe('Dana Sample');
    expect(cleanBodyMemberName('Morgan SampleBoard Member')).toBe('Morgan Sample');
    expect(cleanBodyMemberName('Pat SampleCouncilmember')).toBe('Pat Sample');
    expect(cleanBodyMemberName('Riley SampleTrustee')).toBe('Riley Sample');
    // Real mixed-case surnames without a trailing title are preserved untouched.
    expect(cleanBodyMemberName('Avery McDonald')).toBe('Avery McDonald');
    expect(cleanBodyMemberName('Casey DeVries')).toBe('Casey DeVries');

    // Direction + distinctive unit-name place names are held rather than treated as people.
    expect(isUnitDirectionPlaceName('North Kitsap', ['Kitsap County'])).toBe(true);
    expect(isUnitDirectionPlaceName('South Kitsap', ['Kitsap County Board of Commissioners'])).toBe(
      true,
    );
    expect(isUnitDirectionPlaceName('Central Kitsap', ['Kitsap County'])).toBe(true);
    expect(isUnitDirectionPlaceName('North Sample', ['Different County'])).toBe(false);
    expect(isUnitDirectionPlaceName('North West', ['North County'])).toBe(false);
    expect(isUnitDirectionPlaceName('Avery Kitsap', ['Kitsap County'])).toBe(false);

    // End-to-end check through bodyFacts: cleaned member names are placed; direction+unit names are held.
    const kitsapUnit = 'census:530350';
    const kitsapUrl = 'https://www.kitsap-fixture.example.gov/board';
    const kitsapBody = body(
      kitsapUnit,
      ['county-commission'],
      'Kitsap County Board',
      'https://www.kitsap-fixture.example.gov/',
      [{ url: kitsapUrl, role: 'members' }],
    );
    const kitsapOffice = office(
      'wa-kitsap-fixture-board',
      kitsapUnit,
      'county-commission',
      'Kitsap County Board of Commissioners',
      5,
    );
    const kitsapPage = stored(
      kitsapUrl,
      `<main><h1>Kitsap County Board</h1><table>
        <tr><th>Name</th><th>Title</th></tr>
        <tr><td>North Kitsap</td><td>Commissioner</td></tr>
        <tr><td>South Kitsap</td><td>Commissioner</td></tr>
        <tr><td>Central Kitsap</td><td>Commissioner</td></tr>
        <tr><td>Jordan SampleCommissioner</td><td>Commissioner</td></tr>
        <tr><td>Taylor Sample Elected</td><td>Commissioner</td></tr>
      </table></main>`,
    );
    const kitsapOut = bodyFacts({
      bodies: [kitsapBody],
      offices: [kitsapOffice],
      pages: new Map([[kitsapUrl, kitsapPage]]),
      today: TODAY,
    });
    expect(kitsapOut.members.map((m) => m.name)).toEqual(['Jordan Sample', 'Taylor Sample']);
    expect(kitsapOut.counts['members_place_name_held']).toBe(3);
  });

  it('copies official own-site contact_url from stored home pages where empty while keeping bodies.ts first and excluding judges and prosecutors', () => {
    const bigUnit = 'census:510901';
    const smallUnit = 'census:510902';
    const bigSite = 'https://www.bigcity.example.gov/';
    const smallSite = 'https://www.smalltown.example.gov/';

    const offices: BodyOffice[] = [
      office('va-bigcity-council', bigUnit, 'city-council', 'Big City Council', 5),
      office('va-bigcity-mayor', bigUnit, 'mayor', 'Big City Mayor', 1),
      office('va-bigcity-judge', bigUnit, 'trial-judge', 'Big City Circuit Judge', 1),
      office('va-bigcity-da', bigUnit, 'district-attorney', "Big City Commonwealth's Attorney", 1),
      office('va-smalltown-council', smallUnit, 'city-council', 'Small Town Council', 5),
    ];

    const pages = new Map<string, StoredBodyPage>([
      [
        bigSite,
        stored(
          bigSite,
          `<!doctype html><html><head><title>City of Big City</title></head><body>
            <a href="/contact-us">Contact Us</a>
            <a href="/police/contact">Police Contact</a>
            <a href="/contact?tab=1">Query Contact</a>
          </body></html>`,
        ),
      ],
      [
        smallSite,
        stored(
          smallSite,
          `<!doctype html><html><head><title>Town of Small Town</title></head><body>
            <a href="/contact">Contact Us</a>
          </body></html>`,
        ),
      ],
    ]);

    const out = unitHomePageContactFacts({
      jurisdictions: [
        {
          source_key: smallUnit,
          name: 'Small Town town',
          state: 'VA',
          kind: 'city',
          website: smallSite,
          population: 2_500,
          census_active: true,
        },
        {
          source_key: bigUnit,
          name: 'Big City city',
          state: 'VA',
          kind: 'city',
          website: bigSite,
          population: 300_000,
          census_active: true,
        },
      ],
      offices,
      pages,
      // Council already got a contact_url from bodies.ts -> must stay untouched.
      existingContactSlugs: new Set(['va-bigcity-council']),
    });

    // Big City (larger population) is processed first; only Mayor (not already-filled Council, not Judge, not DA)
    // and Small Town Council receive homepage contact_url facts.
    expect(out.facts.map((f) => [f.key, f.field, f.value])).toEqual([
      ['va-bigcity-mayor', 'contact_url', 'https://www.bigcity.example.gov/contact-us'],
      ['va-smalltown-council', 'contact_url', 'https://www.smalltown.example.gov/contact'],
    ]);
    expect(out.facts.some((f) => f.key === 'va-bigcity-council')).toBe(false);
    expect(out.facts.some((f) => f.key === 'va-bigcity-judge')).toBe(false);
    expect(out.facts.some((f) => f.key === 'va-bigcity-da')).toBe(false);
  });
});

describe('unit-name seat labels, single-seat executive township guards, and same-page suffixes', () => {
  it('ignores trailing unit names after commas in namedSeatLabel while keeping real named seats', () => {
    // CT/AL/RI school boards, NH village/water/fire precincts, and DE park districts.
    expect(
      namedSeatLabel(
        'Board of Education, Andover School District',
        'school-board',
        'Andover School District',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel('Board of Education, Andover School District', 'school-board'),
    ).toBeNull();
    expect(
      namedSeatLabel(
        'County Board of Education, Autauga County School District',
        'school-board',
        'Autauga County School District',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel(
        'School Committee, Barrington School District',
        'school-board',
        'Barrington School District',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel(
        'Commissioner, Andover Village District',
        'water-district-board',
        'Andover Village District',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel(
        'Commissioner, Center Conway Fire Precinct',
        'fire-district-board',
        'Center Conway Fire Precinct',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel(
        'Clerk, New Hampton Village Precinct',
        'special-district-other',
        'New Hampton Village Precinct',
      ),
    ).toBeNull();
    expect(
      namedSeatLabel(
        'Park commissioner, Delaware City Community Park District',
        'special-district-other',
        'Delaware City Community Park District',
      ),
    ).toBeNull();
    // Arbitrary unit name without a standard district suffix is also rejected when unitName matches.
    expect(
      namedSeatLabel(
        'Board of Trustees, Oakridge Precinct',
        'special-district-other',
        'Oakridge Precinct',
      ),
    ).toBeNull();

    // Real named district and residency seats stay intact.
    expect(
      namedSeatLabel(
        'Fixture County Public Schools Board, Braddock District',
        'school-board',
        'Fixture County Public Schools',
      ),
    ).toBe('Braddock District');
    expect(
      namedSeatLabel(
        'Fixture County Council Member, Makawao-Haiku-Paia Residency Seat',
        'county-commission',
        'Fixture County',
      ),
    ).toBe('Makawao-Haiku-Paia Residency Seat');

    // bodyOfficeOf places a CT school board member with seat: null onto the board.
    const ctBoard = bodyOfficeOf({
      slug: 'ct-andover-board-of-education',
      jurisdiction_key: 'census:090901',
      office_type_id: 'school-board',
      seats: 7,
      title: 'Board of Education, Andover School District',
      district_key: 'tiger:elsd:0900090',
      unit_name: 'Andover School District',
    });
    expect(ctBoard.label).toBeNull();
    expect(placeMember({ role: 'member', seat: null }, [ctBoard], [ctBoard])).toEqual({
      slug: ctBoard.slug,
      seat: null,
    });
  });

  it('requires a matching executive title when the only township-board office is a 1-seat First Selectman or Supervisor', () => {
    const firstSelect = office(
      'ct-fixture-first-selectman',
      TOWN,
      'township-board',
      'First selectman, Fixture town',
      1,
    );
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'First Selectman' },
        [firstSelect],
        [firstSelect],
      ),
    ).toEqual({ slug: firstSelect.slug, seat: null });
    expect(
      placeMember({ role: 'member', seat: null, title: 'Selectman' }, [firstSelect], [firstSelect]),
    ).toEqual({ listed: 'no_office' });
    expect(
      placeMember({ role: 'member', seat: null, title: 'Clerk' }, [firstSelect], [firstSelect]),
    ).toEqual({ listed: 'no_office' });
    expect(
      placeMember({ role: 'member', seat: null, title: null }, [firstSelect], [firstSelect]),
    ).toEqual({ listed: 'no_office' });

    const supervisor = office(
      'mi-fixture-supervisor',
      TOWN,
      'township-board',
      'Fixture Township Supervisor',
      1,
    );
    expect(
      placeMember({ role: 'member', seat: null, title: 'Supervisor' }, [supervisor], [supervisor]),
    ).toEqual({ slug: supervisor.slug, seat: null });
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'Super./Treas.' },
        [supervisor],
        [supervisor],
      ),
    ).toEqual({ slug: supervisor.slug, seat: null });
    expect(
      placeMember({ role: 'member', seat: null, title: 'Trustee' }, [supervisor], [supervisor]),
    ).toEqual({ listed: 'no_office' });
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'Deputy Supervisor' },
        [supervisor],
        [supervisor],
      ),
    ).toEqual({ listed: 'no_office' });

    // Multi-seat town boards and unsized placeholder boards keep accepting plain members.
    const boardOfThree = office(
      'me-fixture-select-board',
      TOWN,
      'township-board',
      'Fixture Select Board',
      3,
    );
    expect(
      placeMember({ role: 'member', seat: null, title: null }, [boardOfThree], [boardOfThree]),
    ).toEqual({ slug: boardOfThree.slug, seat: null });

    const unsizedStub: BodyOffice = {
      ...office('wi-fixture-town-board', TOWN, 'township-board', 'Fixture Town Supervisor', 1),
      placeholder: true,
    };
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'Board Member' },
        [unsizedStub],
        [unsizedStub],
      ),
    ).toEqual({ slug: unsizedStub.slug, seat: null });
  });

  it('keeps father and son with distinct generational suffixes on the same body page', () => {
    const sbUnit = 'census:230901';
    const sbUrl = 'https://www.fixtureberwick.example.gov/select-board';
    const sbBody = body(
      sbUnit,
      ['township-board'],
      'Select Board',
      'https://www.fixtureberwick.example.gov/',
      [{ url: sbUrl, role: 'members' }],
    );
    const sbOffice = office('me-fixture-select-board', sbUnit, 'township-board', 'Select Board', 5);
    const html = `<main><h1>Select Board</h1><table>
      <tr><th>Name</th><th>Title</th></tr>
      <tr><td>Arthur Lane</td><td>Selectman</td></tr>
      <tr><td>Arthur Lane Jr.</td><td>Selectman</td></tr>
      <tr><td>Clara Benton</td><td>Selectman</td></tr>
      <tr><td>David Harper</td><td>Selectman</td></tr>
      <tr><td>Fiona Reyes</td><td>Selectman</td></tr>
    </table></main>`;
    const out = bodyFacts({
      bodies: [sbBody],
      offices: [sbOffice],
      pages: new Map([[sbUrl, { url: sbUrl, html, checkedAt: CHECKED }]]),
      today: TODAY,
    });
    expect(out.members.map((m) => m.name).sort()).toEqual([
      'Arthur Lane',
      'Arthur Lane Jr.',
      'Clara Benton',
      'David Harper',
      'Fiona Reyes',
    ]);
  });

  it('classifies members under the 4-proof currency rule and ignores footer copyright years', () => {
    // 1. Explicit future term end -> current / future_term_end
    expect(
      classifyMemberCurrency({
        memberName: 'Alice Sample',
        termEnd: '2028-12-31',
        termQuote: 'Term expires December 31, 2028',
        today: '2026-12-30',
        checkedAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toEqual({
      currency_status: 'current',
      currency_proof: 'future_term_end',
      seen_on: null,
    });

    // Footer copyright year must NEVER count as future_term_end or election_year_match.
    expect(
      classifyMemberCurrency({
        memberName: 'Alice Sample',
        termEnd: '2027',
        termQuote: 'Copyright © 2027 Sample City. All rights reserved.',
        memberQuote: 'Alice Sample — Copyright 2026 Sample City',
        lastRegularElectionYear: 2026,
        today: '2026-12-30',
        checkedAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toEqual({
      currency_status: 'seen_on_day',
      currency_proof: null,
      seen_on: '2026-12-29',
    });

    // 2. Explicit election year match -> current / election_year_match
    expect(
      classifyMemberCurrency({
        memberName: 'Bob Sample',
        termEnd: null,
        memberQuote: 'Bob Sample, Elected November 2026',
        lastRegularElectionYear: 2026,
        today: '2026-12-30',
        checkedAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toEqual({
      currency_status: 'current',
      currency_proof: 'election_year_match',
      seen_on: null,
    });

    // 3. Recent meeting minutes within 60 days -> current / recent_minutes_60d (61 days fails)
    expect(
      classifyMemberCurrency({
        memberName: 'Carol Sample',
        termEnd: null,
        latestMinutesDate: '2026-11-01',
        today: '2026-12-30',
        checkedAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toEqual({
      currency_status: 'current',
      currency_proof: 'recent_minutes_60d',
      seen_on: null,
    });
    expect(
      classifyMemberCurrency({
        memberName: 'Carol Sample',
        termEnd: null,
        latestMinutesDate: '2026-10-30',
        today: '2026-12-30',
        checkedAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toEqual({
      currency_status: 'seen_on_day',
      currency_proof: null,
      seen_on: '2026-12-29',
    });

    // 4. Certified result or state official list match -> current / certified_or_state_list
    expect(
      classifyMemberCurrency({
        memberName: 'David Sample',
        termEnd: null,
        certifiedOrStateListNames: ['Sample, David'],
        today: '2026-12-30',
        checkedAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toEqual({
      currency_status: 'current',
      currency_proof: 'certified_or_state_list',
      seen_on: null,
    });

    // Individual-member expiry keeps other members intact while tagging currency fields in bodyFacts.
    const sbUnit = 'census:230902';
    const sbUrl = 'https://www.fixturehamlet.example.gov/council';
    const sbBody = body(
      sbUnit,
      ['city-council'],
      'City Council',
      'https://www.fixturehamlet.example.gov/',
      [{ url: sbUrl, role: 'members' }],
    );
    const sbOffice = office('zz-hamlet-council', sbUnit, 'city-council', 'City Council', 3);
    const html = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th><th>Term Expires</th></tr>
      <tr><td>Elena Brooks</td><td>Council Member</td><td>2025-12-31</td></tr>
      <tr><td>Frank Mercer</td><td>Council Member</td><td>2028-12-31</td></tr>
      <tr><td>Grace Nolan</td><td>Council Member</td><td></td></tr>
    </table></main>`;
    const out = bodyFacts({
      bodies: [sbBody],
      offices: [sbOffice],
      pages: new Map([[sbUrl, { url: sbUrl, html, checkedAt: CHECKED }]]),
      today: TODAY,
    });
    // Elena Brooks expired (2025-12-31 < 2026-12-14), Frank Mercer is current (future_term_end), Grace Nolan is seen_on_day.
    expect(
      out.members.map((m) => [m.name, m.currency_status, m.currency_proof, m.seen_on]),
    ).toEqual([
      ['Frank Mercer', 'current', 'future_term_end', null],
      ['Grace Nolan', 'seen_on_day', null, '2026-12-13'],
    ]);
  });

  it('strips ASCII control characters from scraped member titles and quotes without throwing', () => {
    const ccUnit = 'census:230903';
    const ccUrl = 'https://www.fixturecove.example.gov/council';
    const ccBody = body(
      ccUnit,
      ['city-council'],
      'City Council',
      'https://www.fixturecove.example.gov/',
      [{ url: ccUrl, role: 'members' }],
    );
    const ccOffice = office('zz-cove-council', ccUnit, 'city-council', 'City Council', 3);
    const html = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Title</th><th>Term Expires</th></tr>
      <tr><td>Hannah Vance</td><td>Council Member\x0b</td><td>2028-12-31</td></tr>
      <tr><td>Isaac Reed</td><td>Council Member\x07\x1b</td><td>2028-12-31</td></tr>
    </table></main>`;
    const out = bodyFacts({
      bodies: [ccBody],
      offices: [ccOffice],
      pages: new Map([[ccUrl, { url: ccUrl, html, checkedAt: CHECKED }]]),
      today: TODAY,
    });
    expect(out.members.map((m) => [m.name, m.title])).toEqual([
      ['Hannah Vance', 'Council Member'],
      ['Isaac Reed', 'Council Member'],
    ]);
    for (const row of out.members) expect(BodyMemberRowSchema.parse(row)).toEqual(row);
    for (const row of out.listed) expect(ListedMemberRowSchema.parse(row)).toEqual(row);
  });
});
