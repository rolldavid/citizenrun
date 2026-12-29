import { describe, expect, it } from 'vitest';
import { resolveSeatHandoverForYear } from '../../../stages/derive/seat-calendar.ts';
import type { TermStartRule } from '../../../templates/schema.ts';
import { bioTermEnds, endsBefore, gate, gatePage, person } from './joined-gate.ts';
import type { Board, Names, Page, Second, Unit } from './joined-gate.ts';

const NAMES: Names = {
  given: new Set([
    'alice',
    'bob',
    'carol',
    'david',
    'elena',
    'frank',
    'grace',
    'henry',
    'irene',
    'james',
    'jane',
    'john',
    'karen',
    'laura',
    'mark',
    'mary',
    'nancy',
    'paul',
    'robert',
    'sarah',
    'susan',
    'thomas',
  ]),
  family: new Set([
    'adams',
    'baker',
    'brown',
    'clark',
    'cole',
    'davis',
    'evans',
    'garcia',
    'green',
    'hall',
    'hill',
    'johnson',
    'jones',
    'king',
    'lee',
    'lopez',
    'martin',
    'miller',
    'moore',
    'parks',
    'smith',
    'taylor',
    'thomas',
    'white',
    'wilson',
    'wright',
    'young',
  ]),
};

function makePage(url: string, title: string, body: string): Page {
  return {
    url,
    html: `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`,
  };
}

describe('joined-gate endsBefore and bare-year handling', () => {
  it('keeps a bare current year valid on Jan 1 and expires it only after the year or office handover day', () => {
    expect(endsBefore('2027', '2027-01-01')).toBe(false);
    expect(endsBefore('2026', '2027-01-01')).toBe(true);
    expect(endsBefore('2027', '2028-01-01')).toBe(true);

    // With a spring handover from the office calendar, bare "2027" stays valid until handover day.
    expect(endsBefore('2027', '2027-01-01', '2027-05-04')).toBe(false);
    expect(endsBefore('2027', '2027-05-03', '2027-05-04')).toBe(false);
    expect(endsBefore('2027', '2027-05-04', '2027-05-04')).toBe(true);
    expect(endsBefore('2027', '2027-06-01', '2027-05-04')).toBe(true);
    // A 2029 bare year is unaffected by a 2027 handover date.
    expect(endsBefore('2029', '2027-06-01', '2027-05-04')).toBe(false);
  });

  it('keeps Colorado special-district directors with bare 2027 terms seated on Jan 1 and holds them in May 2027 via seat-calendar', () => {
    const unit: Unit = {
      name: 'West Mountain Metropolitan District',
      state: 'CO',
      kind: 'special_district',
    };
    const home = makePage(
      'https://www.westmountainmd.example.org/',
      'West Mountain Metropolitan District',
      '<h1>West Mountain Metropolitan District</h1>',
    );
    const boardPage = makePage(
      'https://www.westmountainmd.example.org/board',
      'Board of Directors | West Mountain Metropolitan District',
      `<main>
        <h1>Board of Directors</h1>
        <table>
          <tr><th>Name</th><th>Title</th><th>Term</th></tr>
          <tr><td>Alice Adams</td><td>President</td><td>2027</td></tr>
          <tr><td>Bob Baker</td><td>Director</td><td>2027</td></tr>
          <tr><td>Carol Clark</td><td>Director</td><td>2027</td></tr>
          <tr><td>David Davis</td><td>Director</td><td>2029</td></tr>
          <tr><td>Frank Evans</td><td>Director</td><td>2029</td></tr>
        </table>
      </main>`,
    );

    const mayHandoverRule: TermStartRule = {
      month: 5,
      day: 15,
      nth_weekday: null,
      year_offset: 0,
    };
    const handover2027 = resolveSeatHandoverForYear({
      office: { slug: 'co-west-mountain-md-board' },
      rule: mayHandoverRule,
      elections: [
        {
          office_key: 'co-west-mountain-md-board',
          election_date: '2027-05-04',
          kind: 'general',
          elects_outright: true,
        },
        {
          office_key: 'co-west-mountain-md-board',
          election_date: '2029-05-08',
          kind: 'general',
          elects_outright: true,
        },
      ],
      year: 2027,
    });
    expect(handover2027).toEqual({
      kind: 'exact',
      handoverDate: '2027-05-15',
      electionDate: '2027-05-04',
    });

    const board: Board = {
      seats: 5,
      mayor: false,
      calendarTermEnds: handover2027.kind === 'exact' ? handover2027.handoverDate : null,
    };

    const jan1 = gate(unit, board, [home, boardPage], NAMES, '2027-01-01');
    expect(jan1.verdict).toBe('seat');
    expect(jan1.rows.map((r) => r.name)).toEqual([
      'Alice Adams',
      'Bob Baker',
      'Carol Clark',
      'David Davis',
      'Frank Evans',
    ]);

    // Once May 15, 2027 arrives, 3 of 5 printed terms (more than half) are over -> wait.
    const may15 = gate(unit, board, [home, boardPage], NAMES, '2027-05-15');
    expect(may15.verdict).toBe('wait');
    expect(may15.rows).toEqual([]);
  });

  it('passes Alma, Arkansas December 2026 terms on Dec 26 and holds them on Jan 1', () => {
    const unit: Unit = { name: 'City of Alma', state: 'AR', kind: 'city' };
    const board: Board = { seats: 6, mayor: true };
    const home = makePage(
      'https://www.cityofalma.example.gov/',
      'City of Alma',
      '<h1>City of Alma</h1>',
    );
    const councilPage = makePage(
      'https://www.cityofalma.example.gov/city-council',
      'City Council | City of Alma',
      `<main>
        <h1>City Council</h1>
        <table>
          <tr><th>Name</th><th>Title</th><th>Term Expires</th></tr>
          <tr><td>Alice Adams</td><td>Mayor</td><td>December 2026</td></tr>
          <tr><td>Bob Baker</td><td>Ward 1 Council Member</td><td>December 2026</td></tr>
          <tr><td>Carol Clark</td><td>Ward 1 Council Member</td><td>December 2026</td></tr>
          <tr><td>David Davis</td><td>Ward 2 Council Member</td><td>December 2026</td></tr>
          <tr><td>Frank Evans</td><td>Ward 2 Council Member</td><td>December 2026</td></tr>
          <tr><td>Grace Green</td><td>Ward 3 Council Member</td><td>December 2026</td></tr>
          <tr><td>Henry Hall</td><td>Ward 3 Council Member</td><td>December 2026</td></tr>
        </table>
      </main>`,
    );

    const dec26 = gate(unit, board, [home, councilPage], NAMES, '2026-12-26');
    expect(dec26.verdict).toBe('seat');
    expect(dec26.rows).toHaveLength(7);

    const jan1 = gate(unit, board, [home, councilPage], NAMES, '2027-01-01');
    expect(jan1.verdict).toBe('wait');
    expect(jan1.rows).toEqual([]);
  });
});

describe('joined-gate repairs', () => {
  it('counts hyphenated Vice-Mayor and Deputy-Mayor as board members rather than staff', () => {
    const unit: Unit = { name: 'Town of Whiteville', state: 'NC', kind: 'city' };
    const board: Board = { seats: 5, mayor: true };
    const home = makePage(
      'https://www.whiteville.example.gov/',
      'Town of Whiteville',
      '<h1>Town of Whiteville</h1>',
    );
    const councilPage = makePage(
      'https://www.whiteville.example.gov/council',
      'Town Council | Town of Whiteville',
      `<main>
        <h1>Town Council</h1>
        <p>Alice Adams - Mayor</p>
        <p>Bob Baker - Vice-Mayor</p>
        <p>Carol Clark - Deputy-Mayor</p>
        <p>David Davis - Council Member</p>
        <p>Frank Evans - Council Member</p>
        <p>Grace Green - Council Member</p>
      </main>`,
    );

    const verdict = gate(unit, board, [home, councilPage], NAMES, '2026-12-26');
    expect(verdict.verdict).toBe('seat');
    expect(verdict.rows).toHaveLength(6);
    expect(verdict.rows.find((r) => r.name === 'Bob Baker')?.group).toBe('member');
    expect(verdict.rows.find((r) => r.name === 'Carol Clark')?.group).toBe('member');
  });

  it('treats special-district officers with printed terms as directors so a 7-member board is not misread as a full 5-seat board', () => {
    const unit: Unit = {
      name: 'Platte River Ranch South Metropolitan District',
      state: 'CO',
      kind: 'special_district',
    };
    const home = makePage(
      'https://www.platteriver.example.org/',
      'Platte River Ranch South Metropolitan District',
      '<h1>Platte River Ranch South Metropolitan District</h1>',
    );
    const sevenDirectorsPage = makePage(
      'https://www.platteriver.example.org/board',
      'Board of Directors | Platte River Ranch South Metropolitan District',
      `<main>
        <h1>Board of Directors</h1>
        <table>
          <tr><th>Name</th><th>Title</th><th>Term</th></tr>
          <tr><td>Alice Adams</td><td>President</td><td>May 2027</td></tr>
          <tr><td>Bob Baker</td><td>Vice President</td><td>May 2027</td></tr>
          <tr><td>Carol Clark</td><td>Director</td><td>May 2029</td></tr>
          <tr><td>David Davis</td><td>Director</td><td>May 2029</td></tr>
          <tr><td>Frank Evans</td><td>Director</td><td>May 2029</td></tr>
          <tr><td>Grace Green</td><td>Secretary</td><td>May 2027</td></tr>
          <tr><td>Henry Hall</td><td>Treasurer</td><td>May 2029</td></tr>
        </table>
      </main>`,
    );

    const verdict = gate(
      unit,
      { seats: 5, mayor: false },
      [home, sevenDirectorsPage],
      NAMES,
      '2026-12-26',
    );
    expect(verdict.verdict).toBe('ask');
    expect(verdict.rows).toEqual([]);

    // Conversely, 3 directors + 2 dated officers on a 5-seat special district passes cleanly.
    const fiveDirectorsPage = makePage(
      'https://www.platteriver.example.org/board',
      'Board of Directors | Platte River Ranch South Metropolitan District',
      `<main>
        <h1>Board of Directors</h1>
        <table>
          <tr><th>Name</th><th>Title</th><th>Term</th></tr>
          <tr><td>Alice Adams</td><td>President</td><td>May 2027</td></tr>
          <tr><td>Bob Baker</td><td>Director</td><td>May 2027</td></tr>
          <tr><td>Carol Clark</td><td>Director</td><td>May 2029</td></tr>
          <tr><td>Grace Green</td><td>Secretary</td><td>May 2027</td></tr>
          <tr><td>Henry Hall</td><td>Treasurer</td><td>May 2029</td></tr>
        </table>
      </main>`,
    );
    const valid = gate(
      unit,
      { seats: 5, mayor: false },
      [home, fiveDirectorsPage],
      NAMES,
      '2026-12-26',
    );
    expect(valid.verdict).toBe('seat');
    expect(valid.rows).toHaveLength(5);
  });

  it('holds a special district when officers appear beside an already full member count', () => {
    const unit: Unit = {
      name: 'Boulder Mountain Fire Protection District',
      state: 'CO',
      kind: 'special_district',
    };
    const home = makePage(
      'https://www.bouldermountainfire.example.org/',
      'Boulder Mountain Fire Protection District',
      '<h1>Boulder Mountain Fire Protection District</h1>',
    );
    const boardPage = makePage(
      'https://www.bouldermountainfire.example.org/board',
      'Board of Directors | Boulder Mountain Fire Protection District',
      `<main>
        <h1>Board of Directors</h1>
        <p>Alice Adams - President</p>
        <p>Bob Baker - Vice President</p>
        <p>Carol Clark - Director</p>
        <p>David Davis - Director</p>
        <p>Frank Evans - Director</p>
        <p>Grace Green - Secretary</p>
        <p>Henry Hall - Treasurer</p>
      </main>`,
    );

    const verdict = gate(unit, { seats: 5, mayor: false }, [home, boardPage], NAMES, '2026-12-26');
    expect(verdict.verdict).toBe('ask');
    expect(verdict.reason).toBe('officers beside a full count: the board may be larger');
    expect(verdict.rows).toEqual([]);
  });

  it('holds a special district block that runs into another district number', () => {
    const unit: Unit = {
      name: 'Mulberry Metropolitan District No. 4',
      state: 'CO',
      kind: 'special_district',
      siblings: true,
    };
    const home = makePage(
      'https://www.mulberrymd.example.org/',
      'Mulberry Metropolitan Districts',
      '<h1>Mulberry Metropolitan Districts</h1>',
    );
    const mixedPage = makePage(
      'https://www.mulberrymd.example.org/boards',
      'Board of Directors | Mulberry Metropolitan Districts',
      `<main>
        <h2>Mulberry Metropolitan District No. 4 Board of Directors</h2>
        <p>Alice Adams - President</p>
        <p>Bob Baker - Vice President</p>
        <p>Carol Clark - Director</p>
        <p>District No. 3</p>
        <p>David Davis - Director</p>
        <p>Frank Evans - Director</p>
      </main>`,
    );

    const verdict = gate(unit, { seats: 5, mayor: false }, [home, mixedPage], NAMES, '2026-12-26');
    expect(verdict.verdict).toBe('ask');
    expect(verdict.reason).toBe('the block runs into the list of another district number');
    expect(verdict.rows).toEqual([]);
  });

  it('stops a board when an expired term appears inside a member life story, without flagging past history', () => {
    expect(
      bioTermEnds(
        'Jane Smith joined the Kiowa County Hospital District Board in 2021 and is scheduled to serve through May 2025.',
      ),
    ).toEqual(['May 2025']);
    expect(
      bioTermEnds(
        'John Jones previously served on the county advisory council through 2018 before joining the board in 2024.',
      ),
    ).toEqual([]);
    expect(
      bioTermEnds(
        'She was elected in 2021 and served as secretary. Her current term expires May 2025.',
      ),
    ).toEqual(['May 2025']);

    const unit: Unit = {
      name: 'Kiowa County Hospital District',
      state: 'CO',
      kind: 'special_district',
    };
    const home = makePage(
      'https://www.kiowahospital.example.org/',
      'Kiowa County Hospital District',
      '<h1>Kiowa County Hospital District</h1>',
    );
    const expiredBioPage = makePage(
      'https://www.kiowahospital.example.org/board',
      'Board of Directors | Kiowa County Hospital District',
      `<main>
        <h1>Board of Directors</h1>
        <h3>Alice Adams</h3>
        <p>President</p>
        <p>Alice Adams joined the Kiowa County Hospital District Board in 2021 and is scheduled to serve through May 2025.</p>
        <h3>Bob Baker</h3>
        <p>Vice President</p>
        <p>Bob Baker was elected in 2023 and serves on the board through May 2027.</p>
        <h3>Carol Clark</h3>
        <p>Director</p>
        <p>Carol Clark serves a four-year term through May 2027.</p>
      </main>`,
    );

    const expired = gate(
      unit,
      { seats: 3, mayor: false },
      [home, expiredBioPage],
      NAMES,
      '2026-12-26',
    );
    expect(expired.verdict).toBe('wait');
    expect(expired.reason).toBe('a term in the block text is over');
    expect(expired.rows).toEqual([]);

    const currentBioPage = makePage(
      'https://www.kiowahospital.example.org/board',
      'Board of Directors | Kiowa County Hospital District',
      `<main>
        <h1>Board of Directors</h1>
        <h3>Alice Adams</h3>
        <p>President</p>
        <p>Alice Adams previously served on the library board through 2019 and is scheduled to serve through May 2027.</p>
        <h3>Bob Baker</h3>
        <p>Vice President</p>
        <p>Bob Baker was elected in 2023 and serves on the board through May 2027.</p>
        <h3>Carol Clark</h3>
        <p>Director</p>
        <p>Carol Clark serves a four-year term through May 2027.</p>
      </main>`,
    );

    const current = gate(
      unit,
      { seats: 3, mayor: false },
      [home, currentBioPage],
      NAMES,
      '2026-12-26',
    );
    expect(current.verdict).toBe('seat');
    expect(current.rows).toHaveLength(3);
  });
});

describe('joined-gate core rules', () => {
  it('ignores nav/footer lines and non-governing headings, and supports partial boards when second reader agrees', () => {
    const unit: Unit = { name: 'City of Sampleton', state: 'MN', kind: 'city' };
    const home = makePage(
      'https://www.sampleton.example.gov/',
      'City of Sampleton',
      '<h1>City of Sampleton</h1>',
    );
    const page = makePage(
      'https://www.sampleton.example.gov/council',
      'City Council | City of Sampleton',
      `<nav><p>Library Trustees</p><p>James Johnson</p><p>Mary Miller</p></nav>
       <main>
         <h2>Library Board</h2>
         <p>James Johnson - Trustee</p>
         <p>Mary Miller - Trustee</p>
         <h2>City Council</h2>
         <p>Alice Adams - Council Member</p>
         <p>Bob Baker - Council Member</p>
         <p>Carol Clark - Council Member</p>
       </main>`,
    );
    const second: Second = new Map([
      [person('Alice Adams'), { why: null, role: 'Council Member' }],
      [person('Bob Baker'), { why: null, role: 'Council Member' }],
      [person('Carol Clark'), { why: null, role: 'Council Member' }],
    ]);

    const verdict = gatePage(
      unit,
      { seats: 5, mayor: false },
      page,
      home,
      [home, page],
      NAMES,
      '2026-12-26',
      second,
    );
    expect(verdict.verdict).toBe('part');
    expect(verdict.rows.map((r) => r.name)).toEqual(['Alice Adams', 'Bob Baker', 'Carol Clark']);
  });

  it('rejects a town council printed on a special district site', () => {
    const unit: Unit = {
      name: 'Norwood Sanitation District',
      state: 'CO',
      kind: 'special_district',
    };
    const home = makePage(
      'https://www.norwoodsanitation.example.org/',
      'Norwood Sanitation District',
      '<h1>Norwood Sanitation District</h1>',
    );
    const page = makePage(
      'https://www.norwoodsanitation.example.org/board',
      'Board of Directors | Norwood Sanitation District',
      `<main>
        <h1>Board of Directors</h1>
        <p>Alice Adams - Mayor</p>
        <p>Bob Baker - Town Council Member</p>
        <p>Carol Clark - Town Council Member</p>
      </main>`,
    );

    const verdict = gate(unit, { seats: 3, mayor: false }, [home, page], NAMES, '2026-12-26');
    expect(verdict.verdict).toBe('ask');
    expect(verdict.reason).toBe('the list is the board of a town, not of the district');
  });
});

describe('joined-gate wrong-board stops and board-winning rules', () => {
  it('blocks side boards (trustees of public funds, solid waste council, checklist supervisors, road commissioners) while keeping real boards', () => {
    const neTown: Unit = { name: 'Town of Pine Hollow', state: 'VT', kind: 'township' };
    const home = makePage(
      'https://www.pinehollow.example.gov/',
      'Town of Pine Hollow',
      '<h1>Town of Pine Hollow</h1>',
    );
    const trustFundsPage = makePage(
      'https://www.pinehollow.example.gov/trustees-of-public-funds',
      'Trustees of Public Funds | Town of Pine Hollow',
      `<main>
        <h1>Trustees of Public Funds</h1>
        <p>Alice Adams - Trustee</p>
        <p>Bob Baker - Trustee</p>
        <p>Carol Clark - Trustee</p>
      </main>`,
    );
    const wasteCouncilPage = makePage(
      'https://www.pinehollow.example.gov/waste-council',
      'Solid Waste Council | Town of Pine Hollow',
      `<main>
        <h1>Solid Waste Council</h1>
        <p>Alice Adams - Member</p>
        <p>Bob Baker - Member</p>
        <p>Carol Clark - Member</p>
      </main>`,
    );
    const checklistPage = makePage(
      'https://www.pinehollow.example.gov/checklist',
      'Supervisors of the Checklist | Town of Pine Hollow',
      `<main>
        <h1>Supervisors of the Checklist</h1>
        <p>Alice Adams - Supervisor</p>
        <p>Bob Baker - Supervisor</p>
        <p>Carol Clark - Supervisor</p>
      </main>`,
    );

    expect(
      gate(neTown, { seats: 3, mayor: false }, [home, trustFundsPage], NAMES, '2026-12-26').verdict,
    ).not.toBe('seat');
    expect(
      gate(neTown, { seats: 3, mayor: false }, [home, wasteCouncilPage], NAMES, '2026-12-26')
        .verdict,
    ).not.toBe('seat');
    expect(
      gate(neTown, { seats: 3, mayor: false }, [home, checklistPage], NAMES, '2026-12-26').verdict,
    ).not.toBe('seat');

    // A dedicated Cemetery District whose own name contains "Cemetery" still passes.
    const cemeteryDist: Unit = {
      name: 'Pine Hollow Cemetery District',
      state: 'ID',
      kind: 'special_district',
    };
    const cemHome = makePage(
      'https://www.pinehollowcemetery.example.org/',
      'Pine Hollow Cemetery District',
      '<h1>Pine Hollow Cemetery District</h1>',
    );
    const cemBoard = makePage(
      'https://www.pinehollowcemetery.example.org/board',
      'Board of Commissioners | Pine Hollow Cemetery District',
      `<main>
        <h1>Board of Commissioners</h1>
        <p>Alice Adams - Commissioner</p>
        <p>Bob Baker - Commissioner</p>
        <p>Carol Clark - Commissioner</p>
      </main>`,
    );
    expect(
      gate(cemeteryDist, { seats: 3, mayor: false }, [cemHome, cemBoard], NAMES, '2026-12-26')
        .verdict,
    ).toBe('seat');
  });

  it('refuses a member-town school committee on a regional school district site', () => {
    const regional: Unit = {
      name: 'North Valley Regional School District',
      state: 'MA',
      kind: 'school_district',
    };
    const home = makePage(
      'https://www.northvalleyrsd.example.org/',
      'North Valley Regional School District',
      '<h1>North Valley Regional School District</h1>',
    );
    const memberTownPage = makePage(
      'https://www.northvalleyrsd.example.org/meadowbrook-committee',
      'Meadowbrook School Committee | North Valley Regional School District',
      `<main>
        <h1>Meadowbrook School Committee</h1>
        <p>Alice Adams - Member</p>
        <p>Bob Baker - Member</p>
        <p>Carol Clark - Member</p>
      </main>`,
    );

    const refused = gate(
      regional,
      { seats: 3, mayor: false },
      [home, memberTownPage],
      NAMES,
      '2026-12-26',
    );
    expect(refused.verdict).toBe('next');

    // Its own regional school committee passes cleanly.
    const ownCommittee = makePage(
      'https://www.northvalleyrsd.example.org/school-committee',
      'North Valley Regional School Committee',
      `<main>
        <h1>North Valley Regional School Committee</h1>
        <p>Alice Adams - Chair</p>
        <p>Bob Baker - Member</p>
        <p>Carol Clark - Member</p>
      </main>`,
    );
    const passed = gate(
      regional,
      { seats: 3, mayor: false },
      [home, ownCommittee],
      NAMES,
      '2026-12-26',
    );
    expect(passed.verdict).toBe('seat');
  });

  it('requires county disambiguation for namesake units and requires county pages to say county', () => {
    const namesakeWithoutCountyOnPage: Unit = {
      name: 'Town of Cedarville',
      state: 'WI',
      kind: 'township',
      county: 'Fixture County',
      namesake: true,
    };
    const homeNoCounty = makePage(
      'https://www.cedarville.example.gov/',
      'Town of Cedarville',
      '<h1>Town of Cedarville</h1>',
    );
    const boardPage = makePage(
      'https://www.cedarville.example.gov/board',
      'Town Board | Town of Cedarville',
      `<main>
        <h1>Town Board</h1>
        <p>Alice Adams - Chairman</p>
        <p>Bob Baker - Supervisor</p>
        <p>Carol Clark - Supervisor</p>
      </main>`,
    );
    const askSite = gate(
      namesakeWithoutCountyOnPage,
      { seats: 3, mayor: false },
      [homeNoCounty, boardPage],
      NAMES,
      '2026-12-26',
    );
    expect(askSite.verdict).toBe('ask');
    expect(askSite.question).toBe('site');

    const homeWithCounty = makePage(
      'https://www.cedarville.example.gov/',
      'Town of Cedarville, Fixture County, WI',
      '<h1>Town of Cedarville</h1><p>Located in Fixture County, Wisconsin.</p>',
    );
    const passedNamesake = gate(
      namesakeWithoutCountyOnPage,
      { seats: 3, mayor: false },
      [homeWithCounty, boardPage],
      NAMES,
      '2026-12-26',
    );
    expect(passedNamesake.verdict).toBe('seat');

    // A county page must say "county".
    const countyUnit: Unit = { name: 'Fixture County', state: 'OH', kind: 'county' };
    const countyHome = makePage(
      'https://www.fixture.example.gov/',
      'Fixture Government',
      '<h1>Fixture Government</h1>',
    );
    const noCountyWordPage = makePage(
      'https://www.fixture.example.gov/commissioners',
      'Board of Commissioners | Fixture',
      `<main>
        <h1>Board of Commissioners</h1>
        <p>Alice Adams - Commissioner</p>
        <p>Bob Baker - Commissioner</p>
        <p>Carol Clark - Commissioner</p>
      </main>`,
    );
    const missingCounty = gate(
      countyUnit,
      { seats: 3, mayor: false },
      [countyHome, noCountyWordPage],
      NAMES,
      '2026-12-26',
    );
    expect(missingCounty.verdict).toBe('ask');
    expect(missingCounty.reason).toBe('a county page must say county');

    const withCountyWordPage = makePage(
      'https://www.fixture.example.gov/commissioners',
      'Fixture County Board of Commissioners',
      `<main>
        <h1>Fixture County Board of Commissioners</h1>
        <p>Alice Adams - Commissioner</p>
        <p>Bob Baker - Commissioner</p>
        <p>Carol Clark - Commissioner</p>
      </main>`,
    );
    expect(
      gate(
        countyUnit,
        { seats: 3, mayor: false },
        [countyHome, withCountyWordPage],
        NAMES,
        '2026-12-26',
      ).verdict,
    ).toBe('seat');
  });

  it('always counts Chairman as a member so a 5-member township board never passes as 3 seats', () => {
    const township: Unit = { name: 'Oak Ridge Township', state: 'WI', kind: 'township' };
    const home = makePage(
      'https://www.oakridgetwp.example.gov/',
      'Oak Ridge Township',
      '<h1>Oak Ridge Township</h1>',
    );
    const fiveMemberPage = makePage(
      'https://www.oakridgetwp.example.gov/board',
      'Township Board | Oak Ridge Township',
      `<main>
        <h2>Township Board</h2>
        <h3>Chairman of the Board</h3>
        <p>Alice Adams</p>
        <h3>Supervisors</h3>
        <p>Bob Baker</p>
        <p>Carol Clark</p>
        <p>David Davis</p>
        <p>Frank Evans</p>
      </main>`,
    );

    // Against wrong model size 3, Chairman + 4 Supervisors = 5 -> ask size (never false pass).
    const stopped = gate(
      township,
      { seats: 3, mayor: false },
      [home, fiveMemberPage],
      NAMES,
      '2026-12-26',
    );
    expect(stopped.verdict).toBe('ask');
    expect(stopped.question).toBe('size');

    // Against correct model size 5, all 5 including Chairman pass.
    const passed = gate(
      township,
      { seats: 5, mayor: false },
      [home, fiveMemberPage],
      NAMES,
      '2026-12-26',
    );
    expect(passed.verdict).toBe('seat');
    expect(passed.rows).toHaveLength(5);
    expect(passed.rows.find((r) => r.name === 'Alice Adams')?.group).toBe('member');
  });

  it('refuses supervisors, trustees, or commissioners as a New England town board while allowing VT village trustees and NE select boards', () => {
    const nhTown: Unit = { name: 'Town of Birchfield', state: 'NH', kind: 'township' };
    const home = makePage(
      'https://www.birchfieldnh.example.gov/',
      'Town of Birchfield, NH',
      '<h1>Town of Birchfield</h1>',
    );
    const trusteesPage = makePage(
      'https://www.birchfieldnh.example.gov/trustees',
      'Board of Trustees | Town of Birchfield',
      `<main>
        <h1>Board of Trustees</h1>
        <p>Alice Adams - Trustee</p>
        <p>Bob Baker - Trustee</p>
        <p>Carol Clark - Trustee</p>
      </main>`,
    );
    const supervisorsPage = makePage(
      'https://www.birchfieldnh.example.gov/supervisors',
      'Supervisors | Town of Birchfield',
      `<main>
        <h1>Board of Supervisors</h1>
        <p>Alice Adams - Supervisor</p>
        <p>Bob Baker - Supervisor</p>
        <p>Carol Clark - Supervisor</p>
      </main>`,
    );
    const selectBoardPage = makePage(
      'https://www.birchfieldnh.example.gov/select-board',
      'Select Board | Town of Birchfield',
      `<main>
        <h1>Select Board</h1>
        <p>Alice Adams - Selectman</p>
        <p>Bob Baker - Selectman</p>
        <p>Carol Clark - Selectman</p>
      </main>`,
    );

    expect(
      gate(nhTown, { seats: 3, mayor: false }, [home, trusteesPage], NAMES, '2026-12-26').verdict,
    ).not.toBe('seat');
    expect(
      gate(nhTown, { seats: 3, mayor: false }, [home, supervisorsPage], NAMES, '2026-12-26')
        .verdict,
    ).not.toBe('seat');
    expect(
      gate(nhTown, { seats: 3, mayor: false }, [home, selectBoardPage], NAMES, '2026-12-26')
        .verdict,
    ).toBe('seat');

    // A Vermont village (not a town) does have Village Trustees.
    const vtVillage: Unit = { name: 'River Bend village', state: 'VT', kind: 'city' };
    const villageHome = makePage(
      'https://www.riverbendvt.example.gov/',
      'Village of River Bend',
      '<h1>Village of River Bend</h1>',
    );
    const villageTrustees = makePage(
      'https://www.riverbendvt.example.gov/trustees',
      'Village Board of Trustees | River Bend',
      `<main>
        <h1>Board of Trustees</h1>
        <p>Alice Adams - Trustee</p>
        <p>Bob Baker - Trustee</p>
        <p>Carol Clark - Trustee</p>
      </main>`,
    );
    expect(
      gate(
        vtVillage,
        { seats: 3, mayor: false },
        [villageHome, villageTrustees],
        NAMES,
        '2026-12-26',
      ).verdict,
    ).toBe('seat');
  });

  it('treats a Vermont school board clerk as a voting member (16 V.S.A. 561) while treating clerks as hired staff in other states', () => {
    const vtSchool: Unit = {
      name: 'Maple Ridge School District',
      state: 'VT',
      kind: 'school_district',
    };
    const vtHome = makePage(
      'https://www.mapleridgevt.example.org/',
      'Maple Ridge School District',
      '<h1>Maple Ridge School District</h1>',
    );
    const vtBoard = makePage(
      'https://www.mapleridgevt.example.org/board',
      'School Board | Maple Ridge School District',
      `<main>
        <h1>School Board</h1>
        <p>Alice Adams - Chair</p>
        <p>Bob Baker - Vice Chair</p>
        <p>Carol Clark - Member</p>
        <p>David Davis - Board Clerk</p>
      </main>`,
    );

    // Wrong model size 3 must NOT silently drop the VT clerk and pass 3 of 4.
    const wrongSize = gate(
      vtSchool,
      { seats: 3, mayor: false },
      [vtHome, vtBoard],
      NAMES,
      '2026-12-26',
    );
    expect(wrongSize.verdict).toBe('ask');
    expect(wrongSize.question).toBe('size');

    // Correct model size 4 seats all 4 including the VT school board clerk.
    const rightSize = gate(
      vtSchool,
      { seats: 4, mayor: false },
      [vtHome, vtBoard],
      NAMES,
      '2026-12-26',
    );
    expect(rightSize.verdict).toBe('seat');
    expect(rightSize.rows).toHaveLength(4);
    expect(rightSize.rows.find((r) => r.name === 'David Davis')?.group).toBe('member');

    // In Ohio, a school board Clerk is hired staff, not a voting member.
    const ohSchool: Unit = {
      name: 'Maple Ridge Local School District',
      state: 'OH',
      kind: 'school_district',
    };
    const ohBoard = makePage(
      'https://www.mapleridgeoh.example.org/board',
      'Board of Education | Maple Ridge Local School District',
      `<main>
        <h1>Board of Education</h1>
        <p>Alice Adams - President</p>
        <p>Bob Baker - Vice President</p>
        <p>Carol Clark - Member</p>
        <p>David Davis - Clerk</p>
      </main>`,
    );
    const ohHome = makePage(
      'https://www.mapleridgeoh.example.org/',
      'Maple Ridge Local School District',
      '<h1>Maple Ridge Local School District</h1>',
    );
    const ohResult = gate(
      ohSchool,
      { seats: 3, mayor: false },
      [ohHome, ohBoard],
      NAMES,
      '2026-12-26',
    );
    expect(ohResult.verdict).toBe('seat');
    expect(ohResult.rows.map((r) => r.name)).toEqual(['Alice Adams', 'Bob Baker', 'Carol Clark']);
  });

  it('wins boards with title-word surnames (excluding clerk and mayor) and Texas each-board-member headings', () => {
    const namesWithSurnames: Names = {
      given: NAMES.given,
      family: new Set([...NAMES.family, 'ward', 'alderman', 'vice', 'council', 'sheriff']),
    };
    const txSchool: Unit = {
      name: 'Red River Independent School District',
      state: 'TX',
      kind: 'school_district',
    };
    const home = makePage(
      'https://www.redriverisd.example.org/',
      'Red River Independent School District',
      '<h1>Red River Independent School District</h1>',
    );
    const txPage = makePage(
      'https://www.redriverisd.example.org/board',
      'Board of Trustees | Red River ISD',
      `<main>
        <h2>Name and Contact Information for Each Board Member</h2>
        <p>Mary Ward - President</p>
        <p>Sarah Alderman - Vice President</p>
        <p>David Vice - Trustee</p>
        <p>Robert Council - Trustee</p>
        <p>Thomas Sheriff - Trustee</p>
      </main>`,
    );
    const verdict = gate(
      txSchool,
      { seats: 5, mayor: false },
      [home, txPage],
      namesWithSurnames,
      '2026-12-26',
    );
    expect(verdict.verdict).toBe('seat');
    expect(verdict.rows.map((r) => r.name)).toEqual([
      'Mary Ward',
      'Sarah Alderman',
      'David Vice',
      'Robert Council',
      'Thomas Sheriff',
    ]);
  });

  it('wins a run of bare names equal to our seats followed by officers, without relaxing mixed-order guards', () => {
    const township: Unit = { name: 'Clear Creek Township', state: 'IL', kind: 'township' };
    const home = makePage(
      'https://www.clearcreektwp.example.gov/',
      'Clear Creek Township',
      '<h1>Clear Creek Township</h1>',
    );
    const runThenOfficers = makePage(
      'https://www.clearcreektwp.example.gov/officials',
      'Township Board | Clear Creek Township',
      `<main>
        <h1>Township Board</h1>
        <p>Alice Adams</p>
        <p>Bob Baker</p>
        <p>Carol Clark</p>
        <p>Township Clerk</p>
        <p>Grace Green</p>
        <p>Township Treasurer</p>
        <p>Henry Hall</p>
      </main>`,
    );
    const passed = gate(
      township,
      { seats: 3, mayor: false },
      [home, runThenOfficers],
      NAMES,
      '2026-12-26',
    );
    expect(passed.verdict).toBe('seat');
    expect(passed.rows.map((r) => r.name)).toEqual(['Alice Adams', 'Bob Baker', 'Carol Clark']);

    // Mixed-order titles inside a 4-seat board (not an exact leading run) stay safely held.
    const mixedOrder = makePage(
      'https://www.clearcreektwp.example.gov/mixed',
      'Township Board | Clear Creek Township',
      `<main>
        <h1>Township Board</h1>
        <p>Alice Adams</p>
        <p>Bob Baker</p>
        <p>Township Clerk</p>
        <p>Carol Clark</p>
        <p>David Davis</p>
      </main>`,
    );
    const held = gate(
      township,
      { seats: 4, mayor: false },
      [home, mixedOrder],
      NAMES,
      '2026-12-26',
    );
    expect(held.verdict).toBe('ask');
  });

  it('wins headingless pages when member-titled rows equal seats, and name-as-heading cards with titles below', () => {
    const city: Unit = { name: 'City of Sunburst', state: 'CA', kind: 'city' };
    const home = makePage(
      'https://www.sunburst.example.gov/',
      'City of Sunburst',
      '<h1>City of Sunburst</h1>',
    );
    const headinglessPage = makePage(
      'https://www.sunburst.example.gov/people',
      'City of Sunburst',
      `<main>
        <h1>About Us</h1>
        <p>Alice Adams - Mayor</p>
        <p>Bob Baker - Council Member</p>
        <p>Carol Clark - Council Member</p>
        <p>David Davis - Council Member</p>
        <p>Frank Evans - City Manager</p>
      </main>`,
    );
    const fromHeadingless = gate(
      city,
      { seats: 3, mayor: true },
      [home, headinglessPage],
      NAMES,
      '2026-12-26',
    );
    expect(fromHeadingless.verdict).toBe('seat');
    expect(fromHeadingless.rows).toHaveLength(4);

    // Names as headings with titles directly below, even without a board heading.
    const nameHeadingsPage = makePage(
      'https://www.sunburst.example.gov/leaders',
      'Leadership | City of Sunburst',
      `<main>
        <h1>Leadership</h1>
        <h3>Alice Adams</h3>
        <p>Mayor</p>
        <h3>Bob Baker</h3>
        <p>Council Member</p>
        <h3>Carol Clark</h3>
        <p>Council Member</p>
        <h3>David Davis</h3>
        <p>Council Member</p>
      </main>`,
    );
    const fromCards = gate(
      city,
      { seats: 3, mayor: true },
      [home, nameHeadingsPage],
      NAMES,
      '2026-12-26',
    );
    expect(fromCards.verdict).toBe('seat');
    expect(fromCards.rows).toHaveLength(4);
  });

  it('reads town-grouped regional school committees, cuts at a second district, keeps all 15 names, and emits a size question for 16', () => {
    const namesExtended: Names = {
      given: new Set([
        ...NAMES.given,
        'arthur',
        'betty',
        'claire',
        'daniel',
        'edward',
        'fiona',
        'george',
        'hannah',
        'isaac',
        'julia',
      ]),
      family: new Set([
        ...NAMES.family,
        'bennett',
        'carter',
        'ellis',
        'foster',
        'grant',
        'hayes',
        'kelly',
        'morgan',
        'nelson',
        'reed',
      ]),
    };
    const regional: Unit = {
      name: 'Ridge Trail Regional School District',
      state: 'MA',
      kind: 'school_district',
    };
    const home = makePage(
      'https://www.ridgetrailsd.example.org/',
      'Ridge Trail Regional School District',
      '<h1>Ridge Trail Regional School District</h1>',
    );
    const groupedPage = makePage(
      'https://www.ridgetrailsd.example.org/school-committees',
      'School Committees | Ridge Trail Regional School District',
      `<main>
        <h1>Ridge Trail Regional School Committee</h1>
        <p>The Ridge Trail Regional School Committee consists of 16 representatives, two from each of the eight member towns.</p>
        <h3>Ashford</h3>
        <p>Alice Adams</p>
        <p>Bob Baker</p>
        <h3>Birchton</h3>
        <p>Carol Clark</p>
        <p>David Davis</p>
        <h3>Cedarbrook</h3>
        <p>Frank Evans</p>
        <p>Grace Green</p>
        <h3>Deerfield</h3>
        <p>Henry Hayes</p>
        <p>Irene Johnson</p>
        <h3>Elmwood</h3>
        <p>James Jones</p>
        <p>Karen King</p>
        <h3>Fairview</h3>
        <p>Laura Lee</p>
        <p>Mark Martin</p>
        <h3>Glenwood</h3>
        <p>Nancy Miller</p>
        <p>Paul Moore</p>
        <h3>Hillcrest</h3>
        <p>Arthur Bennett</p>
        <h2>Summit Ridge Regional School Committee</h2>
        <h3>Hillcrest</h3>
        <p>Betty Carter</p>
        <p>Claire Ellis</p>
      </main>`,
    );

    const verdict = gate(
      regional,
      { seats: 1, mayor: false },
      [home, groupedPage],
      namesExtended,
      '2026-12-26',
    );
    expect(verdict.verdict).toBe('ask');
    expect(verdict.question).toBe('size');
    expect(verdict.pageSeats).toBe(16);
    expect(verdict.sizeQuestion?.namesCount).toBe(15);
    expect(verdict.sizeQuestion?.pageSeats).toBe(16);
    // All 15 names preserved in dropped (none dropped, and none from Summit Ridge).
    expect(verdict.dropped).toHaveLength(15);
    expect(verdict.dropped.some((r) => r.name === 'Betty Carter')).toBe(false);
    expect(verdict.dropped.some((r) => r.name === 'Claire Ellis')).toBe(false);
  });
});
