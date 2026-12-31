// The member parsers over one saved page per family (made-up pages in each family's markup), the
// name, seat and term readers, and the personal-data guard.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { BODY_FIXTURES, bodyFixtureHtml } from './__fixtures__/zz-bodies.ts';
import type { BodyFixture } from './__fixtures__/zz-bodies.ts';
import { readBodyPage, readByCode } from './index.ts';
import type { BodyPageRead } from './index.ts';
import {
  memberName,
  parseStreamlineCardTerm,
  readMembers,
  roleOfTitle,
  seatKey,
  seatLabelOf,
} from './members.ts';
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

describe('repeated council labels', () => {
  const url = 'https://www.fixturecity.example.gov/council';
  const heading = '<h1>City Council Members</h1>';
  const ward = '<li><a href="/ward-one">Avery Quill - Ward 1</a></li>';
  const large = '<li>Blake Marrow – Member At Large</li>';
  const extra = '<li>Dana Okafor-Reyes - Member At Large</li>';
  const list = `<ul>${ward}${large}${extra}</ul>`;
  const page = (html: string) => readBodyPage({ html, url, role: 'home', today: TODAY });

  it('reads separate ward and at-large seats with their own grounded quotes and links', () => {
    const html = `<main>${heading}${list}</main>`;
    const read = page(html);
    expect(read.family).toBe('council_roster');
    expect(read.members.map((m) => [m.name.full, m.seat, m.memberPage, m.quote])).toEqual([
      [
        'Avery Quill',
        'Ward 1',
        'https://www.fixturecity.example.gov/ward-one',
        'Avery Quill - Ward 1',
      ],
      ['Blake Marrow', 'At Large', null, 'Blake Marrow – Member At Large'],
      ['Dana Okafor-Reyes', 'At Large', null, 'Dana Okafor-Reyes - Member At Large'],
    ]);
    expectQuotesClean(read, html);
  });

  it('reads seat-first links without adopting outside pages or contact fields', () => {
    const html = `<main><h2>City Council</h2><ol>
      <li><div><a href="https://outside.example.org/">Ward 1, Avery M. Quill</a></div></li>
      <li><div><a href="/at-large">At-Large, Blake Marrow</a></div></li>
      <li>Ward 2, Dana Okafor-Reyes 555-0100</li>
      <li>Ward 3, Contact Staff</li>
      <li>Ward 4, Emery Vance and Harper Lune</li>
      <li>Ward 5, Casey T.</li>
    </ol></main>`;
    const read = page(html);
    expect(read.members.map((m) => [m.name.full, m.seat, m.memberPage])).toEqual([
      ['Avery M. Quill', 'Ward 1', null],
      ['Blake Marrow', 'At Large', 'https://www.fixturecity.example.gov/at-large'],
    ]);
    expectQuotesClean(read, html);
  });

  it('accepts complete repeated headings or titled paragraphs, never an isolated mention', () => {
    const read = page(`<main>${heading}<h3>Council At Large: Avery Quill</h3>
      <h3>Council At Large: Blake Marrow</h3></main>`);
    expect(read.members.map((m) => m.seat)).toEqual(['At Large', 'At Large']);
    const named =
      page(`<main>${heading}<p><a href="/one"><strong>Councilman Avery Quill</strong></a></p>
      <p>Councilwoman Blake Marrow</p></main>`);
    expect(named.members.map((m) => m.seat)).toEqual([null, null]);
    expect(page(`<main>${heading}<p>Councilman Avery Quill</p></main>`).members).toEqual([]);
  });

  it.each([
    list,
    `<h1>Former Council Members</h1>${list}`,
    `${heading}<h2>Candidates</h2>${list}`,
    `${heading}<h2>2017–2021</h2><p>Councilman Avery Quill</p><p>Councilwoman Blake Marrow</p>`,
    `${heading}<h2>Council Staff</h2>${list}`,
    `${heading}<nav>${list}</nav>`,
    `${heading}<div hidden>${list}</div>`,
    `${heading}<ul>${ward}${large}<li>Ward 1, Emery Vance</li></ul>`,
    `${heading}<ul>${ward}${large}<li>Ward 2, Avery Quill</li></ul>`,
    `${heading}<ul>${ward}<li>Ward 2</li><li>Blake Marrow</li></ul>`,
    `${heading}<ul>${ward}${large}<li>Ward 2, Emery Van`,
  ])('does not claim an ambiguous or incomplete roster (%#)', (body) => {
    const read = page(`<main>${body}</main>`);
    expect(read.members).toEqual([]);
    expect(readByCode(read)).toBe(false);
  });

  it('retains explicit titles across subheadings but never carries a bare ward into them', () => {
    const html = `<main>${heading}<h2>Representatives</h2>
    <p>Avery Quill<br>At-Large Councilman</p>
    <p><strong>Council Member</strong><br>Blake Marrow</p>
    <p>Ward 1<br>Dana Okafor-Reyes</p>
    <p>Emery Vance<br>At-Large Councilman<br>Term ended 2019</p>
    <p>First Last Phone<br>Council Member</p>
    <h3>Staff</h3>
    <p>Casey Thornbury<br>Council Member</p>
    </main>`;
    const read = page(html);
    expect(read.members.map((m) => [m.name.full, m.seat, m.title])).toEqual([
      ['Avery Quill', 'At Large', 'At-Large Councilman'],
      ['Blake Marrow', null, 'Council Member'],
    ]);
    expectQuotesClean(read, html);
  });

  it('only reads complete two-line names and seats within a single paragraph', () => {
    const html = `<main>${heading}<p>Avery Quill<br>Ward 1</p><p>Ward 2<br>Blake Marrow</p>
    <p>Ward 3</p><p>Emery Vance</p><p>Ward 4<br>Public Records</p></main>`;
    expect(page(html).members.map((m) => m.seat)).toEqual(['Ward 1', 'Ward 2']);
  });

  it('separates sibling office headings and stops at the committee directory', () => {
    const html = `<main><h1>City Council</h1><h2>Office of the Clerk</h2>
    <h2>Current Council Members and Committees</h2>
    <h3>President: Casey Thornbury</h3>
    <h3>Clerk of Council: Harper Lune</h3>
    <h3>First Ward Representative: Avery M. Quill</h3>
    <h3>Second Ward: Blake Marrow</h3>
    <h3>Council At Large: Dana Okafor-Reyes Jr.</h3>
    <h2>Committees</h2><h3>Third Ward: Emery Vance</h3></main>`;
    const read = page(html);
    expect(read.members.map((m) => [m.name.full, m.title, m.seat])).toEqual([
      ['Avery M. Quill', 'First Ward Representative', 'Ward 1'],
      ['Blake Marrow', 'Second Ward', 'Ward 2'],
      ['Dana Okafor-Reyes Jr.', 'Council At Large', 'At Large'],
    ]);
    expectQuotesClean(read, html);
    expect(page(html.replace('Second Ward', 'Ward 1')).members).toEqual([]);
    expect(page(html.replace('Current Council', 'Former Council')).members).toEqual([]);
  });

  it('requires two independently grounded entries and respects existing parser priority', () => {
    const html = `<main>${heading}${list}</main>`;
    expect(
      readMembers(html, url, textKeys('City Council Members Avery Quill - Ward 1')).members,
    ).toEqual([]);
    const card =
      '<div class="h-card"><p class="p-name">Emery Vance</p><p class="p-role">Council Member</p></div>';
    expect(page(`<main>${heading}${list}${card}</main>`).family).toBe('hcard');
  });

  it('reads numbered places, districts, positions, county commissions, boards of trustees and aldermen', () => {
    const txPlaces = page(
      `<main><h1>City Council</h1><ul>
        <li>Place 1: Avery Quill</li>
        <li>Place 2: Blake Marrow</li>
        <li>Place 3: Dana Okafor-Reyes</li>
      </ul></main>`,
    );
    expect(txPlaces.family).toBe('council_roster');
    expect(txPlaces.members.map((m) => [m.name.full, m.seat])).toEqual([
      ['Avery Quill', 'Place 1'],
      ['Blake Marrow', 'Place 2'],
      ['Dana Okafor-Reyes', 'Place 3'],
    ]);

    const commission = page(
      `<main><h1>Board of County Commissioners</h1><ul>
        <li>District 1 - Avery Quill</li>
        <li>District 2 - Blake Marrow</li>
        <li>District 3 - Dana Okafor-Reyes</li>
      </ul></main>`,
    );
    expect(commission.family).toBe('council_roster');
    expect(commission.members.map((m) => [m.name.full, m.seat])).toEqual([
      ['Avery Quill', 'District 1'],
      ['Blake Marrow', 'District 2'],
      ['Dana Okafor-Reyes', 'District 3'],
    ]);

    const trustees = page(
      `<main><h1>Village Board of Trustees</h1>
        <p>Trustee Avery Quill</p>
        <p>Trustee Blake Marrow</p>
      </main>`,
    );
    expect(trustees.family).toBe('council_roster');
    expect(trustees.members.map((m) => m.name.full)).toEqual(['Avery Quill', 'Blake Marrow']);

    const formerCommission = page(
      `<main><h1>Former County Commissioners</h1><ul>
        <li>District 1 - Avery Quill</li>
        <li>District 2 - Blake Marrow</li>
      </ul></main>`,
    );
    expect(formerCommission.members).toEqual([]);
  });
});

describe('council member lists with an explicit mayor', () => {
  const page = (body: string) =>
    readBodyPage({
      html: '<main>' + body + '</main>',
      url: 'https://www.fixturecity.example.gov/council',
      role: 'home',
      today: TODAY,
    });
  const heading = '<h1>City Council</h1><h2>Meetings</h2><p>Thursday</p><h2>Members</h2>';
  const mayor = '<li><a href="/mayor">Avery Quill</a>, Mayor<br>Term expires: April 2030</li>';
  const first = '<li>Blake Marrow, District 1 Council Member<br>Term expires: April 2027</li>';
  const second = '<li>Harper Lune, District 2 Council Member</li>';
  const rows = mayor + first + second;
  const list = (items: string) => heading + '<ul>' + items + '</ul>';
  it('keeps each title, person and date on the same grounded row', () => {
    const body = list(rows);
    const r = page(body);
    expect(r.members.map((m) => [m.name.full, m.role, m.seat, m.termEnd])).toEqual([
      ['Avery Quill', 'mayor', null, '2030-04'],
      ['Blake Marrow', 'member', 'District 1', '2027-04'],
      ['Harper Lune', 'member', 'District 2', null],
    ]);
    expect(r.members[0]?.memberPage).toBe('https://www.fixturecity.example.gov/mayor');
    expectQuotesClean(r, '<main>' + body + '</main>');
  });
  it('holds back every ambiguous district even when one duplicate has an extra line', () => {
    const r = page(
      list(rows + '<li>Dana Okafor, District 1 Council Member<br>Additional note</li>'),
    );
    expect(r.members.map((m) => m.seat)).toEqual([null, 'District 2']);
  });
  it.each([
    list(rows + mayor.replace('Avery Quill', 'Dana Okafor')),
    list(rows.replace('Harper Lune', 'Avery Quill')),
    list(rows.replace('April 2030', 'no date supplied')),
    list(rows.replace('Mayor', 'Mayor Pro Tem')),
    list(rows.replace('Mayor', 'Mayor-elect')),
    list(rows.replace('Avery Quill', 'Contact Staff')),
    list(rows.replace('<li>', '<li hidden>')),
    list(rows).replace('Members', 'Candidates'),
    list(rows).replace('Members', 'Past Members'),
    list(rows).replace('Meetings', '2019 Meetings'),
    list(rows).replace('City Council', 'Public Works'),
    list(rows).replace('</ul>', ''),
    list(rows).replace('<ul>', '<nav><ul>').replace('</ul>', '</ul></nav>'),
    list(mayor + first),
    list(mayor + first + second.replace('District 2', 'District 1')),
  ])('rejects an incomplete or unsafe roster %#', (body) => {
    expect(page(body).members).toEqual([]);
  });
});

describe('td-header tables and expanded table headers', () => {
  const url = 'https://www.fixturecity.example.gov/council';
  const page = (html: string) => readBodyPage({ html, url, role: 'members', today: TODAY });

  it('reads a table whose header row uses td cells and excludes the header row from members', () => {
    const html = `<main><h1>City Council</h1><table>
      <tr><td><strong>Name</strong></td><td><strong>Title</strong></td><td><strong>Council District #</strong></td><td><strong>Current Term Expires</strong></td><td><strong>Email</strong></td></tr>
      <tr><td><a href="/council/quill">Avery Quill</a></td><td>Mayor</td><td></td><td>December 2028</td><td>aquill@fixture.example.gov</td></tr>
      <tr><td>Blake Marrow</td><td>Councilmember</td><td>1</td><td>December 2026</td><td>bmarrow@fixture.example.gov</td></tr>
      <tr><td>Dana Okafor-Reyes</td><td>Councilmember</td><td>2</td><td>December 2028</td><td>dokafor@fixture.example.gov</td></tr>
    </table></main>`;
    const read = page(html);
    expect(read.family).toBe('table');
    expect(read.counts['member_unreadable_name']).toBeUndefined();
    expect(read.counts['member_not_a_member']).toBeUndefined();
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'mayor',
        seat: null,
        start: null,
        end: '2028-12',
        page: 'https://www.fixturecity.example.gov/council/quill',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 1',
        start: null,
        end: '2026-12',
        page: null,
      },
      {
        name: 'Dana Okafor-Reyes',
        role: 'member',
        seat: 'District 2',
        start: null,
        end: '2028-12',
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it('reads thead td headers, banner-prefixed tables, and expanded column names', () => {
    const html = `<main><table>
      <thead>
        <tr><td colspan="5">Board of Supervisors</td></tr>
        <tr><td>Supervisor Name</td><td>Title / District</td><td>First Elected</td><td>End of Term</td><td>Phone</td></tr>
      </thead>
      <tbody>
        <tr><td>Avery Quill</td><td>Chair, Supervisorial District 1</td><td>11/05/2020</td><td>12/31/2028</td><td>(555) 010-1001</td></tr>
        <tr><td>Blake Marrow</td><td>Vice Chair, District 2</td><td>11/08/2022</td><td>12/31/2026</td><td>(555) 010-1002</td></tr>
      </tbody>
    </table></main>`;
    const read = page(html);
    expect(read.family).toBe('table');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'District 1',
        start: '2020-11-05',
        end: '2028-12-31',
        page: null,
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 2',
        start: '2022-11-08',
        end: '2026-12-31',
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it('supports expanded name, title, seat, start, and end header variants', () => {
    const html = `<main><table>
      <tr><td>Alderperson</td><td>Office Title</td><td>District Represented</td><td>Date Sworn In</td><td>Expires On</td></tr>
      <tr><td>Avery Quill</td><td>Mayor Pro Tem</td><td>1</td><td>01/03/2023</td><td>01/05/2027</td></tr>
      <tr><td>Blake Marrow</td><td>Alderperson</td><td>2</td><td>01/03/2023</td><td>01/05/2027</td></tr>
    </table></main>`;
    const read = page(html);
    expect(read.family).toBe('table');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'District 1',
        start: '2023-01-03',
        end: '2027-01-05',
        page: null,
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 2',
        start: '2023-01-03',
        end: '2027-01-05',
        page: null,
      },
    ]);
    expectQuotesClean(read, html);

    const trusteeHtml = `<main><table>
      <tr><th>Incumbent</th><th>Board Role</th><th>Trustee Area</th><th>Term Ending</th></tr>
      <tr><td>Dana Okafor-Reyes</td><td>Trustee</td><td>3</td><td>2028</td></tr>
      <tr><td>Emery Vance</td><td>Trustee</td><td>4</td><td>2026</td></tr>
    </table></main>`;
    const trusteeRead = page(trusteeHtml);
    expect(trusteeRead.family).toBe('table');
    expect(summary(trusteeRead).map((m) => [m.name, m.seat, m.end])).toEqual([
      ['Dana Okafor-Reyes', 'Area 3', '2028'],
      ['Emery Vance', 'Area 4', '2026'],
    ]);
    expectQuotesClean(trusteeRead, trusteeHtml);

    const representingHtml = `<main><table>
      <tr><td>Elected Official</td><td>Representing</td><td>Term Began</td></tr>
      <tr><td>Harper Lune</td><td>Ward 1</td><td>2024</td></tr>
      <tr><td>Casey Thornbury</td><td>At-Large</td><td>2024</td></tr>
    </table></main>`;
    const repRead = page(representingHtml);
    expect(repRead.family).toBe('table');
    expect(summary(repRead).map((m) => [m.name, m.seat, m.start])).toEqual([
      ['Harper Lune', 'Ward 1', '2024'],
      ['Casey Thornbury', 'At Large', '2024'],
    ]);
    expectQuotesClean(repRead, representingHtml);

    const selectboardHtml = `<main><table>
      <tr><td>Selectboard</td><td>Position Held</td><td>Date Elected</td></tr>
      <tr><td>Morgan Lindqvist</td><td>Chair</td><td>03/05/2024</td></tr>
      <tr><td>Quinn Harrow</td><td>Selectperson</td><td>03/07/2023</td></tr>
    </table></main>`;
    const sbRead = page(selectboardHtml);
    expect(sbRead.family).toBe('table');
    expect(summary(sbRead).map((m) => [m.name, m.start])).toEqual([
      ['Morgan Lindqvist', '2024-03-05'],
      ['Quinn Harrow', '2023-03-07'],
    ]);
    expectQuotesClean(sbRead, selectboardHtml);
  });

  it.each([
    '<table><tr><td>Name</td><td>Email</td><td>Phone</td></tr><tr><td>Avery Quill</td><td>a@fixture.example.gov</td><td>555-0101</td></tr></table>',
    '<table><tr><td>Name</td><td>Committee Role</td></tr><tr><td>Avery Quill</td><td>Chair</td></tr></table>',
    '<table><tr><td>Office</td><td>Monthly</td></tr><tr><td>Council Member</td><td>$600</td></tr></table>',
    '<table><tr><td>Mayor</td><td>Avery Quill</td></tr><tr><td>District 1</td><td>Blake Marrow</td></tr></table>',
  ])('does not falsely parse non-roster or contact-only td tables (%#)', (tableHtml) => {
    const read = page(`<main>${tableHtml}</main>`);
    expect(read.members).toEqual([]);
  });
});

describe('definition-list rosters', () => {
  const url = 'https://www.fixturecity.example.gov/council';
  const page = (html: string) => readBodyPage({ html, url, role: 'members', today: TODAY });

  it('reads dt=seat/title and dd=name with optional term and profile links', () => {
    const html = `<main><h1>Mayor and City Council</h1><dl>
      <dt>Mayor</dt><dd><a href="/council/mayor">Avery Quill</a><br>Term expires: December 2028</dd>
      <dt>District 1</dt><dd>Blake Marrow</dd>
      <dt>Council Member - Seat 3</dt><dd>Dana Okafor-Reyes<br>Term: 2024 - 2028<br>dokafor@fixture.example.gov</dd>
      <dt>City Clerk</dt><dd>Casey Thornbury</dd>
    </dl></main>`;
    const read = page(html);
    expect(read.family).toBe('council_roster');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'mayor',
        seat: null,
        start: null,
        end: '2028-12',
        page: 'https://www.fixturecity.example.gov/council/mayor',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 1',
        start: null,
        end: null,
        page: null,
      },
      {
        name: 'Dana Okafor-Reyes',
        role: 'member',
        seat: 'Seat 3',
        start: '2024',
        end: '2028',
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it('reads dt=name and dd=seat/title including html5 div-wrapped dl groups and skips contact dds', () => {
    const html = `<main><h1>Board of County Commissioners</h1><dl>
      <div>
        <dt><a href="/d1">Avery Quill</a></dt>
        <dd>Commissioner, District 1</dd>
        <dd>Term: 2023 - 2027</dd>
        <dd>aquill@fixture.example.gov</dd>
      </div>
      <div>
        <dt>Blake Marrow</dt>
        <dd>Commissioner, District 2</dd>
        <dd>(555) 010-2002</dd>
      </div>
    </dl></main>`;
    const read = page(html);
    expect(read.family).toBe('council_roster');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'District 1',
        start: '2023',
        end: '2027',
        page: 'https://www.fixturecity.example.gov/d1',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 2',
        start: null,
        end: null,
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it.each([
    '<dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl>',
    '<h1>Former City Council</h1><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl>',
    '<h1>City Council</h1><h2>Committees</h2><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl>',
    '<h1>City Council</h1><h2>2020-2024</h2><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl>',
    '<h1>City Council</h1><aside><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl></aside>',
    '<h1>City Council</h1><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 1</dt><dd>Blake Marrow</dd></dl>',
    '<h1>City Council</h1><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Avery Quill</dd></dl>',
    '<h1>City Council</h1><dl><dt>District 1</dt><dd>aquill@fixture.example.gov</dd><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl>',
    '<h1>City Council</h1><dl><dt>District 1</dt><dd>Avery Quill</dd></dl>',
    '<h1>City Council</h1><del><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl></del>',
  ])('rejects unsafe, unheaded, archived, duplicate, or singleton dl rosters (%#)', (body) => {
    expect(page(`<main>${body}</main>`).members).toEqual([]);
  });
});

describe('heading-pair and profile-card rosters', () => {
  const url = 'https://www.fixturecity.example.gov/council';
  const page = (html: string) => readBodyPage({ html, url, role: 'members', today: TODAY });

  it('reads flat heading=seat/title + adjacent element=name pairs with terms', () => {
    const html = `<main><h1>City Commission</h1>
      <h2>Mayor</h2>
      <p><a href="/commission/mayor">Avery Quill</a></p>
      <p>Term expires December 2028</p>
      <h2>District 1</h2>
      <p>Blake Marrow</p>
      <p>Term: 2024 - 2028</p>
      <h2>Ward 3 Commissioner</h2>
      <p>Dana Okafor-Reyes</p>
    </main>`;
    const read = page(html);
    expect(read.family).toBe('council_roster');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'mayor',
        seat: null,
        start: null,
        end: '2028-12',
        page: 'https://www.fixturecity.example.gov/commission/mayor',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 1',
        start: '2024',
        end: '2028',
        page: null,
      },
      {
        name: 'Dana Okafor-Reyes',
        role: 'member',
        seat: 'Ward 3',
        start: null,
        end: null,
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it('reads multi-row CMS card grids (heading=name + role/seat + term), skips staff, drops PII', () => {
    const html = `<main><h1>City Council</h1>
      <div class="wp-block-columns">
        <div class="wp-block-column">
          <div class="card-header"><h3><a href="/council/quill">Avery Quill</a></h3></div>
          <div class="card-body">
            <p>Mayor</p>
            <p>Term Expires: December 2028</p>
            <p><a href="mailto:aquill@fixture.example.gov">Email Avery Quill</a></p>
          </div>
        </div>
        <div class="wp-block-column">
          <div class="card-header"><h3><a href="/council/marrow">Blake Marrow</a></h3></div>
          <div class="card-body">
            <p>Council Member, District 1</p>
            <p>aquill-office@fixture.example.gov</p>
            <p>Term Expires: December 2026</p>
          </div>
        </div>
        <div class="wp-block-column">
          <div class="card-header"><h3>Casey Thornbury</h3></div>
          <div class="card-body"><p>City Clerk</p></div>
        </div>
      </div>
      <div class="wp-block-columns">
        <div class="wp-block-column">
          <div class="card-header"><h3>Dana Okafor-Reyes</h3></div>
          <div class="card-body">
            <p>Council Member, District 2</p>
            <p>Term Expires: December 2028</p>
          </div>
        </div>
      </div>
      <h2>Planning Board</h2>
      <div class="wp-block-column"><h3>Emery Vance</h3><p>Chair</p></div>
    </main>`;
    const read = page(html);
    expect(read.family).toBe('council_roster');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'mayor',
        seat: null,
        start: null,
        end: '2028-12',
        page: 'https://www.fixturecity.example.gov/council/quill',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 1',
        start: null,
        end: null,
        page: 'https://www.fixturecity.example.gov/council/marrow',
      },
      {
        name: 'Dana Okafor-Reyes',
        role: 'member',
        seat: 'District 2',
        start: null,
        end: '2028-12',
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it('reads repeated heading-less profile cards across rows and ignores mailto links', () => {
    const html = `<main><h1>County Legislature</h1>
      <div class="team-grid">
        <article class="team-member">
          <div class="member-name"><a href="/legislators/quill">Avery Quill</a></div>
          <div class="member-role">Legislator, District 1</div>
          <div class="member-term">Term: 2024 - 2028</div>
          <div class="member-contact"><a href="mailto:aquill@fixture.example.gov">Email Avery Quill</a></div>
        </article>
        <article class="team-member">
          <div class="member-name"><a href="/legislators/marrow">Blake Marrow</a></div>
          <div class="member-role">Legislator, District 2</div>
          <div class="member-contact">(555) 010-2002</div>
        </article>
        <article class="team-member">
          <div class="member-name">Harper Lune</div>
          <div class="member-role">County Executive</div>
        </article>
      </div>
    </main>`;
    const read = page(html);
    expect(read.family).toBe('council_roster');
    expect(summary(read)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'District 1',
        start: '2024',
        end: '2028',
        page: 'https://www.fixturecity.example.gov/legislators/quill',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 2',
        start: null,
        end: null,
        page: 'https://www.fixturecity.example.gov/legislators/marrow',
      },
      {
        name: 'Harper Lune',
        role: 'executive',
        seat: null,
        start: null,
        end: null,
        page: null,
      },
    ]);
    expectQuotesClean(read, html);
  });

  it.each([
    '<h1>City Council</h1><h2>Member Information</h2><p>Avery Quill</p><h2>District 1 Map</h2><p>Blake Marrow</p>',
    '<h1>City Council</h1><h2>Council Members</h2><p>Avery Quill</p><h2>Council Members</h2><p>Blake Marrow</p>',
    '<h1>City Council</h1><h3>Avery Quill</h3><p>aquill@fixture.example.gov</p><p>Mayor</p><h3>Blake Marrow</h3><p>bmarrow@fixture.example.gov</p><p>Council Member</p>',
    '<h1>City Council</h1><h3>Avery Quill</h3><p>Mayor</p>',
    '<h1>City Council</h1><h2>2019-2023</h2><h3>Avery Quill</h3><p>Mayor</p><h3>Blake Marrow</h3><p>Council Member</p>',
    '<h1>City Council</h1><h2>Candidates</h2><h3>Avery Quill</h3><p>Mayor</p><h3>Blake Marrow</h3><p>Council Member</p>',
    '<h1>City Council</h1><footer><h3>Avery Quill</h3><p>Mayor</p><h3>Blake Marrow</h3><p>Council Member</p></footer>',
    '<h1>City Council</h1><h3>Avery Quill</h3><p>District 1</p><h3>Blake Marrow</h3><p>District 1</p>',
    '<h1>City Council</h1><div class="card"><p>Avery Quill</p><p>aquill@fixture.example.gov</p><p>Mayor</p></div><div class="card"><p>Blake Marrow</p><p>bmarrow@fixture.example.gov</p><p>Council Member</p></div>',
    '<h1>Public Works</h1><h3>Avery Quill</h3><p>Director</p><h3>Blake Marrow</h3><p>Member</p>',
  ])(
    'rejects unsafe, contact-interrupted, non-title, or out-of-scope heading/card layouts (%#)',
    (body) => {
      expect(page(`<main>${body}</main>`).members).toEqual([]);
    },
  );
});

describe('expanded elected roles, seats, nicknames, credentials, and layouts', () => {
  const url = 'https://www.fixturecity.example.gov/council';
  const page = (html: string) => readBodyPage({ html, url, role: 'members', today: TODAY });

  it.each([
    ['City Mayor', null, 'mayor'],
    ['Town Mayor', null, 'mayor'],
    ['Village Mayor', null, 'mayor'],
    ['Mayor, At-Large', 'At Large', 'mayor'],
    ['Mayor - Place 1', 'Place 1', 'mayor'],
    ['Mayor (At Large)', 'At Large', 'mayor'],
    ['Mayor of Springfield', null, 'mayor'],
    ['Mayor Pro Tempore', null, 'member'],
    ['Mayor Protem', null, 'member'],
    ['Deputy Mayor', null, 'member'],
    ['Deputy Supervisor', null, 'member'],
    ['County Judge, Commissioners Court', null, 'executive'],
    ['County Executive - District 1', 'District 1', 'executive'],
    ['Parish President', null, 'executive'],
    ['City Council', null, 'member'],
    ['Borough Council', null, 'member'],
    ['Township Committee', null, 'member'],
    ['Village Board', null, 'member'],
    ['Town Board', null, 'member'],
    ['Board of Education', null, 'member'],
    ['School Committee', null, 'member'],
    ['Council-Member', null, 'member'],
    ['Committeewoman', null, 'member'],
    ['First Selectman', null, 'member'],
    ['President of Council', null, 'member'],
    ['Co-Chair', null, 'member'],
    ['Mayor-Elect', null, null],
    ['Former Mayor', null, null],
    ['Mayor (Ex-Officio)', null, null],
    ['Assistant to the Mayor', null, null],
    ['City Council Staff', null, null],
    ['City Council Clerk', null, null],
    ['City Council Office', null, null],
    ['Planning Commission', null, null],
  ] as const)('classifies %s as %s', (title, seat, expected) => {
    expect(roleOfTitle(title, seat)).toBe(expected);
  });

  it.each([
    ['Dist. 3', 'District 3'],
    ['Pct. 2', 'Precinct 2'],
    ['Pos. 4', 'Position 4'],
    ['District - 2', 'District 2'],
    ['Place: 1', 'Place 1'],
    ['1st Ward', 'Ward 1'],
    ['2nd District', 'District 2'],
    ['Third Precinct', 'Precinct 3'],
    ['District III', 'District III'],
    ['Region 2', 'Region 2'],
    ['Group 1', 'Group 1'],
    ['First Selectman', null],
    ['Support Group', null],
  ])('extracts seat label from %s -> %s', (raw, expected) => {
    expect(seatLabelOf(raw)).toBe(expected);
  });

  it('maps Roman numeral seats to numeric seat keys', () => {
    expect(seatKey('District II')).toBe('2');
    expect(seatKey('Precinct IV')).toBe('4');
    expect(seatKey('Region 3')).toBe('3');
    expect(seatKey('Group 2')).toBe('2');
  });

  it.each([
    ['Robert "Bob" Smith', 'Robert "Bob" Smith', []],
    ['Robert “Bob” Smith', 'Robert “Bob” Smith', []],
    ["Robert 'Bob' Smith", "Robert 'Bob' Smith", []],
    ['Robert ‘Bob’ Smith', "Robert 'Bob' Smith", []],
    ['Robert (Bob) Smith', 'Robert (Bob) Smith', []],
    ['Robert (Bob) Smith (District 2)', 'Robert (Bob) Smith', ['District 2']],
    ['Blake Marrow (District 2), Chair', 'Blake Marrow', ['District 2', 'Chair']],
    ['Maria De La Cruz', 'Maria De La Cruz', []],
    ['John Van Der Berg III', 'John Van Der Berg III', []],
    ['Mary St. Clair, Jr.', 'Mary St. Clair Jr.', []],
    ["Patrick O'Brien", "Patrick O'Brien", []],
    ['John A Smith', 'John A Smith', []],
    ['J. R. Smith', 'J. R. Smith', []],
    ['Avery Quill, Ph.D.', 'Avery Quill', []],
    ['Avery Quill, M.D., Board Chair', 'Avery Quill', ['Board Chair']],
    ['Avery Quill, CPA', 'Avery Quill', []],
    ['Avery Quill Ed.D.', 'Avery Quill', []],
    ['De La Cruz, Maria', 'Maria De La Cruz', []],
    ['St. Clair, Mary', 'Mary St. Clair', []],
    ['Smith, Robert "Bob"', 'Robert "Bob" Smith', []],
    ['Smith, Robert (Bob)', 'Robert (Bob) Smith', []],
    ['Smith, Robert, Jr.', 'Robert Smith Jr.', []],
    ['Smith Jr., Robert', 'Robert Smith Jr.', []],
    ['Smith, Jane, Ph.D.', 'Jane Smith', []],
    ['Smith, Jane (District 2)', 'Jane Smith', ['District 2']],
    ['Smith, Jane, Council Member', 'Jane Smith', ['Council Member']],
    ['City Mayor Harper Lune', 'Harper Lune', ['City Mayor']],
    ['County Judge Avery Quill', 'Avery Quill', ['County Judge']],
    ['County Commissioner Blake Marrow', 'Blake Marrow', ['County Commissioner']],
    ['Board President Dana Okafor-Reyes', 'Dana Okafor-Reyes', ['Board President']],
    ['Township Trustee Emery Vance', 'Emery Vance', ['Township Trustee']],
    ['First Selectman Casey Thornbury', 'Casey Thornbury', ['First Selectman']],
    ['District 1 Councilmember Avery Quill', 'Avery Quill', ['District 1 Councilmember']],
    ['District 1: Avery Quill', 'Avery Quill', ['District 1']],
    ['Ward 2 - Blake Marrow', 'Blake Marrow', ['Ward 2']],
    ['Mayor: Harper Lune', 'Harper Lune', ['Mayor']],
    ['Mayor, Harper Lune', 'Harper Lune', ['Mayor']],
    ['Vice Mayor: Blake Marrow', 'Blake Marrow', ['Vice Mayor']],
    ['Avery Quill • District 1', 'Avery Quill', ['District 1']],
  ])('parses member name %s', (raw, expectedFull, expectedTitles) => {
    const parsed = memberName(raw);
    expect(parsed?.name.full).toBe(expectedFull);
    expect(parsed?.titles).toEqual(expectedTitles);
  });

  it('rejects role-only strings as names', () => {
    expect(memberName('Vice Mayor')).toBeNull();
    expect(memberName('Mayor Pro Tem')).toBeNull();
    expect(memberName('City Clerk')).toBeNull();
    expect(memberName('Council Member')).toBeNull();
  });

  it('reads Job Title tables, ordinal/mayor seat cells, and CivicPlus EID tables with contact-action columns', () => {
    const tableHtml = `<main><h1>City Council</h1><table>
      <tr><th>Name</th><th>Job Title</th><th>Pct.</th><th>Term</th></tr>
      <tr><td>Robert "Bob" Smith</td><td>Mayor</td><td>-</td><td>Term Exp.: December 2028</td></tr>
      <tr><td>Maria De La Cruz, Ph.D.</td><td>-</td><td>1st</td><td>Term through 2027</td></tr>
      <tr><td>John Van Der Berg III</td><td>Councilmember</td><td>#2</td><td>Assumed office 2023; Term ends 2027</td></tr>
      <tr><td>Pat Clerkson</td><td>City Clerk</td><td></td><td></td></tr>
    </table></main>`;
    const tableRead = page(tableHtml);
    expect(tableRead.family).toBe('table');
    expect(summary(tableRead)).toEqual([
      {
        name: 'Robert "Bob" Smith',
        role: 'mayor',
        seat: null,
        start: null,
        end: '2028-12',
        page: null,
      },
      {
        name: 'Maria De La Cruz',
        role: 'member',
        seat: 'Precinct 1',
        start: null,
        end: '2027',
        page: null,
      },
      {
        name: 'John Van Der Berg III',
        role: 'member',
        seat: 'Precinct 2',
        start: '2023',
        end: '2027',
        page: null,
      },
    ]);
    expectQuotesClean(tableRead, tableHtml);

    // Seat column holding "Mayor" alongside numbered seats.
    const seatMayorHtml = `<main><table>
      <tr><th>Name</th><th>Seat</th><th>Term Expires</th></tr>
      <tr><td>Harper Lune</td><td>Mayor</td><td>2028</td></tr>
      <tr><td>Avery Quill</td><td>District 1</td><td>2026</td></tr>
    </table></main>`;
    const seatMayorRead = page(seatMayorHtml);
    expect(summary(seatMayorRead).map((m) => [m.name, m.role, m.seat])).toEqual([
      ['Harper Lune', 'mayor', null],
      ['Avery Quill', 'member', 'District 1'],
    ]);
    expectQuotesClean(seatMayorRead, seatMayorHtml);

    // CivicPlus directory with preceding title column and mailto action cell.
    const cpHtml = `<main><h1>Township Committee</h1><table>
      <tr>
        <td><a href="/Directory.aspx?EID=11">Smith, Robert "Bob"</a></td>
        <td><a href="mailto:bsmith@fixture.example.gov">Email</a></td>
        <td>Mayor</td>
      </tr>
      <tr>
        <td><a href="/Directory.aspx?EID=12">De La Cruz, Maria</a></td>
        <td><a href="mailto:mdelacruz@fixture.example.gov">Email</a></td>
        <td>Township Committee</td>
      </tr>
      <tr>
        <td><a href="/Directory.aspx?EID=13">Pell, Rowan</a></td>
        <td><a href="mailto:clerk@fixture.example.gov">Email</a></td>
        <td>Township Clerk</td>
      </tr>
    </table></main>`;
    const cpRead = page(cpHtml);
    expect(cpRead.family).toBe('civicplus_directory');
    expect(summary(cpRead).map((m) => [m.name, m.role, m.page])).toEqual([
      ['Robert "Bob" Smith', 'mayor', 'https://www.fixturecity.example.gov/Directory.aspx?EID=11'],
      ['Maria De La Cruz', 'member', 'https://www.fixturecity.example.gov/Directory.aspx?EID=12'],
    ]);
    expectQuotesClean(cpRead, cpHtml);

    // Non-table CivicPlus EID cards.
    const cpCardsHtml = `<main><h1>City Council</h1>
      <div class="directory-item">
        <div class="name"><a href="/Directory.aspx?EID=51">Avery Quill</a></div>
        <div class="title">Council Member, District 1</div>
        <div class="term">Term expires December 2028</div>
      </div>
      <div class="directory-item">
        <div class="name"><a href="/Directory.aspx?EID=52">Blake Marrow</a></div>
        <div class="title">Council Member, District 2</div>
      </div>
    </main>`;
    const cpCardsRead = page(cpCardsHtml);
    expect(cpCardsRead.family).toBe('civicplus_directory');
    expect(summary(cpCardsRead).map((m) => [m.name, m.seat, m.end])).toEqual([
      ['Avery Quill', 'District 1', '2028-12'],
      ['Blake Marrow', 'District 2', null],
    ]);
    expectQuotesClean(cpCardsRead, cpCardsHtml);
  });

  it('reads multiline Finalsite titles without dropping members', () => {
    const html = `<main><div class="fsConstituentDirectory">
      <div class="fsConstituentItem">
        <h3 class="fsFullName">Morgan Ellery</h3>
        <div class="fsTitles"><strong>Titles:</strong><br>Board Member<br>District 4</div>
      </div>
      <div class="fsConstituentItem">
        <h3 class="fsFullName">Reese Calloway</h3>
        <div class="fsTitles"><strong>Titles:</strong><br>Board President<br>District 2</div>
      </div>
    </div></main>`;
    const read = page(html);
    expect(read.family).toBe('finalsite');
    expect(summary(read).map((m) => [m.name, m.seat])).toEqual([
      ['Morgan Ellery', 'District 4'],
      ['Reese Calloway', 'District 2'],
    ]);
    expectQuotesClean(read, html);
  });

  it('reads named city/county headings, Commissioners Court, Township Committee, multiline <p>/<li> blocks, and <details> accordions even when page text mentions elections or archives', () => {
    const pBlockHtml = `<main>
      <h1>Harris County Commissioners Court</h1>
      <p>County elections are held every four years. View past meeting archives below.</p>
      <p><strong>Robert "Bob" Smith</strong><br>County Judge<br>Term Expires: December 2028<br>judge@fixture.example.gov</p>
      <p><strong>Maria De La Cruz</strong><br>Commissioner, Precinct 1<br>Term Expires: December 2026<br>(555) 010-1001</p>
      <p><strong>John Van Der Berg III</strong><br>Commissioner, Precinct 2</p>
      <p><strong>Casey Thornbury</strong><br>County Clerk</p>
    </main>`;
    const pBlockRead = page(pBlockHtml);
    expect(pBlockRead.family).toBe('council_roster');
    expect(summary(pBlockRead).map((m) => [m.name, m.role, m.seat, m.end])).toEqual([
      ['Robert "Bob" Smith', 'executive', null, '2028-12'],
      ['Maria De La Cruz', 'member', 'Precinct 1', '2026-12'],
      ['John Van Der Berg III', 'member', 'Precinct 2', null],
    ]);
    expectQuotesClean(pBlockRead, pBlockHtml);

    const accordionHtml = `<main>
      <h1>Springfield City Council</h1>
      <p>Learn about city history and view agenda archives online.</p>
      <details>
        <summary>Mayor - Harper Lune</summary>
        <p>Serves as presiding officer of the council.</p>
      </details>
      <details>
        <summary>District 1 - Avery Quill</summary>
        <p>Represents District 1.</p>
      </details>
      <details>
        <summary>District 2 - Blake Marrow</summary>
        <p>Represents District 2.</p>
      </details>
    </main>`;
    const accRead = page(accordionHtml);
    expect(accRead.family).toBe('council_roster');
    expect(summary(accRead).map((m) => [m.name, m.role, m.seat])).toEqual([
      ['Harper Lune', 'mayor', null],
      ['Avery Quill', 'member', 'District 1'],
      ['Blake Marrow', 'member', 'District 2'],
    ]);
    expectQuotesClean(accRead, accordionHtml);

    // Heading-pair cards with empty photo wrapper div between heading and title.
    const photoCardHtml = `<main><h1>Princeton Township Committee</h1>
      <div class="card">
        <h3>Avery Quill</h3>
        <div class="photo"><img src="/quill.jpg" alt=""></div>
        <p>Mayor</p>
      </div>
      <div class="card">
        <h3>Blake Marrow</h3>
        <div class="photo"><img src="/marrow.jpg" alt=""></div>
        <p>Committeewoman</p>
      </div>
    </main>`;
    const photoRead = page(photoCardHtml);
    expect(photoRead.family).toBe('council_roster');
    expect(summary(photoRead).map((m) => [m.name, m.role])).toEqual([
      ['Avery Quill', 'mayor'],
      ['Blake Marrow', 'member'],
    ]);
    expectQuotesClean(photoRead, photoCardHtml);

    // Still rejects youth/advisory/former headings and former-member captions.
    for (const bad of [
      `<main><h1>Youth City Council</h1><details><summary>District 1 - Avery Quill</summary></details><details><summary>District 2 - Blake Marrow</summary></details></main>`,
      `<main><h1>Springfield City Council</h1><h2>Former Members</h2><details><summary>District 1 - Avery Quill</summary></details><details><summary>District 2 - Blake Marrow</summary></details></main>`,
      `<main><h1>Springfield City Council</h1><p>Former Council Members:</p><dl><dt>District 1</dt><dd>Avery Quill</dd><dt>District 2</dt><dd>Blake Marrow</dd></dl></main>`,
    ]) {
      expect(page(bad).members, bad).toEqual([]);
    }
  });

  it('grounds table-row h-cards and tables with aria-hidden cells, and ignores tables outside the main content root', () => {
    const page = (html: string) =>
      readBodyPage({
        url: 'https://www.fixture.example.gov/council',
        html,
        role: 'members',
        today: TODAY,
      });

    // <tr class="vcard"> must build pipe-delimited quotes matching extractHtmlText.
    const trVcardHtml = `<main><table><tbody>
      <tr class="vcard"><td class="fn">Avery Quill</td><td class="title">Mayor</td></tr>
      <tr class="vcard"><td class="fn">Blake Marrow</td><td class="title">Trustee</td></tr>
    </tbody></table></main>`;
    const trVcard = page(trVcardHtml);
    expect(trVcard.family).toBe('hcard');
    expect(summary(trVcard).map((m) => [m.name, m.role])).toEqual([
      ['Avery Quill', 'mayor'],
      ['Blake Marrow', 'member'],
    ]);
    expect(trVcard.counts['member_ungrounded']).toBeUndefined();
    expectQuotesClean(trVcard, trVcardHtml);

    // Table with an aria-hidden icon column between Name and Title stays grounded.
    const hiddenColHtml = `<main><table>
      <thead><tr><th>Name</th><th aria-hidden="true">Icon</th><th>Title</th></tr></thead>
      <tbody>
        <tr><td>Avery Quill</td><td aria-hidden="true">*</td><td>Mayor</td></tr>
        <tr><td>Blake Marrow</td><td aria-hidden="true">*</td><td>Trustee</td></tr>
      </tbody>
    </table></main>`;
    const hiddenCol = page(hiddenColHtml);
    expect(hiddenCol.family).toBe('table');
    expect(summary(hiddenCol).map((m) => [m.name, m.role])).toEqual([
      ['Avery Quill', 'mayor'],
      ['Blake Marrow', 'member'],
    ]);
    expect(hiddenCol.counts['member_ungrounded']).toBeUndefined();
    expectQuotesClean(hiddenCol, hiddenColHtml);

    // Sidebar/footer tables outside <main> or [role=main] do not produce member_ungrounded counts.
    const sidebarHtml = `<body>
      <div role="main">
        <table>
          <tr><th>Name</th><th>Title</th></tr>
          <tr><td>Avery Quill</td><td>Mayor</td></tr>
        </table>
      </div>
      <aside>
        <table>
          <tr><th>Name</th><th>Title</th></tr>
          <tr><td>Casey Sidebar</td><td>Trustee</td></tr>
        </table>
      </aside>
    </body>`;
    const sidebar = page(sidebarHtml);
    expect(sidebar.family).toBe('table');
    expect(sidebar.members.map((m) => m.name.full)).toEqual(['Avery Quill']);
    expect(sidebar.counts['member_ungrounded']).toBeUndefined();
    expectQuotesClean(sidebar, sidebarHtml);
  });

  it('recovers special-district officer titles and varied name formats while strictly rejecting staff', () => {
    const page = (html: string) =>
      readBodyPage({
        url: 'https://www.fixturemetro.example.org/board',
        html,
        role: 'members',
        today: TODAY,
      });

    for (const title of [
      'President',
      'Vice President',
      'Board President',
      'Secretary',
      'Board Secretary',
      'Treasurer',
      'Board Treasurer',
      'Secretary/Treasurer',
      'Secretary-Treasurer',
      'Secretary & Treasurer',
      'Assistant Secretary',
      'Asst. Secretary',
      'Assistant Treasurer',
      'Assistant Secretary/Treasurer',
      'Director - Seat 1',
      'Pres.',
      'V.P.',
      'Sec./Treas.',
    ]) {
      expect(roleOfTitle(title, seatLabelOf(title)), title).toBe('member');
    }

    for (const staffTitle of [
      'Town Clerk',
      'City Clerk',
      'Clerk-Treasurer',
      'City Manager',
      'District Manager',
      'Executive Director',
      'Executive Secretary',
      'Recording Secretary',
      'Secretary to the Board',
      'Assistant Secretary to the Board',
      'Administrative Assistant',
      'Executive Assistant',
      'Board Assistant',
      'Assistant Director',
      'Assistant City Manager',
      'Attorney',
      'General Counsel',
      'District Engineer',
      'Superintendent',
      'City Treasurer',
      'County Treasurer',
      'Finance Director',
    ]) {
      expect(roleOfTitle(staffTitle, null), staffTitle).toBeNull();
    }

    for (const [raw, expectedFull, expectedTitles] of [
      ['Secretary/Treasurer Avery Quill', 'Avery Quill', ['Secretary/Treasurer']],
      ['Assistant Secretary Blake Marrow', 'Blake Marrow', ['Assistant Secretary']],
      ['Director - Seat 1: Dr. Dana Okafor-Reyes', 'Dana Okafor-Reyes', ['Director', 'Seat 1']],
      ['Rev. Hon. Emery Vance III', 'Emery Vance III', []],
      ['Quill, Avery - Secretary/Treasurer', 'Avery Quill', ['Secretary/Treasurer']],
      ['Marrow, Blake, Assistant Secretary', 'Blake Marrow', ['Assistant Secretary']],
      ["O'Connor, Mary-Ann, Jr.", "Mary-Ann O'Connor Jr.", []],
      ['García-López, José | Board President', 'José García-López', ['Board President']],
      ['Avery Quill / Treasurer', 'Avery Quill', ['Treasurer']],
      ['*Harper Lune*', 'Harper Lune', []],
    ] as const) {
      const parsed = memberName(raw);
      expect(parsed?.name.full, raw).toBe(expectedFull);
      expect(parsed?.titles, raw).toEqual(expectedTitles);
    }

    // Colorado special-district board table with officer titles, multiline name cells, vacant seats,
    // section banner rows, and staff rows.
    const coBoardHtml = `<main><h1>Fixture Metropolitan District</h1><table>
      <thead><tr><th>Board of Directors</th><th>Officer Position</th><th>Term Expiration</th></tr></thead>
      <tbody>
        <tr><td colspan="3">Current Board</td></tr>
        <tr><td><strong>Dr. Avery Q. Quill*</strong><br>Board President</td><td></td><td>May 2027</td></tr>
        <tr><td>Rev. Blake Marrow Jr.</td><td>Vice President</td><td>May 2029</td></tr>
        <tr><td>O'Connor, Dana</td><td>Treasurer</td><td>May 2027</td></tr>
        <tr><td>Emery García-López III</td><td>Secretary/Treasurer</td><td>May 2029</td></tr>
        <tr><td>Harper Lune</td><td>Assistant Secretary</td><td>May 2027</td></tr>
        <tr><td>VACANT</td><td>Director</td><td>May 2029</td></tr>
        <tr><td>Pat Staffson</td><td>District Manager</td><td></td></tr>
        <tr><td>Sam Counsel</td><td>General Counsel</td><td></td></tr>
        <tr><td>Alex Admin</td><td>Administrative Assistant</td><td></td></tr>
      </tbody>
    </table></main>`;
    const coRead = page(coBoardHtml);
    expect(coRead.family).toBe('table');
    expect(summary(coRead).map((m) => [m.name, m.role, m.end])).toEqual([
      ['Avery Q. Quill', 'member', '2027-05'],
      ['Blake Marrow Jr.', 'member', '2029-05'],
      ["Dana O'Connor", 'member', '2027-05'],
      ['Emery García-López III', 'member', '2029-05'],
      ['Harper Lune', 'member', '2027-05'],
    ]);
    expect(coRead.counts['member_unreadable_name']).toBeUndefined();
    expect(coRead.counts['member_not_a_member']).toBe(3);
    expectQuotesClean(coRead, coBoardHtml);
  });

  it('reads single-member-column contact tables, board of education/directors headings, 3-line seat cards, and sub-district/Roman seats', () => {
    expect(seatLabelOf('Sub-District 3')).toBe('Subdistrict 3');
    expect(seatKey('Subdistrict 3')).toBe('3');
    expect(seatLabelOf('District IX')).toBe('District IX');
    expect(seatKey('District IX')).toBe('9');

    // Single-member-column + contact table (common on IL/MI/WI/NY/PA municipal and school sites).
    const singleColHtml = `<main><h1>Board of Trustees</h1><table>
      <tr><th>Trustee</th><th>Email</th><th>Phone</th></tr>
      <tr><td>Avery Quill</td><td>aquill@fixture.example.gov</td><td>(555) 010-1001</td></tr>
      <tr><td>Blake Marrow</td><td>bmarrow@fixture.example.gov</td><td>(555) 010-1002</td></tr>
    </table></main>`;
    const singleColRead = page(singleColHtml);
    expect(singleColRead.family).toBe('table');
    expect(summary(singleColRead).map((m) => [m.name, m.role])).toEqual([
      ['Avery Quill', 'member'],
      ['Blake Marrow', 'member'],
    ]);
    expectQuotesClean(singleColRead, singleColHtml);

    // Reject a generic bare "Name" + "Email" table (could be staff or committee).
    const genericNameHtml = `<main><h1>Contact Directory</h1><table>
      <tr><th>Name</th><th>Email</th></tr>
      <tr><td>Avery Quill</td><td>aquill@fixture.example.gov</td></tr>
      <tr><td>Blake Marrow</td><td>bmarrow@fixture.example.gov</td></tr>
    </table></main>`;
    expect(page(genericNameHtml).members).toEqual([]);

    // Board of Directors heading with 3-line (Name, Title, Seat, Term) profile cards.
    const boardCardsHtml = `<main>
      <h1>Board of Directors</h1>
      <div class="board-member">
        <p>Morgan Ellery</p>
        <p>Board President</p>
        <p>Sub-District 1</p>
        <p>Term Expires: June 2028</p>
      </div>
      <div class="board-member">
        <p>Reese Calloway</p>
        <p>Vice President</p>
        <p>Sub-District 2</p>
        <p>Term Expires: June 2028</p>
      </div>
    </main>`;
    const boardCardsRead = page(boardCardsHtml);
    expect(boardCardsRead.family).toBe('council_roster');
    expect(summary(boardCardsRead).map((m) => [m.name, m.seat, m.end])).toEqual([
      ['Morgan Ellery', 'Subdistrict 1', '2028-06'],
      ['Reese Calloway', 'Subdistrict 2', '2028-06'],
    ]);
    expectQuotesClean(boardCardsRead, boardCardsHtml);

    // Village President & Board of Trustees heading with 3-line <p> blocks.
    const villageHtml = `<main>
      <h1>Village President &amp; Board of Trustees</h1>
      <p><strong>Harper Lune</strong><br>Village Trustee<br>Ward 1<br>Term Expires: 2029</p>
      <p><strong>Dana Okafor-Reyes</strong><br>Village Trustee<br>Ward 2<br>Term Expires: 2027</p>
    </main>`;
    const villageRead = page(villageHtml);
    expect(villageRead.family).toBe('council_roster');
    expect(summary(villageRead).map((m) => [m.name, m.seat, m.end])).toEqual([
      ['Harper Lune', 'Ward 1', '2029'],
      ['Dana Okafor-Reyes', 'Ward 2', '2027'],
    ]);
    expectQuotesClean(villageRead, villageHtml);

    // Reject Foundation Board of Directors (non-governing nonprofit).
    const foundationHtml = `<main>
      <h1>Education Foundation Board of Directors</h1>
      <div class="board-member"><p>Morgan Ellery</p><p>Director</p></div>
      <div class="board-member"><p>Reese Calloway</p><p>Director</p></div>
    </main>`;
    expect(page(foundationHtml).members).toEqual([]);
  });

  it('recovers CivicPlus multiline directory cells, delimited list items, Elementor/Revize wrapped cards, and headerless tables with zero false positives', () => {
    const page = (html: string, url = 'https://www.fixturecity.example.gov/council') =>
      readBodyPage({ url, html, role: 'members', today: TODAY });

    // 1. CivicPlus /Directory.aspx table where name and title share cell 0 and cell 1 is email.
    const cpMultiLineHtml = `<main><h1>City Council</h1><table>
      <tr>
        <td><a href="/Directory.aspx?EID=41">Quill, Avery</a><br><span>Mayor</span></td>
        <td><a href="mailto:mayor@fixturecity.example.gov">Email</a></td>
        <td>555-0101</td>
      </tr>
      <tr>
        <td><a href="/Directory.aspx?EID=42">Marrow, Blake</a><br><span>Council Member, District 1</span><br><span>Term Expires: December 2028</span></td>
        <td><a href="mailto:d1@fixturecity.example.gov">Email</a></td>
        <td>555-0102</td>
      </tr>
      <tr>
        <td><span>Council Member, District 2</span><br><a href="/Directory.aspx?EID=43">Thornbury, Casey</a></td>
        <td><a href="mailto:d2@fixturecity.example.gov">Email</a></td>
        <td>555-0103</td>
      </tr>
      <tr>
        <td><a href="/Directory.aspx?EID=44">Pell, Rowan</a><br><span>City Clerk</span></td>
        <td><a href="mailto:clerk@fixturecity.example.gov">Email</a></td>
        <td>555-0104</td>
      </tr>
    </table></main>`;
    const cpMulti = page(
      cpMultiLineHtml,
      'https://www.fixturecity.example.gov/Directory.aspx?did=10',
    );
    expect(cpMulti.family).toBe('civicplus_directory');
    expect(cpMulti.cmsFamily).toBe('CivicPlus');
    expect(summary(cpMulti).map((m) => [m.name, m.role, m.seat, m.end])).toEqual([
      ['Avery Quill', 'mayor', null, null],
      ['Blake Marrow', 'member', 'District 1', '2028-12'],
      ['Casey Thornbury', 'member', 'District 2', null],
    ]);
    expect(cpMulti.counts['member_not_a_member']).toBe(1);
    expectQuotesClean(cpMulti, cpMultiLineHtml);

    // 2. CivicPlus non-table EID cards where a non-contact badge sits between name and role.
    const cpCardHtml = `<main><div class="directory-list">
      <div class="directory-item">
        <a href="/Directory.aspx?EID=51">Harper Lune</a>
        <div class="dept-badge">City Government</div>
        <div class="job-title">Mayor</div>
      </div>
      <div class="directory-item">
        <a href="/Directory.aspx?EID=52">Jordan Pike</a>
        <div class="dept-badge">City Government</div>
        <div class="job-title">Council Member, Ward 2</div>
      </div>
    </div></main>`;
    const cpCard = page(cpCardHtml, 'https://www.fixturecity.example.gov/Directory.aspx?did=12');
    expect(cpCard.family).toBe('civicplus_directory');
    expect(summary(cpCard).map((m) => [m.name, m.role, m.seat])).toEqual([
      ['Harper Lune', 'mayor', null],
      ['Jordan Pike', 'member', 'Ward 2'],
    ]);
    expectQuotesClean(cpCard, cpCardHtml);

    // 3. Delimited <li> list with role-after-name, role-before-name, and parenthetical seats.
    const delimitedListHtml = `<main><h1>Oakridge City Council</h1><ul>
      <li>Avery Quill, Mayor</li>
      <li>Blake Marrow - Council Member, District 1</li>
      <li>Casey Thornbury (District 2)</li>
      <li>Mayor Pro Tem: Dana Okafor-Reyes</li>
      <li>Rowan Pell, City Clerk</li>
    </ul></main>`;
    const delimitedList = page(delimitedListHtml);
    expect(delimitedList.family).toBe('council_roster');
    expect(summary(delimitedList).map((m) => [m.name, m.role, m.seat])).toEqual([
      ['Avery Quill', 'mayor', null],
      ['Blake Marrow', 'member', 'District 1'],
      ['Casey Thornbury', 'member', 'District 2'],
      ['Dana Okafor-Reyes', 'member', null],
    ]);
    expectQuotesClean(delimitedList, delimitedListHtml);

    // 4. Deeply wrapped Elementor/WordPress card grids and role-above-name table cells.
    const elementorHtml = `<main><h1>Cedarville City Council</h1>
      <div class="elementor-section">
        <div class="elementor-column">
          <div class="elementor-widget-heading"><div class="elementor-widget-container"><h3>Avery Quill</h3></div></div>
          <div class="elementor-widget-text-editor"><div class="elementor-widget-container"><p>Mayor</p></div></div>
        </div>
        <div class="elementor-column">
          <div class="elementor-widget-heading"><div class="elementor-widget-container"><h3>Blake Marrow</h3></div></div>
          <div class="elementor-widget-text-editor"><div class="elementor-widget-container"><p>Council Member, Ward 1</p><p>Term Expires: December 2028</p></div></div>
        </div>
      </div>
    </main>`;
    const elementorRead = page(elementorHtml);
    expect(elementorRead.family).toBe('council_roster');
    expect(elementorRead.cmsFamily).toBe('WordPress');
    expect(summary(elementorRead).map((m) => [m.name, m.role, m.seat, m.end])).toEqual([
      ['Avery Quill', 'mayor', null, null],
      ['Blake Marrow', 'member', 'Ward 1', '2028-12'],
    ]);
    expectQuotesClean(elementorRead, elementorHtml);

    const roleAboveCellHtml = `<main><table>
      <thead><tr><th>Member</th><th>Term Expires</th></tr></thead>
      <tbody>
        <tr><td><strong>Mayor</strong><br>Avery Quill</td><td>2028</td></tr>
        <tr><td><strong>Council Member, Ward 1</strong><br>Blake Marrow</td><td>2026</td></tr>
      </tbody>
    </table></main>`;
    const roleAboveRead = page(roleAboveCellHtml);
    expect(roleAboveRead.family).toBe('table');
    expect(summary(roleAboveRead).map((m) => [m.name, m.role, m.seat, m.end])).toEqual([
      ['Avery Quill', 'mayor', null, '2028'],
      ['Blake Marrow', 'member', 'Ward 1', '2026'],
    ]);
    expectQuotesClean(roleAboveRead, roleAboveCellHtml);

    // 5. Headerless 2- and 3-column TownWeb/WordPress tables under a governing-body heading.
    const headerlessTableHtml = `<main><h1>Pinehurst Town Board</h1><table><tbody>
      <tr><td>Mayor</td><td><a href="/board/quill">Avery Quill</a></td><td>Term: 2024 - 2028</td><td>mayor@fixturetown.example.gov</td></tr>
      <tr><td>Trustee, District 1</td><td>Blake Marrow</td><td>Term Expires: April 2027</td><td>555-0199</td></tr>
      <tr><td>Town Clerk</td><td>Rowan Pell</td><td></td><td>clerk@fixturetown.example.gov</td></tr>
    </tbody></table><footer>Powered by Town Web</footer></main>`;
    const headerlessRead = page(headerlessTableHtml);
    expect(headerlessRead.family).toBe('council_roster');
    expect(headerlessRead.cmsFamily).toBe('TownWeb');
    expect(summary(headerlessRead)).toEqual([
      {
        name: 'Avery Quill',
        role: 'mayor',
        seat: null,
        start: '2024',
        end: '2028',
        page: 'https://www.fixturecity.example.gov/board/quill',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 1',
        start: null,
        end: '2027-04',
        page: null,
      },
    ]);
    expectQuotesClean(headerlessRead, headerlessTableHtml);

    // Strict zero-false-positive rejections for headerless tables and delimited lists.
    for (const bad of [
      `<main><table><tr><td>Mayor</td><td>Avery Quill</td></tr><tr><td>Trustee</td><td>Blake Marrow</td></tr></table></main>`,
      `<main><h1>Former City Council</h1><table><tr><td>Mayor</td><td>Avery Quill</td></tr><tr><td>Council Member</td><td>Blake Marrow</td></tr></table></main>`,
      `<main><h1>City Council</h1><table><tr><td>District 1</td><td>Avery Quill</td></tr><tr><td>District 1</td><td>Blake Marrow</td></tr></table></main>`,
      `<main><h1>City Council</h1><table><tr><td>Avery Quill</td><td>aquill@fixture.example.gov</td><td>Mayor</td></tr><tr><td>Blake Marrow</td><td>bmarrow@fixture.example.gov</td><td>Trustee</td></tr></table></main>`,
      `<main><h1>City Council</h1><ul><li>Avery Quill, Former Mayor</li><li>Blake Marrow, Candidate for Ward 1</li></ul></main>`,
    ]) {
      expect(page(bad).members, bad).toEqual([]);
    }
  });

  it('recovers CivicPlus DID+EID directories, fr-view layout-table card grids, header-outside-main scopes, expanded roles/names/seats, and Streamline special districts', () => {
    const page = (html: string, url = 'https://www.fixturecity.example.gov/council') =>
      readBodyPage({ url, html, role: 'members', today: TODAY });

    // 1. CivicPlus Directory.aspx?DID=...&EID=... with separate seat + term columns and reversed EID-on-title row.
    const cpDidEidHtml = `<main><h1>City Council</h1><table>
      <tr>
        <td><a href="/Directory.aspx?DID=12&amp;EID=101">Quill, Avery</a></td>
        <td>Council President</td>
        <td>District 1</td>
        <td>Term Expires: Nov 2028</td>
        <td>555-0101</td>
      </tr>
      <tr>
        <td><a href="/Directory.aspx?DID=12&amp;EID=102">Mayor Pro Tempore</a></td>
        <td>Blake Marrow</td>
        <td>District 2</td>
        <td>Term Expires: Nov 2026</td>
        <td><a href="mailto:d2@fixturecity.example.gov">Email</a></td>
      </tr>
      <tr>
        <td><a href="/Directory.aspx?DID=12&amp;EID=103">Pell, Rowan</a></td>
        <td>City Manager</td>
        <td></td>
        <td></td>
        <td>555-0103</td>
      </tr>
    </table></main>`;
    const cpDidEid = page(
      cpDidEidHtml,
      'https://www.fixturecity.example.gov/Directory.aspx?DID=12',
    );
    expect(cpDidEid.family).toBe('civicplus_directory');
    expect(cpDidEid.cmsFamily).toBe('CivicPlus');
    expect(summary(cpDidEid)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'District 1',
        start: null,
        end: '2028-11',
        page: 'https://www.fixturecity.example.gov/Directory.aspx?DID=12&EID=101',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'District 2',
        start: null,
        end: '2026-11',
        page: 'https://www.fixturecity.example.gov/Directory.aspx?DID=12&EID=102',
      },
    ]);
    expectQuotesClean(cpDidEid, cpDidEidHtml);

    // 2. CivicPlus h-card with separate seat .field line (contact-free).
    const hcardSeatHtml = `<main><h1>City Council</h1>
      <div class="widgetStaffDirectory"><ol>
        <li class="widgetItem h-card">
          <h4 class="p-name">Avery Quill</h4>
          <div class="p-job-title">Council Member</div>
          <div class="field">Ward 1</div>
          <a class="u-email" href="mailto:w1@fixturecity.example.gov">Email</a>
        </li>
        <li class="widgetItem h-card">
          <h4 class="p-name">Blake Marrow</h4>
          <div class="p-job-title">Council Member</div>
          <div class="field">Ward 2</div>
        </li>
      </ol></div>
    </main>`;
    const hcardSeat = page(hcardSeatHtml);
    expect(hcardSeat.family).toBe('hcard');
    expect(summary(hcardSeat).map((m) => [m.name, m.seat])).toEqual([
      ['Avery Quill', 'Ward 1'],
      ['Blake Marrow', 'Ward 2'],
    ]);
    expectQuotesClean(hcardSeat, hcardSeatHtml);

    // 3. CivicPlus fr-view multi-column layout-table member card grid with header-outside-main & "Park" city name.
    const frViewGridHtml = `<html><head><title>City Council | Town of Estes Park, ZZ</title></head><body>
      <header><h1>Town Council</h1></header>
      <main>
        <div class="fr-view">
          <table><tbody>
            <tr>
              <td><img src="/img/a.jpg" alt=""></td>
              <td><img src="/img/b.jpg" alt=""></td>
            </tr>
            <tr>
              <td><strong>Avery Quill</strong><br>Mayor<br>Term Expires: April 2028<br>mayor@fixturepark.example.gov</td>
              <td><strong>J.R. Marrow</strong><br>Trustee, Ward 1<br>Term Expires: April 2028<br>(555) 010-2002</td>
            </tr>
            <tr>
              <td><strong>Maria De Los Santos</strong><br>Mayor Pro Tem<br>Ward 2<br>Term Expires: April 2026</td>
              <td><strong>Pat Staffson</strong><br>Town Administrator<br>admin@fixturepark.example.gov</td>
            </tr>
          </tbody></table>
        </div>
      </main>
    </body></html>`;
    const frViewGrid = page(frViewGridHtml);
    expect(frViewGrid.family).toBe('council_roster');
    expect(frViewGrid.cmsFamily).toBe('CivicPlus');
    expect(summary(frViewGrid).map((m) => [m.name, m.role, m.seat, m.end])).toEqual([
      ['Avery Quill', 'mayor', null, '2028-04'],
      ['J.R. Marrow', 'member', 'Ward 1', '2028-04'],
      ['Maria De Los Santos', 'member', 'Ward 2', '2026-04'],
    ]);
    expectQuotesClean(frViewGrid, frViewGridHtml);

    // 4. Streamline special-district board of directors (non-metropolitan water district).
    const streamlineWaterHtml = `<html><head><title>Board of Directors | Fixture Valley Water District</title></head><body>
      <header><h1>Fixture Valley Water District</h1></header>
      <main>
        <h2>Board of Directors</h2>
        <article>
          <a class="inner" href="/board/avery-quill">
            <header><h3><span>Avery Quill</span></h3></header>
            <p class="teaser"><strong>Position:</strong> President, Division 1<br><strong>Term:</strong> Expires December 2028<br><strong>Email:</strong> aquill@fixturewater.example.org<br></p>
          </a>
        </article>
        <article>
          <a class="inner" href="/board/blake-marrow">
            <header><h3><span>Blake Marrow</span></h3></header>
            <p class="teaser"><strong>Position:</strong> Vice President, Division 2<br><strong>Term:</strong> 2024 - 2028<br><strong>Phone:</strong> 555-010-3002<br></p>
          </a>
        </article>
        <article>
          <a class="inner" href="/board/sam-manager">
            <header><h3><span>Sam Manager</span></h3></header>
            <p class="teaser"><strong>Position:</strong> General Manager<br><strong>Email:</strong> gm@fixturewater.example.org<br></p>
          </a>
        </article>
      </main>
    </body></html>`;
    const streamlineWater = page(
      streamlineWaterHtml,
      'https://fixturewater.getstreamline.com/board-of-directors',
    );
    expect(streamlineWater.family).toBe('streamline');
    expect(summary(streamlineWater)).toEqual([
      {
        name: 'Avery Quill',
        role: 'member',
        seat: 'Division 1',
        start: null,
        end: '2028-12',
        page: 'https://fixturewater.getstreamline.com/board/avery-quill',
      },
      {
        name: 'Blake Marrow',
        role: 'member',
        seat: 'Division 2',
        start: '2024',
        end: '2028',
        page: 'https://fixturewater.getstreamline.com/board/blake-marrow',
      },
    ]);
    expectQuotesClean(streamlineWater, streamlineWaterHtml);

    // 5. Expanded roles, seats, and names (including Pro Tem, Alder, Assemblymember, Police Juror, Director of Division).
    for (const [title, seat, expected] of [
      ['President Pro Tem', null, 'member'],
      ['President Pro Tempore', null, 'member'],
      ['Chair Pro Tem', null, 'member'],
      ['1st Vice President', null, 'member'],
      ['2nd Vice Chair', null, 'member'],
      ['Presiding Commissioner', null, 'member'],
      ['Alder', 'District 3', 'member'],
      ['Assemblymember', 'Seat A', 'member'],
      ['Police Juror', 'District 4', 'member'],
      ['Director of Division 3', 'Division 3', 'member'],
      ['Director of the Board', null, 'member'],
      ['Borough Assembly', null, 'member'],
      ['Director of Finance', null, null],
      ['Director of Public Works', null, null],
      ['Town Administrator', null, null],
      ['Staff Liaison', null, null],
      ['Legal Counsel', null, null],
      ['Recording Secretary', null, null],
      ['Clerk-Treasurer', null, null],
    ] as const) {
      expect(roleOfTitle(title, seat), title).toBe(expected);
    }

    expect(seatLabelOf('Div. 3')).toBe('Division 3');
    expect(seatLabelOf('Sub-Dist. 2')).toBe('Subdistrict 2');
    expect(seatLabelOf('Subdist. 4')).toBe('Subdistrict 4');

    for (const [raw, expectedFull, expectedTitles] of [
      ['President Pro Tem Avery Quill', 'Avery Quill', ['President Pro Tem']],
      ['Chair Pro Tem Blake Marrow', 'Blake Marrow', ['Chair Pro Tem']],
      ['1st Ward Alderman Dana Okafor-Reyes', 'Dana Okafor-Reyes', ['1st Ward Alderman']],
      ['Div. 2 Director Emery Vance', 'Emery Vance', ['Div. 2 Director']],
      ['• Harper Lune — Mayor', 'Harper Lune', ['Mayor']],
      ['Kendall Ashby [R], District 1', 'Kendall Ashby', ['District 1']],
      ['De Los Santos, Maria', 'Maria De Los Santos', []],
    ] as const) {
      const parsed = memberName(raw);
      expect(parsed?.name.full, raw).toBe(expectedFull);
      expect(parsed?.titles, raw).toEqual(expectedTitles);
    }

    // Reject a page whose <title> says City Council but whose <main> <h1> is Public Works.
    const mismatchedH1 = `<html><head><title>City Council | Fixture City</title></head><body>
      <main><h1>Public Works</h1><table>
        <tr><td><strong>Avery Quill</strong><br>Director</td><td><strong>Blake Marrow</strong><br>Member</td></tr>
      </table></main>
    </body></html>`;
    expect(page(mismatchedH1).members).toEqual([]);
  });

  it('parses bare and labeled Streamline card terms while flagging unparsed numeric terms', () => {
    for (const [raw, expected] of [
      ['11/30/26', { start: null, end: '2026-11-30' }],
      ['11/30/28', { start: null, end: '2028-11-30' }],
      ['6/30/2024', { start: null, end: '2024-06-30' }],
      ['12/04/2028', { start: null, end: '2028-12-04' }],
      ['2027', { start: null, end: '2027' }],
      ['May 2027', { start: null, end: '2027-05' }],
      ['6-30-2027', { start: null, end: '2027-06-30' }],
      ['June 30 2029', { start: null, end: '2029-06-30' }],
      ['December 2026', { start: null, end: '2026-12' }],
      ['Ends December 3, 2027', { start: null, end: '2027-12-03' }],
      ['Appointment ending 12/2026', { start: null, end: '2026-12' }],
      [
        'Term Began December 2024 - Appointment Ends December 2028',
        { start: '2024-12', end: '2028-12' },
      ],
      ['12/02/2022 to 12/04 /2026', { start: '2022-12-02', end: '2026-12-04' }],
      ['(2025-2029)', { start: '2025', end: '2029' }],
      ['current term will expire on 12/31/27', { start: null, end: '2027-12-31' }],
    ] as const) {
      expect(parseStreamlineCardTerm(raw), raw).toEqual({ term: expected, unparsedTerm: false });
    }

    for (const unparsed of [
      'Next election date 11/3/2026',
      'Next election date 11/2/2028',
      '4 years',
      'Term 4 Years',
      '4 Year Term',
      '4 year term (2027)',
      'Elected 2003',
      '2024 - Present',
    ]) {
      expect(parseStreamlineCardTerm(unparsed), unparsed).toEqual({
        term: null,
        unparsedTerm: true,
      });
    }

    expect(parseStreamlineCardTerm('At Will')).toEqual({ term: null, unparsedTerm: false });
  });

  it('reads real official Streamline special-district board fixtures cleanly with zero PII', () => {
    const fixtureDir = join(import.meta.dirname, '__fixtures__');
    const readFixture = (file: string, url: string) => {
      const html = readFileSync(join(fixtureDir, file), 'utf8');
      return { html, read: readBodyPage({ url, html, role: 'members', today: '2026-12-27' }) };
    };

    // Alpine Springs: bare MM/DD/YY dates after Term: label (4 expired 2026-11-30, 1 current 2028-11-30).
    const alpine = readFixture(
      'streamline-alpine-springs.html',
      'https://www.alpinesprings.org/board-members',
    );
    expect(alpine.read.family).toBe('streamline');
    expect(alpine.read.members).toHaveLength(5);
    expect(alpine.read.members.map((m) => [m.name.full, m.termEnd])).toEqual([
      ['Janet Grant', '2026-11-30'],
      ['Bert Clement', '2028-11-30'],
      ['Evan Salke', '2026-11-30'],
      ['Christine York', '2026-11-30'],
      ['Kurt Gooding', '2026-11-30'],
    ]);
    expectQuotesClean(alpine.read, alpine.html);

    // Seeley County Water District: all 5/5 read despite zero-width characters in name and term.
    const seeley = readFixture(
      'streamline-seeley-water.html',
      'https://seeleywater.specialdistrict.org/board-members',
    );
    expect(seeley.read.family).toBe('streamline');
    expect(seeley.read.members).toHaveLength(5);
    expect(seeley.read.members.map((m) => [m.name.full, m.termStart, m.termEnd])).toEqual([
      ['Bianca M. Vasquez', '2025', '2029'],
      ['Keith Baird', '2026', '2028'],
      ['Jason Grima', '2026', '2030'],
      ['Donald Murphy', '2021', '2026'],
      ['Leslie Hill', '2021', '2026'],
    ]);
    expectQuotesClean(seeley.read, seeley.html);

    // Chester Public Utility District: all 5/5 read despite inner h2 headings inside the intro article.
    const chester = readFixture(
      'streamline-chester-pud.html',
      'https://www.chesterpud.org/board-members',
    );
    expect(chester.read.family).toBe('streamline');
    expect(chester.read.members).toHaveLength(5);
    expect(chester.read.members.map((m) => [m.name.full, m.termEnd])).toEqual([
      ['Steve Graffweg', '2027-12-03'],
      ['Tami Tharpe', '2027-12-03'],
      ['Kimberly Green', '2027-12-03'],
      ['Rick Paulsen', '2027-12-03'],
      ['Justin Bottini', '2027-12-03'],
    ]);
    expectQuotesClean(chester.read, chester.html);

    // Apple Valley Foothill: Next election date yields no termEnd and flags unparsedTerm (staff dropped).
    const avfcwd = readFixture(
      'streamline-avfcwd.html',
      'https://avfcwd.specialdistrict.org/board-members',
    );
    expect(avfcwd.read.family).toBe('streamline');
    expect(avfcwd.read.members).toHaveLength(5);
    expect(avfcwd.read.members.every((m) => m.termEnd === null && m.unparsedTerm === true)).toBe(
      true,
    );
    expect(avfcwd.read.counts['member_unparsed_term']).toBe(5);
    expectQuotesClean(avfcwd.read, avfcwd.html);
  });

  it('refuses Streamline foundation, association, executive, and advisory boards and excludes open-position vacancies', () => {
    const makeStreamlineBoard = (title: string, heading: string) => `<html>
      <head><title>${title}</title></head>
      <body><main>
        <article id="poc" class="full-poc"><header><h2><span>${heading}</span></h2></header></article>
        <section class="poc-instances"><div class="items">
          <article class="poc-instance"><a class="inner" href="/a"><header><h3><span>Avery Quill</span></h3></header><p class="teaser"><strong>Position:</strong> President<br><strong>Term:</strong> 2028<br></p></a></article>
          <article class="poc-instance"><a class="inner" href="/b"><header><h3><span>Blake Marrow</span></h3></header><p class="teaser"><strong>Position:</strong> Director<br><strong>Term:</strong> 2028<br></p></a></article>
        </div></section>
      </main></body>
    </html>`;

    for (const [title, heading] of [
      ['Board Members - Fixture Parks Foundation', 'Board Members'],
      ['Foundation Board Members - Fixture District', 'Foundation Board Members'],
      ['Board Members - Special Districts Association', 'Board Members'],
      ['Executive Board - State Water Association', 'Executive Board'],
      ['Board Members - Citizens Advisory Board', 'Board Members'],
      ['Advisory Board - Fixture District', 'Advisory Board'],
    ] as const) {
      const read = page(makeStreamlineBoard(title, heading));
      expect(read.members, `${title} / ${heading}`).toEqual([]);
    }

    const numberedHtml = `<html>
      <head><title>Board Members - Fixture Water Control District</title></head>
      <body><main>
        <article id="poc" class="full-poc"><header><h2><span>Board Members</span></h2></header></article>
        <section class="poc-instances"><div class="items">
          <article class="poc-instance"><a class="inner" href="/p1"><header><h3><span>Avery Quill</span></h3></header><p class="teaser"><strong>Position:</strong> 1<br><strong>Term:</strong> 6-30-2027<br></p></a></article>
          <article class="poc-instance"><a class="inner" href="/p2"><header><h3><span>Blake Marrow</span></h3></header><p class="teaser"><strong>Position:</strong> 2 President<br><strong>Term:</strong> June 30 2029<br></p></a></article>
          <article class="poc-instance"><a class="inner" href="/p3"><header><h3><span>Open Position</span></h3></header><p class="teaser"><strong>Position:</strong> 3<br><strong>Term:</strong> June 30 2029<br></p></a></article>
        </div></section>
      </main></body>
    </html>`;
    const numbered = page(numberedHtml);
    expect(numbered.family).toBe('streamline');
    expect(summary(numbered).map((m) => [m.name, m.seat, m.end])).toEqual([
      ['Avery Quill', 'Position 1', '2027-06-30'],
      ['Blake Marrow', 'Position 2', '2029-06-30'],
    ]);
    expectQuotesClean(numbered, numberedHtml);
  });

  it('handles WV town fixes: Vice Mayor / Council Vice President as member, out-of-order wards, combined Recorder / Treasurer, and Flatwoods prose bio placeholders with stripped street addresses (CR-43)', () => {
    expect(roleOfTitle('Vice Mayor', null)).toBe('member');
    expect(roleOfTitle('Council Vice President', null)).toBe('member');
    expect(roleOfTitle('Recorder / Treasurer', null)).toBe('member');
    expect(roleOfTitle('Town Recorder / Treasurer', null)).toBe('member');

    const wvHtml = `<html><head><title>Town Council | Fixture WV</title></head><body><main>
      <h1>Town Council</h1>
      <ul>
        <li>Mayor: Avery Quill, 123 Example Rd., Flatwoods, WV 26621</li>
        <li>Vice Mayor: Blake Marrow</li>
        <li>Council Vice President: Casey Vale</li>
        <li>Recorder / Treasurer: Dana North</li>
        <li>Ward 1: Emery Lane</li>
        <li>Ward 2: Finley Harper</li>
        <li>Ward 3: Gray Mercer</li>
        <li>Ward 5: Hayden Brooks</li>
        <li>Ward 4: Indigo Reid</li>
      </ul>
      <p>Council Member Jules Park - Bio coming soon.</p>
    </main></body></html>`;

    const res = page(wvHtml);
    expect(res.family).toBe('council_roster');
    expect(res.members.map((m) => [m.name.full, m.role, m.seat, m.title])).toEqual([
      ['Avery Quill', 'mayor', null, 'Mayor'],
      ['Blake Marrow', 'member', null, 'Vice Mayor'],
      ['Casey Vale', 'member', null, 'Council Vice President'],
      ['Dana North', 'member', null, 'Recorder / Treasurer'],
      ['Emery Lane', 'member', 'Ward 1', 'Ward 1'],
      ['Finley Harper', 'member', 'Ward 2', 'Ward 2'],
      ['Gray Mercer', 'member', 'Ward 3', 'Ward 3'],
      ['Hayden Brooks', 'member', 'Ward 5', 'Ward 5'],
      ['Indigo Reid', 'member', 'Ward 4', 'Ward 4'],
      ['Jules Park', 'member', null, 'Council Member'],
    ]);
    expectQuotesClean(res, wvHtml);
    expect(JSON.stringify(res.members)).not.toMatch(/114 River|26621/i);
  });

  it('rejects Egg Harbor foundation/booster/PTA/PTO pages via nav/breadcrumb before stripping and stops at committee tables while stripping action words (CR-46)', () => {
    const foundationBreadcrumbHtml = `<html><head><title>Board of Trustees</title></head><body>
      <nav aria-label="Breadcrumb"><ol class="breadcrumb"><li>Home</li><li>Education Foundation</li><li>Board of Trustees</li></ol></nav>
      <main><h1>Board of Trustees</h1><ul>
        <li>Avery Quill, President</li>
        <li>Blake Marrow, Vice President</li>
        <li>Casey Vale, Trustee</li>
      </ul></main>
    </body></html>`;
    expect(page(foundationBreadcrumbHtml).members).toEqual([]);

    const actionAndCommitteeHtml = `<html><head><title>Board of Education</title></head><body><main>
      <h1>Board of Education</h1>
      <table>
        <tr><th>Name</th><th>Title</th></tr>
        <tr><td><a href="mailto:aquill@example.invalid">Email Avery Quill</a></td><td>Board President</td></tr>
        <tr><td><a href="/contact/marrow">Blake Marrow Contact</a></td><td>Vice President</td></tr>
        <tr><td><a href="mailto:cvale@example.invalid">Contact Casey Vale</a></td><td>Board Member</td></tr>
      </table>
      <h2>Board Committees</h2>
      <table>
        <tr><th>Name</th><th>Title</th></tr>
        <tr><td>Dana Committee</td><td>Chair</td></tr>
        <tr><td>Emery Advisory</td><td>Member</td></tr>
      </table>
    </main></body></html>`;

    const res = page(actionAndCommitteeHtml);
    expect(res.members.map((m) => [m.name.full, m.memberPage])).toEqual([
      ['Avery Quill', null],
      ['Blake Marrow', null],
      ['Casey Vale', null],
    ]);
    expect(JSON.stringify(res.members)).not.toMatch(/Dana Committee|Emery Advisory|mailto/i);
  });
});
