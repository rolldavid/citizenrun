// The member parsers over one saved page per family (made-up pages in each family's markup), the
// name, seat and term readers, and the personal-data guard.
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { BODY_FIXTURES, bodyFixtureHtml } from './__fixtures__/zz-bodies.ts';
import type { BodyFixture } from './__fixtures__/zz-bodies.ts';
import { readBodyPage, readByCode } from './index.ts';
import type { BodyPageRead } from './index.ts';
import { memberName, readMembers, roleOfTitle, seatKey, seatLabelOf } from './members.ts';
import { notAfter, termFromText, writtenDate } from './terms.ts';

const TODAY = '2026-12-14';

function read(name: BodyFixture, role: BodyPageRead['role'] = 'members') {
  return readBodyPage({
    url: BODY_FIXTURES[name].url,
    html: bodyFixtureHtml(name),
    role,
    today: TODAY,
  });
}

function summary(page: BodyPageRead) {
  return page.members.map((m) => ({
    name: m.name.full,
    role: m.role,
    seat: m.seat,
    start: m.termStart,
    end: m.termEnd,
    page: m.memberPage,
  }));
}

/** Every quote of the page is in its main text and holds no contact data. */
function expectQuotesClean(page: BodyPageRead, html: string) {
  const keys = textKeys(extractHtmlText(html));
  for (const member of page.members) {
    for (const quote of [member.quote, member.termQuote]) {
      if (quote === null) continue;
      expect(looksPersonal(quote)).toBe(false);
      expect(isQuoteGrounded(quote, keys)).toBe(true);
    }
    expect(member.memberPage ?? '').not.toMatch(/mailto|@/);
  }
}

describe('the Legistar member grid', () => {
  const page = read('legistar');

  it('reads each member with the seat in the title, the start and end dates and the person page', () => {
    expect(page.family).toBe('legistar');
    expect(summary(page)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'District 1',
        start: '2023-01-03',
        end: '2027-01-05',
        page: 'https://fixturecity.legistar.com/PersonDetail.aspx?ID=101&GUID=AAAA',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 2',
        start: '2025-01-02',
        end: '2029-01-04',
        page: 'https://fixturecity.legistar.com/PersonDetail.aspx?ID=102&GUID=BBBB',
      },
      {
        name: 'Dana Okafor-Reyes',
        role: 'member',
        seat: 'District 3',
        start: '2023-01-03',
        end: '2027-01-05',
        page: 'https://fixturecity.legistar.com/PersonDetail.aspx?ID=103&GUID=CCCC',
      },
      {
        name: 'Emery Vance',
        role: 'member',
        seat: 'District 4',
        start: '2019-01-07',
        end: '2023-01-02',
        page: 'https://fixturecity.legistar.com/PersonDetail.aspx?ID=104&GUID=DDDD',
      },
    ]);
  });

  it('quotes the row up to the term cells and never the e-mail cell; the clerk is not a member', () => {
    const [first] = page.members;
    expect(first?.quote).toBe('Avery Quill | Council President, District 1');
    expect(first?.termQuote).toBe(
      'Avery Quill | Council President, District 1 | 1/3/2023 | 1/5/2027',
    );
    expect(page.counts['member_not_a_member']).toBe(1);
    expectQuotesClean(page, bodyFixtureHtml('legistar'));
    expect(readByCode(page)).toBe(true);
  });
});

describe('the CivicPlus directory listing', () => {
  const page = read('civicplusDirectory');

  it('reads last-first names, the title cell and the directory entry page, and skips the clerk', () => {
    expect(page.family).toBe('civicplus_directory');
    expect(summary(page).map((m) => [m.name, m.seat, m.page])).toEqual([
      [
        'Casey Thornbury',
        'District 1',
        'https://www.fixturecounty.example.gov/Directory.aspx?EID=21',
      ],
      [
        'Morgan Lindqvist',
        'District 2',
        'https://www.fixturecounty.example.gov/Directory.aspx?EID=22',
      ],
      ['Quinn Harrow', 'District 3', 'https://www.fixturecounty.example.gov/Directory.aspx?EID=23'],
    ]);
    expect(page.members[2]?.title).toBe('Chair, District 3');
    expect(page.members[0]?.quote).toBe('Thornbury, Casey | Commissioner, District 1');
    expectQuotesClean(page, bodyFixtureHtml('civicplusDirectory'));
  });
});

describe('the h-card staff widget', () => {
  const page = read('civicplusWidget', 'home');

  it('reads the mayor, the members and their term ends; a link off the site is no member page', () => {
    expect(page.family).toBe('hcard');
    expect(summary(page)).toEqual([
      {
        name: 'Harper Lune',
        role: 'mayor',
        seat: null,
        start: null,
        end: null,
        page: 'https://www.fixturetown.example.gov/Directory.aspx?EID=31',
      },
      {
        name: 'Jordan Pike',
        role: 'member',
        seat: null,
        start: null,
        end: '2027-12',
        page: 'https://www.fixturetown.example.gov/Directory.aspx?EID=32',
      },
      {
        name: 'Kendall Ashby',
        role: 'member',
        seat: null,
        start: null,
        end: '2025-12',
        page: 'https://www.fixturetown.example.gov/Directory.aspx?EID=33',
      },
      { name: 'Logan Reese', role: 'member', seat: null, start: null, end: null, page: null },
    ]);
    expect(page.members[1]?.termQuote).toBe(
      'Jordan Pike Council Member Term expires December 2027',
    );
    expect(page.counts['member_not_a_member']).toBe(1);
    expectQuotesClean(page, bodyFixtureHtml('civicplusWidget'));
  });
});

describe('the Finalsite constituent directory', () => {
  const page = read('finalsite');

  it('reads titles, seats, term ranges and profile pages; a student representative is not a member', () => {
    expect(page.family).toBe('finalsite');
    expect(summary(page).map((m) => [m.name, m.seat, m.start, m.end])).toEqual([
      ['Morgan Ellery', 'District 4', '2022', '2026'],
      ['Reese Calloway', 'District 2', '2024', '2028'],
      ['Tatum Greer', null, '2024', '2028'],
    ]);
    expect(page.members[0]?.title).toBe('Board Chair, District 4');
    expect(page.members[0]?.memberPage).toBe(
      'https://www.fixtureschools.example.org/board-of-education/board-members/~board/members/post/morgan-ellery',
    );
    expect(page.counts['member_not_a_member']).toBe(1);
    expectQuotesClean(page, bodyFixtureHtml('finalsite'));
  });
});

describe('a headed member table', () => {
  const page = read('table');

  it('reads the division column with its header as the seat kind and the term-expires column', () => {
    expect(page.family).toBe('table');
    expect(summary(page).map((m) => [m.name, m.seat, m.end, m.page])).toEqual([
      [
        'Sloane Brandt',
        'Division 1',
        '2026-12',
        'https://www.fixturevalleywater.example.org/directors/sloane-brandt',
      ],
      ['Wren Halvorsen', 'Division 2', '2028-12', null],
      ['Ellis Nakamura', 'Division 3', '2026-12', null],
      ['Marlowe Fitch', null, '2028-12', null],
    ]);
    expect(page.members.every((m) => m.title === 'Director')).toBe(true);
    // The phone column is never part of a quote.
    expect(page.members[0]?.termQuote).toBe('Sloane Brandt | 1 | December 2026');
    expectQuotesClean(page, bodyFixtureHtml('table'));
  });
});

describe('the personal-data guard and the page limits', () => {
  it('drops a member whose only title is separated from the name by a contact line', () => {
    const html = `<main><div class="h-card"><span class="p-name">Parker Yoon</span>
      <div>parker@fixture.example.gov</div><div class="p-job-title">Council Member</div></div></main>`;
    const list = readMembers(
      html,
      'https://www.fixture.example.gov/council',
      textKeys(extractHtmlText(html)),
    );
    expect(list.members).toEqual([]);
    expect(list.skipped.not_a_member).toBe(1);
  });

  it('reads nothing from a page that lists more people than any body has', () => {
    const rows = Array.from(
      { length: 80 },
      (_, i) =>
        `<tr><td>Person Fixture${'abcdefghijklmnopqrstuvwxyz'.charAt(i % 26)}${'abcdefghijklmnopqrstuvwxyz'.charAt(Math.floor(i / 26))}</td><td>Board Member</td></tr>`,
    ).join('');
    const html = `<main><table><tr><th>Name</th><th>Title</th></tr>${rows}</table></main>`;
    const list = readMembers(
      html,
      'https://www.fixture.example.gov/staff',
      textKeys(extractHtmlText(html)),
    );
    expect(list.tooMany).toBe(true);
    expect(list.members).toEqual([]);
  });

  it('reads no member from a page without a member list, and such a members page is not read by code', () => {
    const html = '<main><h1>City Council</h1><p>The council has seven members.</p></main>';
    const page = readBodyPage({
      url: 'https://www.fixture.example.gov/council',
      html,
      role: 'members',
      today: TODAY,
    });
    expect(page.members).toEqual([]);
    expect(readByCode(page)).toBe(false);
  });
});

describe('names, seats and roles', () => {
  it.each([
    ['Mayor Harper Lune', 'Harper Lune', ['Mayor']],
    ['Thornbury, Casey', 'Casey Thornbury', []],
    ['Emery Vance, Jr.', 'Emery Vance Jr.', []],
    ['Quinn Harrow, Chair', 'Quinn Harrow', ['Chair']],
    ['Dr. Tatum Greer', 'Tatum Greer', []],
    ['Councilmember Blake Marrow (District 2)', 'Blake Marrow', ['Councilmember', 'District 2']],
    ['Hon. Dana Okafor-Reyes', 'Dana Okafor-Reyes', []],
  ])('%s', (raw, full, titles) => {
    const named = memberName(raw);
    expect(named?.name.full).toBe(full);
    expect(named?.titles).toEqual(titles);
  });

  it('refuses text that is not a name', () => {
    expect(memberName('Board of Commissioners')).toBeNull();
    expect(memberName('Contact Us')).toBeNull();
    expect(memberName('555-0100')).toBeNull();
  });

  it.each([
    ['Council Member, District 3', 'District 3'],
    ['Ward 2 Alderman', 'Ward 2'],
    ['Position No. 8', 'Position 8'],
    ['Seat A', 'Seat A'],
    ['District Three', 'District Three'],
    ['At-Large Council Member', 'At Large'],
    ['Position 1 (At Large)', 'Position 1'],
    ['Council Member', null],
    ['Commissioner, Place of Business', null],
  ])('the seat of %s is %s', (text, label) => {
    expect(seatLabelOf(text)).toBe(label);
  });

  it('compares seats by their identifier', () => {
    expect(seatKey('District 3')).toBe('3');
    expect(seatKey('District Three')).toBe('3');
    expect(seatKey('Ward 03')).toBe('3');
    expect(seatKey('3')).toBe('3');
    expect(seatKey('Seat A')).toBe('a');
    expect(seatKey('At Large')).toBe('at-large');
    expect(seatKey('Downtown')).toBeNull();
  });

  it.each([
    ['Mayor', null, 'mayor'],
    ['County Executive', null, 'executive'],
    ['Mayor Pro Tem', null, 'member'],
    ['Board President', null, 'member'],
    ['Trustee', null, 'member'],
    ['City Clerk', null, null],
    ['Director of Finance', null, null],
    ['Student Representative', null, null],
    ['', 'District 2', 'member'],
    ['', null, null],
  ] as const)('the role of %s', (title, seat, role) => {
    expect(roleOfTitle(title, seat)).toBe(role);
  });
});

describe('term dates as written', () => {
  it.each([
    ['1/5/2027', '2027-01-05'],
    ['01/05/27', '2027-01-05'],
    ['December 2026', '2026-12'],
    ['Dec. 31, 2026', '2026-12-31'],
    ['12/2026', '2026-12'],
    ['2026', '2026'],
    ['2026-11-03', '2026-11-03'],
    ['2/30/2026', null],
    ['Spring 2026', null],
    ['1850', null],
  ])('%s reads as %s', (raw, value) => {
    expect(writtenDate(raw)).toBe(value);
  });

  it.each([
    ['Term: 2022 – 2026', { start: '2022', end: '2026' }],
    ['Term of Office: January 2023 to December 2026', { start: '2023-01', end: '2026-12' }],
    ['Term expires December 2027', { start: null, end: '2027-12' }],
    ['Term Ends: 12/31/2026', { start: null, end: '2026-12-31' }],
    ['Serving through 2027', { start: null, end: '2027' }],
    [
      'Took office January 3, 2023; term expires January 5, 2027',
      { start: '2023-01-03', end: '2027-01-05' },
    ],
    ['2023-2027', { start: '2023', end: '2027' }],
    ['Resident since 1990', null],
    ['Term: 2027 – 2023', null],
  ])('%s', (raw, term) => {
    expect(termFromText(raw)).toEqual(term);
  });

  it('compares written dates at the precision both have', () => {
    expect(notAfter('2026', '2026-12-31')).toBe(true);
    expect(notAfter('2027-01', '2026-12-31')).toBe(false);
  });
});
