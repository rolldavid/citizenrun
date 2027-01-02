import { describe, expect, it } from 'vitest';
import type { GoverningBodyPage, GoverningBodyRow } from '../../crawl/registry-schema.ts';
import { bodyMemberHoldings, mergeRosterHolders } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import { bodyFacts } from './bodies.ts';
import type { BodyOffice, StoredBodyPage } from './bodies.ts';
import {
  containsContactPii,
  extractVerifiedPageRouterMembers,
  inferRouterUnitKind,
  isMenuOrNavigationText,
  isOfficialSameHostUrl,
  stripContactPiiFromQuote,
} from './page-router-seating.ts';

const CHECKED_AT = '2027-01-02T12:00:00.000Z';
const TODAY = '2027-01-02';

function makeBody(overrides: Partial<GoverningBodyRow> = {}): GoverningBodyRow {
  return {
    unit_key: 'census:900101',
    office_type_ids: ['city-council'],
    name: 'Cedar Creek City Council',
    site: 'https://www.cedarcreek.gov/',
    platform: 'other',
    pages: [
      { url: 'https://www.cedarcreek.gov/', page_kind: 'site', role: 'home' },
      { url: 'https://www.cedarcreek.gov/council', page_kind: 'roster', role: 'members' },
    ],
    found_via: 'unit_website',
    read_on: TODAY,
    terms: { url: null, read_on: TODAY, decision: 'no_terms_found' },
    ...overrides,
  };
}

function makeOffice(overrides: Partial<BodyOffice> = {}): BodyOffice {
  return {
    slug: 'oh-cedar-creek-city-council',
    jurisdictionKey: 'census:900101',
    officeTypeId: 'city-council',
    title: 'Cedar Creek City Council',
    label: null,
    seats: 5,
    ...overrides,
  };
}

function pairPages(
  body: GoverningBodyRow,
  byUrl: ReadonlyMap<string, StoredBodyPage>,
): readonly { readonly page: GoverningBodyPage; readonly stored: StoredBodyPage }[] {
  return body.pages
    .map((page) => {
      const stored = byUrl.get(page.url);
      return stored === undefined ? null : { page, stored };
    })
    .filter(
      (entry): entry is { page: GoverningBodyPage; stored: StoredBodyPage } => entry !== null,
    );
}

const VALID_HOME_HTML = `<!doctype html>
<html>
  <head><title>City of Cedar Creek, Ohio</title></head>
  <body>
    <header>
      <nav>
        <a href="/">Home</a>
        <a href="/council">City Council</a>
        <a href="/contact">Contact Us</a>
      </nav>
    </header>
    <main>
      <h1>Welcome to the City of Cedar Creek, Ohio</h1>
      <p>Official municipal government portal for Cedar Creek, OH 43001.</p>
    </main>
  </body>
</html>`;

const VALID_COUNCIL_HTML = `<!doctype html>
<html>
  <head><title>City Council — City of Cedar Creek, Ohio</title></head>
  <body>
    <main>
      <h1>City Council</h1>
      <p>The Cedar Creek City Council is the elected five-member legislative body for the city.</p>
      <h2>Council Members</h2>
      <div>Council Member: Jordan Alvarez</div>
      <div>Council Member: Casey Patel</div>
      <div>Council Member: Morgan Brooks</div>
      <div>City Manager: Taylor Kim</div>
      <div>Home</div>
      <div>Contact Us</div>
    </main>
  </body>
</html>`;

describe('page-router-seating helpers', () => {
  it('verifies official same-host URLs and rejects third-party or forbidden hosts', () => {
    expect(
      isOfficialSameHostUrl('https://cedarcreek.gov/council', 'https://www.cedarcreek.gov/'),
    ).toBe(true);
    expect(
      isOfficialSameHostUrl('https://boards.cedarcreek.gov/council', 'https://www.cedarcreek.gov/'),
    ).toBe(true);
    expect(
      isOfficialSameHostUrl('https://www.facebook.com/cedarcreek', 'https://www.cedarcreek.gov/'),
    ).toBe(false);
    expect(
      isOfficialSameHostUrl('https://othercity.gov/council', 'https://www.cedarcreek.gov/'),
    ).toBe(false);
    expect(
      isOfficialSameHostUrl(
        'https://go.boarddocs.com/oh/cedar/Board.nsf',
        'https://www.cedarcreek.gov/',
      ),
    ).toBe(false);
  });

  it('rejects menu/navigation words and detects/strips personal contact PII', () => {
    expect(isMenuOrNavigationText('Home')).toBe(true);
    expect(isMenuOrNavigationText('Contact Us')).toBe(true);
    expect(isMenuOrNavigationText('Agendas and Minutes')).toBe(true);
    expect(isMenuOrNavigationText('Jordan Alvarez')).toBe(false);

    expect(containsContactPii('council@example.gov')).toBe(true);
    expect(containsContactPii('(555) 010-2345')).toBe(true);
    expect(containsContactPii('123 Maple Street')).toBe(true);
    expect(containsContactPii('Council Member — Jordan Alvarez')).toBe(false);

    expect(
      stripContactPiiFromQuote('Council Member Jordan Alvarez council@example.gov (555) 010-2345'),
    ).toBe('Council Member Jordan Alvarez');
  });

  it('maps eligible local government kinds and excludes special districts', () => {
    expect(inferRouterUnitKind(['city-council'])).toBe('city');
    expect(inferRouterUnitKind(['township-board'])).toBe('township');
    expect(inferRouterUnitKind(['county-commission'])).toBe('county');
    expect(inferRouterUnitKind(['school-board'])).toBe('school_district');
    expect(inferRouterUnitKind(['fire-district-board'])).toBeNull();
    expect(inferRouterUnitKind(['water-district-board'])).toBeNull();
    expect(inferRouterUnitKind(['special-district-other'])).toBeNull();
  });
});

describe('extractVerifiedPageRouterMembers and bodyFacts live seating integration', () => {
  it('promotes four-check-verified council members, drops staff and menu words, and keeps zero PII', () => {
    const body = makeBody();
    const office = makeOffice();
    const homePage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/',
      html: VALID_HOME_HTML,
      checkedAt: CHECKED_AT,
    };
    const councilPage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/council',
      html: VALID_COUNCIL_HTML,
      checkedAt: CHECKED_AT,
    };
    const pageMap = new Map<string, StoredBodyPage>([
      [homePage.url, homePage],
      [councilPage.url, councilPage],
    ]);

    const result = extractVerifiedPageRouterMembers({
      body,
      state: 'OH',
      bodyOffices: [office],
      unitOffices: [office],
      storedPages: pairPages(body, pageMap),
      siteHomePage: homePage,
    });

    expect(result.diagnostics.eligible).toBe(true);
    expect(result.diagnostics.promoted).toBe(3);
    const names = result.members.map((m) => m.member.name.full).sort();
    expect(names).toEqual(['Casey Patel', 'Jordan Alvarez', 'Morgan Brooks']);
    // City Manager (staff) and menu words (Home, Contact Us) must never be promoted.
    expect(names).not.toContain('Taylor Kim');
    for (const m of result.members) {
      expect(containsContactPii(m.member.quote)).toBe(false);
    }

    // Also verify end-to-end promotion through `bodyFacts`.
    const factsResult = bodyFacts({
      state: 'OH',
      bodies: [body],
      offices: [office],
      pages: pageMap,
      today: TODAY,
    });
    expect(factsResult.members.map((m) => m.name).sort()).toEqual([
      'Casey Patel',
      'Jordan Alvarez',
      'Morgan Brooks',
    ]);
    expect(factsResult.members.every((m) => m.office_key === office.slug)).toBe(true);
    expect(factsResult.members.every((m) => !containsContactPii(m.quote))).toBe(true);
  });

  it('rejects non-official hosts and never seats special districts', () => {
    const specialBody = makeBody({
      office_type_ids: ['fire-district-board'],
      name: 'Cedar Creek Fire District Board',
    });
    const specialOffice = makeOffice({
      slug: 'oh-cedar-creek-fire-district-board',
      officeTypeId: 'fire-district-board',
      title: 'Cedar Creek Fire District Board',
    });
    const specialMap = new Map<string, StoredBodyPage>([
      [
        'https://www.cedarcreek.gov/council',
        {
          url: 'https://www.cedarcreek.gov/council',
          html: VALID_COUNCIL_HTML,
          checkedAt: CHECKED_AT,
        },
      ],
    ]);
    const specialResult = extractVerifiedPageRouterMembers({
      body: specialBody,
      state: 'OH',
      bodyOffices: [specialOffice],
      unitOffices: [specialOffice],
      storedPages: pairPages(specialBody, specialMap),
    });
    expect(specialResult.diagnostics.eligible).toBe(false);
    expect(specialResult.members).toEqual([]);

    const foreignHostBody = makeBody({
      pages: [
        {
          url: 'https://thirdparty-directory.example/cedarcreek',
          page_kind: 'roster',
          role: 'members',
        },
      ],
    });
    const foreignMap = new Map<string, StoredBodyPage>([
      [
        'https://thirdparty-directory.example/cedarcreek',
        {
          url: 'https://thirdparty-directory.example/cedarcreek',
          html: VALID_COUNCIL_HTML,
          checkedAt: CHECKED_AT,
        },
      ],
    ]);
    const foreignResult = extractVerifiedPageRouterMembers({
      body: foreignHostBody,
      state: 'OH',
      bodyOffices: [makeOffice()],
      unitOffices: [makeOffice()],
      storedPages: pairPages(foreignHostBody, foreignMap),
    });
    expect(foreignResult.diagnostics.rejectedHost).toBe(1);
    expect(foreignResult.members).toEqual([]);
  });

  it('enforces seat-count plausibility and rejects pages whose kept count exceeds modeled seats', () => {
    const body = makeBody();
    const tinyOffice = makeOffice({ seats: 2 });
    const homePage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/',
      html: VALID_HOME_HTML,
      checkedAt: CHECKED_AT,
    };
    const councilPage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/council',
      html: VALID_COUNCIL_HTML,
      checkedAt: CHECKED_AT,
    };
    const pageMap = new Map<string, StoredBodyPage>([
      [homePage.url, homePage],
      [councilPage.url, councilPage],
    ]);
    const result = extractVerifiedPageRouterMembers({
      body,
      state: 'OH',
      bodyOffices: [tinyOffice],
      unitOffices: [tinyOffice],
      storedPages: pairPages(body, pageMap),
      siteHomePage: homePage,
    });
    expect(result.diagnostics.rowsKept).toBe(3);
    expect(result.diagnostics.rejectedOverSeats).toBe(3);
    expect(result.members).toEqual([]);
  });

  it('rejects rows whose role or quote contains contact PII', () => {
    const piiHtml = `<!doctype html>
<html>
  <head><title>City Council — City of Cedar Creek, Ohio</title></head>
  <body>
    <main>
      <h1>City Council</h1>
      <h2>Council Members</h2>
      <div>Council Member (555) 010-2345: Jordan Alvarez</div>
      <div>Council Member council@example.gov: Casey Patel</div>
      <div>Council Member: Morgan Brooks</div>
      <div>Council Member: Avery Chen</div>
    </main>
  </body>
</html>`;
    const body = makeBody();
    const office = makeOffice();
    const homePage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/',
      html: VALID_HOME_HTML,
      checkedAt: CHECKED_AT,
    };
    const councilPage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/council',
      html: piiHtml,
      checkedAt: CHECKED_AT,
    };
    const pageMap = new Map<string, StoredBodyPage>([
      [homePage.url, homePage],
      [councilPage.url, councilPage],
    ]);
    const result = extractVerifiedPageRouterMembers({
      body,
      state: 'OH',
      bodyOffices: [office],
      unitOffices: [office],
      storedPages: pairPages(body, pageMap),
      siteHomePage: homePage,
    });
    for (const promoted of result.members) {
      expect(containsContactPii(promoted.member.name.full)).toBe(false);
      expect(containsContactPii(promoted.member.quote)).toBe(false);
      expect(containsContactPii(promoted.member.title ?? '')).toBe(false);
    }
  });

  it('corroborates known official winners when a single member is found on a verified page', () => {
    const singleMemberHtml = `<!doctype html>
<html>
  <head><title>Board of Education — Cedar Creek School District, Ohio</title></head>
  <body>
    <main>
      <h1>Board of Education</h1>
      <p>Cedar Creek School District, Ohio elected board of education.</p>
      <h2>Board Members</h2>
      <div>Board Member: Riley Dawson</div>
    </main>
  </body>
</html>`;
    const schoolBody = makeBody({
      office_type_ids: ['school-board'],
      name: 'Cedar Creek School District Board of Education',
      site: 'https://www.cedarcreekschools.org/',
      pages: [
        { url: 'https://www.cedarcreekschools.org/', page_kind: 'site', role: 'home' },
        { url: 'https://www.cedarcreekschools.org/board', page_kind: 'roster', role: 'members' },
      ],
      found_via: 'nces',
    });
    const schoolOffice = makeOffice({
      slug: 'oh-cedar-creek-school-board',
      officeTypeId: 'school-board',
      title: 'Cedar Creek School Board',
      seats: 5,
      schoolBoard: true,
    });
    const homePage: StoredBodyPage = {
      url: 'https://www.cedarcreekschools.org/',
      html: '<html><head><title>Cedar Creek School District, Ohio</title></head><body><h1>Cedar Creek School District, OH 43001</h1></body></html>',
      checkedAt: CHECKED_AT,
    };
    const boardPage: StoredBodyPage = {
      url: 'https://www.cedarcreekschools.org/board',
      html: singleMemberHtml,
      checkedAt: CHECKED_AT,
    };
    const pageMap = new Map<string, StoredBodyPage>([
      [homePage.url, homePage],
      [boardPage.url, boardPage],
    ]);

    // Without corroboration, a single unconfirmed name on a 5-seat board is held back.
    const uncorroborated = extractVerifiedPageRouterMembers({
      body: schoolBody,
      state: 'OH',
      bodyOffices: [schoolOffice],
      unitOffices: [schoolOffice],
      storedPages: pairPages(schoolBody, pageMap),
      siteHomePage: homePage,
    });
    expect(uncorroborated.members).toEqual([]);
    expect(uncorroborated.diagnostics.rejectedUnconfirmed).toBe(1);

    // With official-list corroboration, the verified member is promoted cleanly.
    const corroborated = extractVerifiedPageRouterMembers({
      body: schoolBody,
      state: 'OH',
      bodyOffices: [schoolOffice],
      unitOffices: [schoolOffice],
      storedPages: pairPages(schoolBody, pageMap),
      siteHomePage: homePage,
      corroboratedNames: ['Riley Dawson'],
    });
    expect(corroborated.members).toHaveLength(1);
    expect(corroborated.members[0]?.member.name.full).toBe('Riley Dawson');
    expect(corroborated.members[0]?.corroborated).toBe(true);
  });

  it('never overwrites stronger official state directory rows when merged in s09-local', () => {
    const body = makeBody();
    const office = makeOffice({ seats: 3 });
    const homePage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/',
      html: VALID_HOME_HTML,
      checkedAt: CHECKED_AT,
    };
    const councilPage: StoredBodyPage = {
      url: 'https://www.cedarcreek.gov/council',
      html: VALID_COUNCIL_HTML,
      checkedAt: CHECKED_AT,
    };
    const pages = new Map<string, StoredBodyPage>([
      [homePage.url, homePage],
      [councilPage.url, councilPage],
    ]);
    const factsResult = bodyFacts({
      state: 'OH',
      bodies: [body],
      offices: [office],
      pages,
      today: TODAY,
    });
    const promotedHoldings = bodyMemberHoldings(factsResult.members);
    expect(promotedHoldings).toHaveLength(3);

    const directoryMembers: readonly (readonly [string, string, string])[] = [
      ['Robin Sterling', 'Robin', 'Sterling'],
      ['Samira Ortiz', 'Samira', 'Ortiz'],
      ['Devon Gallagher', 'Devon', 'Gallagher'],
    ];
    const directoryHoldings: RosterHolding[] = directoryMembers.map(([full, first, last]) => ({
      kind: 'directory' as const,
      directory: 'oh-state-municipal-directory',
      officeKey: office.slug,
      name: full,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: {
        confidence: 'high' as const,
        source_url: 'https://www.ohio.gov/official-directory',
        quote: `Cedar Creek City Council — ${full}`,
        checked_at: CHECKED_AT,
      },
      sinceProof: null,
      termEndProof: null,
      website: null,
    }));

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...directoryHoldings, ...promotedHoldings],
      derived: [],
      seats: new Map([[office.slug, 3]]),
    });
    const seatedNames = merged.officeholders
      .filter((h) => h.until === null && h.office_key === office.slug)
      .map((h) => merged.people.find((p) => p.source_key === h.person_key)?.name ?? '')
      .sort();
    expect(seatedNames).toEqual(['Devon Gallagher', 'Robin Sterling', 'Samira Ortiz']);
  });
});
