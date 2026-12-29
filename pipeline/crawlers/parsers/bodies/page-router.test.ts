import { describe, expect, it } from 'vitest';
import { selectBodyPages } from '../../../crawl/bodies-discover.ts';
import { readBodyPage, readByCode } from './index.ts';
import {
  checkElectedNotAppointed,
  checkMemberNotStaff,
  checkRightBoard,
  checkRightGovernment,
  extractBoardPageBlocks,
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
      checkElectedNotAppointed(housingUnit, 'Board of Directors roster', {
        outcome: 'not_elected',
        offices: [],
      }),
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

  it('guards school and college pages that list staff first or list staff only', () => {
    const schoolUnit: RouterUnit = {
      name: 'Fixture Unified School District',
      kind: 'school_district',
      state: 'CA',
    };
    const homeHtml = `<!doctype html><html><head><title>Fixture Unified School District, CA</title></head><body>
      <p>Fixture Unified School District, CA 95601</p>
    </body></html>`;

    // Mixed page: staff section appears first (including two-line superintendent card), then Board of Education.
    const mixedBoardHtml = `<!doctype html><html><head><title>Board of Education | Fixture Unified School District</title></head><body>
      <main>
        <h1>District Administration</h1>
        <h3>Dr. Evelyn Vance</h3>
        <p>Superintendent of Schools</p>
        <h3>Marcus Holloway</h3>
        <p>Assistant Superintendent</p>
        <h3>Nadia Brooks</h3>
        <p>Principal</p>
        <h3>Arthur Mendez</h3>
        <p>Director of Finance</p>
        <h2>Board of Education</h2>
        <h3>Dr. Hannah Carter</h3>
        <p>Superintendent</p>
        <p>Jordan Mercer - Board President</p>
        <p>Avery Quinn - Vice President</p>
        <p>Casey Patel - Board Member</p>
        <p>Morgan Ellis - Board Member</p>
        <p>Taylor Reyes - Trustee</p>
        <p>Devon Kim - Student Trustee</p>
      </main>
    </body></html>`;

    const mixedResult = routeAndCheckPages(schoolUnit, [
      { url: 'https://www.fixtureusd.example.org/', html: homeHtml },
      { url: 'https://www.fixtureusd.example.org/board-of-education', html: mixedBoardHtml },
    ]);
    expect(mixedResult.kept.map((r) => r.person.join(' '))).toEqual([
      'jordan mercer',
      'avery quinn',
      'casey patel',
      'morgan ellis',
      'taylor reyes',
    ]);
    for (const staffName of [
      'evelyn vance',
      'marcus holloway',
      'nadia brooks',
      'arthur mendez',
      'hannah carter',
      'devon kim',
    ]) {
      expect(mixedResult.kept.some((r) => r.person.join(' ') === staffName)).toBe(false);
    }

    // Staff-only page yields nothing and does not outrank the real board page.
    const staffOnlyHtml = `<!doctype html><html><head><title>District Administration | Fixture Unified School District</title></head><body>
      <main>
        <h1>District Leadership</h1>
        <p>Dr. Evelyn Vance - Superintendent</p>
        <p>Marcus Holloway - Assistant Superintendent</p>
        <p>Nadia Brooks - High School Principal</p>
        <p>Arthur Mendez - Director of Finance</p>
        <p>Claire Bennett - Business Manager</p>
      </main>
    </body></html>`;

    const staffOnlyResult = routeAndCheckPages(schoolUnit, [
      { url: 'https://www.fixtureusd.example.org/', html: homeHtml },
      { url: 'https://www.fixtureusd.example.org/administration', html: staffOnlyHtml },
    ]);
    expect(staffOnlyResult.kept).toEqual([]);

    const routed = routeContentPages(
      [
        { url: 'https://www.fixtureusd.example.org/', html: homeHtml },
        { url: 'https://www.fixtureusd.example.org/administration', html: staffOnlyHtml },
        { url: 'https://www.fixtureusd.example.org/board-of-education', html: mixedBoardHtml },
      ],
      schoolUnit,
    );
    expect(routed.selectedIndices[0]).toBe(2);
  });

  it('rejects community college executives, deans and student trustees while keeping elected trustees', () => {
    const collegeUnit: RouterUnit = {
      name: 'Fixture Community College District',
      kind: 'school_district',
      state: 'CA',
    };
    const homeHtml = `<!doctype html><html><head><title>Fixture Community College District, CA</title></head><body>
      <p>Fixture Community College District, CA 95601</p>
    </body></html>`;
    const trusteesHtml = `<!doctype html><html><head><title>Board of Trustees | Fixture College</title></head><body>
      <main>
        <h1>Executive Cabinet</h1>
        <p>Dr. Elena Navarro - Superintendent / President</p>
        <p>Victor Morales - Vice President of Academic Affairs</p>
        <p>Sonia Kapoor - Dean of Student Services</p>
        <h2>Board of Trustees</h2>
        <p>Dr. Raymond Shaw - College President</p>
        <p>Jordan Mercer - Board President</p>
        <p>Avery Quinn - Trustee, Area 1</p>
        <p>Casey Patel - Trustee, Area 2</p>
        <p>Morgan Ellis - Trustee, Area 3</p>
        <p>Taylor Reyes - Trustee, Area 4</p>
        <p>Riley Chen - Student Board Member</p>
      </main>
    </body></html>`;

    const result = routeAndCheckPages(collegeUnit, [
      { url: 'https://www.fixturecc.example.edu/', html: homeHtml },
      { url: 'https://www.fixturecc.example.edu/board-of-trustees', html: trusteesHtml },
    ]);
    expect(result.kept.map((r) => r.person.join(' '))).toEqual([
      'jordan mercer',
      'avery quinn',
      'casey patel',
      'morgan ellis',
      'taylor reyes',
    ]);
    for (const excluded of [
      'elena navarro',
      'victor morales',
      'sonia kapoor',
      'raymond shaw',
      'riley chen',
    ]) {
      expect(result.kept.some((r) => r.person.join(' ') === excluded)).toBe(false);
    }
  });
});

describe('municipal board-page block rules (Town Web, WordPress, Wix, CivicPlus)', () => {
  it('extracts Town Web role-heading cards while excluding Plan Commission and staff', () => {
    const unit: RouterUnit = {
      name: 'Primrose town',
      kind: 'township',
      state: 'WI',
      county: 'Dane County',
    };
    const html = `<html><head><title>Town Officials &amp; Staff | Town of Primrose</title></head><body>
      <h1>Town Officials &amp; Staff</h1>
      <h4>Chairman - Board</h4><p>Alex Mercer</p><p>123 Main St, Primrose, WI 53508</p><p>555-0101</p>
      <h4>Supervisor I</h4><p>Jamie Novak</p><p>chair@primrose.example.invalid</p>
      <h4>Supervisor II</h4><p>Morgan Reid</p>
      <h4>Clerk</h4><p>Pat Jordan</p>
      <h4>Chair - Plan Commission</h4><p>Robin Dale</p>
    </body></html>`;
    const members = extractBoardPageBlocks(html, unit);
    expect(members.map((m) => m.fullName)).toEqual(['Alex Mercer', 'Jamie Novak', 'Morgan Reid']);
    expect(members.every((m) => m.blockKind === 'role_heading_card')).toBe(true);
  });

  it('extracts WordPress inline role pairs, Wix comma roles, and skips Board of Appeals', () => {
    const unit: RouterUnit = {
      name: 'Hammond village',
      kind: 'city',
      state: 'WI',
      county: 'St. Croix County',
    };
    const html = `<html><head><title>Village Government | Village of Hammond</title></head><body>
      <h1>Village Government</h1>
      <p>VILLAGE PRESIDENT:</p><p>Casey Quinn</p>
      <p>Taylor Brooks, Trustee</p>
      <p>Jordan Ellis, Trustee</p>
      <h3>Trustee / Utility, Recycling &amp; Waste</h3><p>Avery Shaw</p>
      <h3>Board of Appeals</h3>
      <p>Riley Parker - Chair</p>
    </body></html>`;
    const members = extractBoardPageBlocks(html, unit);
    expect(members.map((m) => m.fullName)).toEqual([
      'Casey Quinn',
      'Taylor Brooks',
      'Jordan Ellis',
      'Avery Shaw',
    ]);
  });

  it('routes and checks Wisconsin village trustees and town board cards through routeAndCheckPages', () => {
    const villageUnit: RouterUnit = {
      name: 'Lomira village',
      kind: 'city',
      state: 'WI',
      county: 'Dodge County',
    };
    const homeHtml = `<html><head><title>Village of Lomira, Wisconsin</title></head><body><p>Lomira, WI 53048</p></body></html>`;
    const boardHtml = `<html><head><title>Village Board | Village of Lomira</title></head><body>
      <h1>Village Board</h1>
      <p>Casey Quinn, President</p>
      <p>Taylor Brooks, Trustee</p>
      <p>Jordan Ellis, Trustee</p>
      <p>Avery Shaw, Trustee</p>
    </body></html>`;
    const res = routeAndCheckPages(villageUnit, [
      { url: 'https://www.villageoflomira.gov/', html: homeHtml },
      { url: 'https://www.villageoflomira.gov/board', html: boardHtml },
    ]);
    expect(res.kept.map((r) => r.person.join(' '))).toEqual([
      'casey quinn',
      'taylor brooks',
      'jordan ellis',
      'avery shaw',
    ]);
  });
});
