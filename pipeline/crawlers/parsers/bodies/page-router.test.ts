import { describe, expect, it } from 'vitest';
import { selectBodyPages } from '../../../crawl/bodies-discover.ts';
import { readBodyPage, readByCode } from './index.ts';
import {
  checkElectedNotAppointed,
  checkMemberNotStaff,
  checkRightBoard,
  checkRightGovernment,
  extractBodyLines,
  hasStreetOrHomeAddress,
  isTemplateFillerPage,
  routeAndCheckPages,
  routeContentPages,
  stripAddressLines,
} from './page-router.ts';
import type { DownloadedPage, RouterUnit } from './page-router.ts';

const TODAY = '2026-12-24';

const CITY_UNIT: RouterUnit = {
  name: 'City of Fixtureville',
  kind: 'city',
  state: 'OH',
  county: 'Fixture County',
};

describe('home-page non-closure in readByCode', () => {
  it('never closes a home page that yielded findings but zero members', () => {
    const html = `<!doctype html><html><body><main>
      <h1>City Council</h1>
      <p>Regular meetings of the City Council are held on the first Monday of each month at 7:00 p.m.</p>
    </main></body></html>`;
    const homeRead = readBodyPage({
      url: 'https://www.fixtureville.example.gov/city-council',
      html,
      role: 'home',
      today: TODAY,
    });
    expect(homeRead.members).toEqual([]);
    expect(homeRead.findings.some((f) => f.field === 'meeting_times')).toBe(true);
    expect(readByCode(homeRead)).toBe(false);

    // Contact pages with findings still close cleanly; meetings pages with meeting_times still close.
    const meetingsRead = readBodyPage({
      url: 'https://www.fixtureville.example.gov/meetings',
      html,
      role: 'meetings',
      today: TODAY,
    });
    expect(readByCode(meetingsRead)).toBe(true);

    const contactRead = readBodyPage({
      url: 'https://www.fixtureville.example.gov/contact',
      html,
      role: 'contact',
      today: TODAY,
    });
    expect(readByCode(contactRead)).toBe(true);
  });

  it('closes a home page when code actually extracted members', () => {
    const html = `<!doctype html><html><body><main>
      <h1>City Council</h1>
      <table>
        <thead><tr><th>Name</th><th>Title</th></tr></thead>
        <tbody>
          <tr><td>Jordan Mercer</td><td>Mayor</td></tr>
          <tr><td>Avery Vance</td><td>Council Member</td></tr>
          <tr><td>Casey Quinn</td><td>Council Member</td></tr>
        </tbody>
      </table>
    </main></body></html>`;
    const homeRead = readBodyPage({
      url: 'https://www.fixtureville.example.gov/city-council',
      html,
      role: 'home',
      today: TODAY,
    });
    expect(homeRead.members.length).toBeGreaterThanOrEqual(3);
    expect(readByCode(homeRead)).toBe(true);
  });
});

describe('content page router', () => {
  const homeHtml = `<!doctype html><html><head><title>City of Fixtureville, Ohio</title></head><body>
    <header>City of Fixtureville</header>
    <main>
      <h1>Welcome to Fixtureville</h1>
      <p>Fixtureville, OH 43001</p>
      <p>123 Main Street, Fixtureville, OH 43001</p>
    </main>
  </body></html>`;

  const councilHtml = `<!doctype html><html><head><title>City Council | City of Fixtureville</title></head><body>
    <header>City of Fixtureville</header>
    <main>
      <h1>City Council</h1>
      <p>Jordan Mercer - Mayor</p>
      <p>Avery Vance - Council Member, Ward 1</p>
      <p>Casey Quinn - Council Member, Ward 2</p>
      <p>Morgan Reyes - Council Member, Ward 3</p>
      <p>450 Oak Avenue, Fixtureville, OH 43001</p>
    </main>
  </body></html>`;

  const agendasHtml = `<!doctype html><html><head><title>Meeting Agendas &amp; Minutes | Fixtureville</title></head><body>
    <header>City of Fixtureville</header>
    <main>
      <h1>Agendas and Minutes</h1>
      <p>January 2026 Council Minutes - Mayor Jordan Mercer called meeting to order.</p>
      <p>Council Member Avery Vance moved to adjourn; seconded by Council Member Casey Quinn.</p>
      <p>Council Member Morgan Reyes voted aye.</p>
    </main>
  </body></html>`;

  const fillerHtml = `<!doctype html><html><head><title>City Council | Fixtureville</title></head><body>
    <main>
      <h1>City Council</h1>
      <p>Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt.</p>
      <p>Jordan Mercer - Mayor</p>
      <p>Avery Vance - Council Member</p>
      <p>Casey Quinn - Council Member</p>
    </main>
  </body></html>`;

  it('routes downloaded pages by on-page roster signals and selects at most 2 best pages', () => {
    const secondBoardHtml = `<!doctype html><html><head><title>Elected Officials | Fixtureville</title></head><body>
      <header>City of Fixtureville</header>
      <main>
        <h1>Elected Officials</h1>
        <p>Taylor Brooks - Council Member, Ward 4</p>
        <p>Devon Patel - Council Member, Ward 5</p>
        <p>Riley Ellis - Council Member, Ward 6</p>
      </main>
    </body></html>`;

    const pages: DownloadedPage[] = [
      { url: 'https://www.fixtureville.example.gov/', html: homeHtml },
      { url: 'https://www.fixtureville.example.gov/agendas', html: agendasHtml },
      { url: 'https://www.fixtureville.example.gov/leadership', html: councilHtml },
      { url: 'https://www.fixtureville.example.gov/officials', html: secondBoardHtml },
    ];

    const routed = routeContentPages(pages, CITY_UNIT);
    expect(routed.selectedIndices.length).toBe(2);
    expect(routed.selectedIndices).toEqual([2, 3]);
  });

  it('refuses Lorem Ipsum / template filler pages', () => {
    expect(isTemplateFillerPage('Lorem ipsum dolor sit amet, consectetur adipiscing elit.')).toBe(
      true,
    );
    expect(isTemplateFillerPage('The City Council meets every Monday at 7 PM.')).toBe(false);

    const pages: DownloadedPage[] = [
      { url: 'https://www.fixtureville.example.gov/', html: homeHtml },
      { url: 'https://www.fixtureville.example.gov/template-council', html: fillerHtml },
    ];
    const routed = routeContentPages(pages, CITY_UNIT);
    expect(routed.selectedIndices).toEqual([]);
  });

  it('drops lines with street or home addresses before reader handoff', () => {
    expect(hasStreetOrHomeAddress('123 Main Street, Fixtureville, OH 43001')).toBe(true);
    expect(hasStreetOrHomeAddress('PO Box 42, Fixtureville, OH 43001')).toBe(true);
    expect(hasStreetOrHomeAddress('Jordan Mercer - Mayor')).toBe(false);

    const lines = extractBodyLines(councilHtml, new Set(['City of Fixtureville']), false);
    expect(lines.some((l) => l.includes('450 Oak Avenue'))).toBe(false);
    expect(lines.some((l) => l.includes('Jordan Mercer'))).toBe(true);

    expect(
      stripAddressLines([
        'Jordan Mercer, Mayor',
        '742 Evergreen Terrace, Springfield, IL 62704',
        'Avery Vance, Ward 1',
      ]),
    ).toEqual(['Jordan Mercer, Mayor', 'Avery Vance, Ward 1']);
  });

  it('integrates with selectBodyPages to recover rosters on pages with generic URLs, titles, and anchors', () => {
    const genericRosterHtml = `<!doctype html><html><head><title>About Us | City of Fixtureville</title></head><body>
      <header>City of Fixtureville</header>
      <main>
        <h1>Who We Are</h1>
        <p>Jordan Mercer - Mayor</p>
        <p>Avery Vance - Council Member, Ward 1</p>
        <p>Casey Quinn - Council Member, Ward 2</p>
        <p>Morgan Reyes - Council Member, Ward 3</p>
      </main>
    </body></html>`;
    const selected = selectBodyPages(
      [
        {
          url: 'https://www.fixtureville.example.gov/about-us',
          anchor: 'About Us',
          title: 'About Us | City of Fixtureville',
          html: genericRosterHtml,
          depth: 1,
        },
      ],
      [],
      {
        home: { url: 'https://www.fixtureville.example.gov/', html: homeHtml },
        unit: { name: CITY_UNIT.name, kind: 'city', state: 'OH' },
      },
    );
    expect(selected).toContainEqual({
      url: 'https://www.fixtureville.example.gov/about-us',
      page_kind: 'roster',
      role: 'members',
    });
  });
});

describe('four content checks (without date check)', () => {
  it('check 1 rejects wrong state postal addresses, chamber/tourism sites, and wrong government kinds', () => {
    expect(
      checkRightGovernment(
        CITY_UNIT,
        'Welcome to Fixtureville, TX 75001. Visit us in Texas 75001.',
        'City of Fixtureville',
        'https://www.fixtureville.example.org/',
      ),
    ).toBe('every postal address on the home page is in another state');

    expect(
      checkRightGovernment(
        CITY_UNIT,
        'Fixtureville, OH 43001',
        'Fixtureville Chamber of Commerce',
        'https://www.fixturevillechamber.example.org/',
      ),
    ).toBe('site of another body');

    expect(
      checkRightGovernment(
        CITY_UNIT,
        'Fixtureville, OH 43001',
        'Fixtureville County Government',
        'https://www.fixturevillecounty.example.gov/',
      ),
    ).toContain('site names another kind');

    expect(
      checkRightGovernment(
        CITY_UNIT,
        'City of Fixtureville, Ohio 43001',
        'City of Fixtureville, Ohio',
        'https://www.fixtureville.oh.gov/',
      ),
    ).toBeNull();
  });

  it('check 2 rejects rows under another board heading even when member names are headings', () => {
    const planningHtml = `<!doctype html><html><head><title>Planning Commission | Fixtureville</title></head><body>
      <main>
        <h1>Planning Commission</h1>
        <h3>Jordan Mercer</h3>
        <p>Member</p>
        <h3>Avery Vance</h3>
        <p>Member</p>
        <h3>Casey Quinn</h3>
        <p>Member</p>
      </main>
    </body></html>`;

    const homeHtml = `<!doctype html><html><head><title>City of Fixtureville, Ohio</title></head><body>
      <p>Fixtureville, OH 43001</p>
    </body></html>`;

    const result = routeAndCheckPages(CITY_UNIT, [
      { url: 'https://www.fixtureville.example.gov/', html: homeHtml },
      { url: 'https://www.fixtureville.example.gov/planning-commission', html: planningHtml },
    ]);
    // Even if routed, every planning commission row fails check 2 (right board).
    for (const row of result.rows) {
      expect(row.body).not.toBeNull();
    }
    expect(result.kept).toEqual([]);
  });

  it('check 3 filters out staff and former officials while keeping council members and statutory officers', () => {
    const signals = {
      ruleA: 4,
      personRoleCount: 4,
      personCount: 4,
      ownBody: true,
      otherBody: false,
      agenda: false,
      isHome: false,
      chars: 400,
      people: [],
      isFiller: false,
    };

    expect(
      checkMemberNotStaff(
        {
          person: ['jordan', 'mercer'],
          lineIndex: 1,
          line: 'Jordan Mercer - City Manager',
          role: 'Jordan Mercer - City Manager',
          roleType: 'staff',
          heading: 'City Council',
          realHeading: true,
        },
        CITY_UNIT,
        signals,
      ),
    ).toBe('staff title');

    expect(
      checkMemberNotStaff(
        {
          person: ['avery', 'vance'],
          lineIndex: 2,
          line: 'Avery Vance - Former Mayor',
          role: 'Avery Vance - Former Mayor',
          roleType: 'seat',
          heading: 'City Council',
          realHeading: true,
        },
        CITY_UNIT,
        signals,
      ),
    ).toBe('former or candidate');

    expect(
      checkMemberNotStaff(
        {
          person: ['casey', 'quinn'],
          lineIndex: 3,
          line: 'Casey Quinn - Council Member',
          role: 'Casey Quinn - Council Member',
          roleType: 'seat',
          heading: 'City Council',
          realHeading: true,
        },
        CITY_UNIT,
        signals,
      ),
    ).toBeNull();

    // Elected clerk allowed when law block lists clerk office.
    expect(
      checkMemberNotStaff(
        {
          person: ['morgan', 'reyes'],
          lineIndex: 4,
          line: 'Morgan Reyes - City Clerk',
          role: 'Morgan Reyes - City Clerk',
          roleType: 'soft',
          heading: 'Elected Officials',
          realHeading: true,
        },
        CITY_UNIT,
        signals,
        {
          outcome: 'offices',
          offices: [{ slug: 'oh-fixture-clerk', officeType: 'city-clerk', electedBoard: false }],
        },
      ),
    ).toBeNull();
  });

  it('check 4 rejects appointed special districts and accepts elected boards', () => {
    const housingUnit: RouterUnit = {
      name: 'Fixture Housing Authority',
      kind: 'special_district',
      state: 'OH',
    };
    expect(
      checkElectedNotAppointed(
        housingUnit,
        'The Board of Commissioners is appointed by the Mayor for five-year terms.',
      ),
    ).toBe('page says appointed');

    expect(
      checkElectedNotAppointed(
        { name: 'Fixture Water District', kind: 'special_district', state: 'TX' },
        'The District is governed by an elected five-member Board of Directors.',
      ),
    ).toBeNull();

    expect(
      checkElectedNotAppointed(
        housingUnit,
        'Board of Directors roster',
        { outcome: 'not_elected', offices: [] },
      ),
    ).toBe('law block: board not elected');
  });

  it('end-to-end routeAndCheckPages keeps valid elected members and drops staff/addresses', () => {
    const homeHtml = `<!doctype html><html><head><title>City of Fixtureville, OH</title></head><body>
      <p>City of Fixtureville, OH 43001</p>
    </body></html>`;
    const councilHtml = `<!doctype html><html><head><title>City Council | City of Fixtureville</title></head><body>
      <main>
        <h1>City Council</h1>
        <p>Jordan Mercer - Mayor</p>
        <p>Avery Vance - Council Member, Ward 1</p>
        <p>Casey Quinn - Council Member, Ward 2</p>
        <p>Morgan Reyes - Council Member, Ward 3</p>
        <p>Taylor Brooks - City Manager</p>
        <p>123 Main Street, Fixtureville, OH 43001</p>
      </main>
    </body></html>`;

    const result = routeAndCheckPages(CITY_UNIT, [
      { url: 'https://www.fixtureville.example.gov/', html: homeHtml },
      { url: 'https://www.fixtureville.example.gov/council', html: councilHtml },
    ]);
    expect(result.send).toEqual(['https://www.fixtureville.example.gov/council']);
    expect(result.kept.map((r) => r.person.join(' '))).toEqual([
      'jordan mercer',
      'avery vance',
      'casey quinn',
      'morgan reyes',
    ]);
    const manager = result.rows.find((r) => r.person.join(' ') === 'taylor brooks');
    expect(manager?.staff).toBe('staff title');
  });

  it('check 2 allows city council members on a governing body page and rejects non-governing pages', () => {
    const signals = {
      ruleA: 3,
      personRoleCount: 3,
      personCount: 3,
      ownBody: false,
      otherBody: false,
      agenda: false,
      isHome: false,
      chars: 300,
      people: [],
      isFiller: false,
    };
    expect(
      checkRightBoard(
        CITY_UNIT,
        {
          person: ['jordan', 'mercer'],
          lineIndex: 1,
          line: 'Jordan Mercer, Member',
          role: 'Member',
          roleType: 'seat',
          heading: 'Overview',
          realHeading: true,
        },
        signals,
      ),
    ).toBe('nothing on the page says this is the governing body');
  });
});
