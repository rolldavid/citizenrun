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
