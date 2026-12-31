import { describe, expect, it } from 'vitest';
import { isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readBodyPage } from './index.ts';
import { schoolList } from './school.ts';

const names = [
  'Avery Sample',
  'Casey Example',
  'Jordan Fixture',
  'Remy Example',
  'Skyler Sample',
  'Lee Fixture',
  'Parker Test',
  'Ray Example',
  'Robin Fixture',
];
function group(n: number) {
  const label = n === 5 ? '<h2>Board Members</h2>' : '<div><h2>School Board Members</h2></div>';
  const staff =
    n === 5
      ? '<div><b>Payton Example</b><br>Board Secretary<br>staff@example.org</div>'
      : ['Solicitor', 'Tax Collector', 'Superintendent', 'Board Secretary', 'Treasurer']
          .map((role) => '<div><p>Payton Example</p><h5>' + role + '</h5></div>')
          .join('');
  const cards = names.slice(0, n).map((name, i) => {
    const title = i === 0 ? 'President' : i === 1 ? 'Vice-President' : 'Board Member';
    return '<div><p>' + name + '</p><h5>' + title + '</h5><p>omit@example.org</p></div>';
  });
  const nav = n === 5 ? 'Minutes' : 'School Board Newsletter Archives';
  return (
    '<main><p><a href="/other">' +
    nav +
    '</a></p><section>' +
    label +
    cards.join('') +
    staff +
    '</section></main>'
  );
}
function read(html: string, seats = 5) {
  return readBodyPage({
    url: 'https://district.example.org/board',
    role: 'home',
    today: '2026-12-21',
    html,
    schoolBoard: { seats, districtNumber: false },
  }).members;
}
describe('district membership panels', () => {
  it.each([5, 9])('keeps only %i grounded board cards, excluding the office directory', (seats) => {
    const html = group(seats);
    const rows = read(html, seats);
    expect(rows.map((r) => r.name.full)).toEqual(names.slice(0, seats));
    const keys = textKeys(extractHtmlText(html));
    for (const row of rows) {
      expect(row).toMatchObject({
        memberPage: null,
        role: 'member',
        seat: null,
        termEnd: null,
        termStart: null,
        family: 'school_board',
      });
      expect(isQuoteGrounded(row.quote, keys)).toBe(true);
      expect(row.quote).toContain(row.name.full + ' ' + (row.title ?? ''));
      expect(JSON.stringify(row)).not.toMatch(/payton|secretary|staff|omit|contact|email|@/i);
    }
  });
  it('holds unfamiliar, hidden, ambiguous, incomplete or dated panels', () => {
    const html = group(5);
    for (const bad of [
      html.replace('Minutes', 'Archived Members'),
      html.replace('Minutes', '2023'),
      html.replace('Minutes', 'Student Officers'),
      html.replace('Minutes', 'Interim Board'),
      html.replace('Minutes', 'Seat 3'),
      html.replace('Board Members', 'Advisory Board Members'),
      html.replace('Board Member</h5>', 'Treasurer</h5>'),
      html.replace('Board Member</h5>', 'Member</h5>'),
      html.replace('Board Member</h5>', 'Board Member District 2</h5>'),
      html.replace('Vice-President', 'President'),
      html.replace('Board Secretary', 'Board Member'),
      html.replace('Payton Example', 'Casey Example'),
      html.replace('Payton Example', 'Vacant'),
      html.replace('Remy Example', 'Jordan Fixture'),
      html.replace('Casey Example', 'Past Member'),
      html.replace('omit@example.org', 'Term through 2022'),
      html.replace('omit@example.org', ''),
      html.replace('<p>Casey Example', '<p hidden>Casey Example'),
      html.replace('<p>Casey Example', '<p aria-hidden="true">Casey Example'),
      html.replace('<p>Casey Example', '<p style="display:none">Casey Example'),
      html.replace('<h5>Vice-President', '</div><div><h5>Vice-President'),
      html.replace('</section>', '</section><p>Vacant</p>'),
      html + html,
    ])
      expect(read(bad), bad).toHaveLength(0);
    expect(read(group(9), 5)).toHaveLength(0);
    expect(read(group(5), 9)).toHaveLength(0);
  });
});

describe('expanded district-wide school board layouts', () => {
  it.each([3, 6])(
    'reads %i-seat boards with honorifics, dl rosters, and term expiration',
    (seats) => {
      const items = names.slice(0, seats).map((name, i) => {
        const display = i === 0 ? `Dr. ${name}` : name;
        const role = i === 0 ? 'President' : i === 1 ? 'Vice President' : 'Trustee';
        return `<dt>${role}</dt><dd>${display}</dd><dd>Term Expiration: December 2028</dd>`;
      });
      const html = `<main><h2>Meet the Board of Education</h2><dl>${items.join('')}</dl></main>`;
      const rows = read(html, seats);
      expect(rows.map((r) => [r.name.full, r.termEnd, r.family])).toEqual(
        names.slice(0, seats).map((n) => [n, '2028-12', 'school_board']),
      );
      const keys = textKeys(extractHtmlText(html));
      for (const row of rows) {
        expect(isQuoteGrounded(row.quote, keys)).toBe(true);
      }
      expect(read(html, 5)).toHaveLength(0);

      // A numbered district using "Board of Trustees" upgrades the generic dl reading to school_board.
      const trusteesHtml = html.replace(
        'Meet the Board of Education',
        'Meet the Board of Trustees',
      );
      const upgraded = readBodyPage({
        url: 'https://district.example.org/board',
        role: 'home',
        today: '2026-12-21',
        html: trusteesHtml,
        schoolBoard: { seats, districtNumber: true },
      });
      expect(upgraded.family).toBe('school_board');
      expect(upgraded.members.map((r) => [r.name.full, r.termEnd])).toEqual(
        names.slice(0, seats).map((n) => [n, '2028-12']),
      );
    },
  );

  it('reads New England School Committee cards and lists without blocking on committee status', () => {
    const cards = names.slice(0, 5).map((name, i) => {
      const title =
        i === 0
          ? 'School Committee Chair'
          : i === 1
            ? 'School Committee Vice Chair'
            : 'School Committee Member';
      return `<div><p>${name}</p><p>${title}</p><p><a href="mailto:omit@example.org">Email ${name}</a></p></div>`;
    });
    const html = `<main><h1>School Committee</h1>${cards.join('')}</main>`;
    const rows = read(html, 5);
    expect(rows.map((r) => r.name.full)).toEqual(names.slice(0, 5));
    expect(rows.every((r) => r.family === 'school_board')).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/email|omit|@/i);
    // Advisory / finance subcommittees remain strictly rejected.
    expect(
      read(html.replace('<h1>School Committee</h1>', '<h1>Finance Committee</h1>'), 5),
    ).toEqual([]);
  });

  it('reads td-header school board tables for numbered districts', () => {
    const rowsHtml = names
      .slice(0, 5)
      .map((name, i) => {
        const role = i === 0 ? 'Chair' : i === 1 ? 'Vice Chair' : 'Trustee';
        return `<tr><td>${name}, ${role}</td><td>2028</td></tr>`;
      })
      .join('');
    const html = `<main><table><tr><td><strong>Trustees</strong></td><td><strong>Term Ends</strong></td></tr>${rowsHtml}</table></main>`;
    const page = readBodyPage({
      url: 'https://district.example.org/board',
      role: 'members',
      today: '2026-12-21',
      html,
      schoolBoard: { seats: 5, districtNumber: true },
    });
    expect(page.family).toBe('school_board');
    expect(page.members.map((m) => [m.name.full, m.termEnd])).toEqual(
      names.slice(0, 5).map((n) => [n, '2028']),
    );
  });

  it('accepts Rev./Hon. honorifics, quoted nicknames, and safe generational suffixes while rejecting unsafe commas', () => {
    const html = `<main><h2>Board of Education Members</h2>
      <p>Rev. Avery "Ace" Sample, President</p>
      <p>Hon. Casey Example, Jr., Vice President</p>
      <p>Jordan Fixture, Member</p>
    </main>`;
    const rows = read(html, 3);
    expect(rows.map((r) => [r.name.full, r.name.nickname, r.name.suffix])).toEqual([
      ['Avery "Ace" Sample', 'Ace', null],
      ['Casey Example, Jr.', null, 'jr'],
      ['Jordan Fixture', null, null],
    ]);
    // Unsafe comma inside a name (not a generational suffix) is still rejected.
    expect(read(html.replace('Jordan Fixture', 'Fixture, Jordan'), 3)).toEqual([]);
  });

  it('reads multi-column tables, pipe separators, Clerk officers, and term ranges while guarding staff titles', () => {
    const table3 = `<main><table>
      <tr><th>Board Member</th><th>Position</th><th>Term</th></tr>
      <tr><td>Avery Sample</td><td>President</td><td>2024–2028</td></tr>
      <tr><td>Casey Example</td><td>Vice President</td><td>2024–2028</td></tr>
      <tr><td>Jordan Fixture</td><td>Clerk</td><td>2025–2029</td></tr>
      <tr><td>Remy Example</td><td>Trustee</td><td>2025–2029</td></tr>
      <tr><td>Skyler Sample</td><td>Trustee</td><td>2024–2028</td></tr>
    </table></main>`;
    const rows = read(table3, 5);
    expect(rows.map((r) => [r.name.full, r.title, r.termStart, r.termEnd, r.family])).toEqual([
      ['Avery Sample', 'President', '2024', '2028', 'school_board'],
      ['Casey Example', 'Vice President', '2024', '2028', 'school_board'],
      ['Jordan Fixture', 'Clerk', '2025', '2029', 'school_board'],
      ['Remy Example', 'Trustee', '2025', '2029', 'school_board'],
      ['Skyler Sample', 'Trustee', '2024', '2028', 'school_board'],
    ]);
    // Rejects expired range or inverted range in schoolList (never upgrades to school_board).
    for (const badTable of [
      table3.replace('2024–2028', '2022–2026'),
      table3.replace('2024–2028', '2029–2025'),
    ]) {
      const badText = extractHtmlText(badTable);
      expect(schoolList(badText, textKeys(badText), 5, '2026-12-21', badTable)).toEqual([]);
      expect(
        readBodyPage({
          url: 'https://district.example.org/board',
          role: 'home',
          today: '2026-12-21',
          html: badTable,
          schoolBoard: { seats: 5, districtNumber: false },
        }).family,
      ).not.toBe('school_board');
    }

    // 2-column Name | Role table without term column.
    const table2 = `<main><table>
      <tr><th>Trustees</th><th>Role</th></tr>
      <tr><td>Avery Sample</td><td>President</td></tr>
      <tr><td>Casey Example</td><td>Vice President</td></tr>
      <tr><td>Jordan Fixture</td><td>Trustee</td></tr>
    </table></main>`;
    expect(read(table2, 3).map((r) => [r.name.full, r.title])).toEqual([
      ['Avery Sample', 'President'],
      ['Casey Example', 'Vice President'],
      ['Jordan Fixture', 'Trustee'],
    ]);

    // Pipe inline separator and Clerk under explicit membership heading.
    const piped = `<main><h2>Board of Education Members</h2>
      <ul>
        <li>Avery Sample | President</li>
        <li>Casey Example | Vice President</li>
        <li>Jordan Fixture | Clerk</li>
      </ul>
    </main>`;
    expect(read(piped, 3).map((r) => [r.name.full, r.title])).toEqual([
      ['Avery Sample', 'President'],
      ['Casey Example', 'Vice President'],
      ['Jordan Fixture', 'Clerk'],
    ]);
    // Clerk without explicit membership heading is rejected to avoid staff.
    expect(read(piped.replace('Board of Education Members', 'Board of Education'), 3)).toEqual([]);
    // Staff titles inside a table or list remain strictly rejected.
    expect(read(piped.replace('Clerk', 'Superintendent'), 3)).toEqual([]);
    expect(read(piped.replace('Clerk', 'Business Manager'), 3)).toEqual([]);
  });

  it('reads wrapped alphabetically ordered panels and boardCards with terms and zero PII', () => {
    const wrappedPanel = `<main><section>
      <h2>School Board Members</h2>
      <div class="staff-grid">
        <article class="staff-card"><p>Avery Sample</p><h4>Board Member</h4><p>omit1@example.org</p></article>
        <article class="staff-card"><p>Casey Example</p><h4>Board President</h4><p>omit2@example.org</p></article>
        <article class="staff-card"><p>Jordan Fixture</p><h4>Board Member</h4><p>omit3@example.org</p></article>
        <article class="staff-card"><p>Remy Example</p><h4>Board Vice President</h4><p>omit4@example.org</p></article>
        <article class="staff-card"><p>Skyler Sample</p><h4>Board Member</h4><p>omit5@example.org</p></article>
        <article class="staff-card"><p>Payton Example</p><h4>Business Manager</h4><p>staff1@example.org</p></article>
        <article class="staff-card"><p>Taylor Fixture</p><h4>Administrative Assistant</h4><p>staff2@example.org</p></article>
      </div>
    </section></main>`;
    const panelRows = read(wrappedPanel, 5);
    expect(panelRows.map((r) => [r.name.full, r.title])).toEqual([
      ['Avery Sample', 'Board Member'],
      ['Casey Example', 'Board President'],
      ['Jordan Fixture', 'Board Member'],
      ['Remy Example', 'Board Vice President'],
      ['Skyler Sample', 'Board Member'],
    ]);
    expect(JSON.stringify(panelRows)).not.toMatch(/payton|taylor|business|administrative|omit|@/i);

    const cardsWithTerms = `<main><p>Welcome to our school board</p>
      <p>Avery Sample</p><p>Board of Trustees President</p><p>Term: 2024–2028</p><p>omit1@example.org</p>
      <p>Casey Example</p><p>Board of Trustees Vice President</p><p>Term: 2024–2028</p><p>omit2@example.org</p>
      <p>Jordan Fixture</p><p>Board of Trustees Member</p><p>Term: 2025–2029</p><p>omit3@example.org</p>
    </main>`;
    const cardRows = read(cardsWithTerms, 3);
    expect(cardRows.map((r) => [r.name.full, r.termStart, r.termEnd, r.family])).toEqual([
      ['Avery Sample', '2024', '2028', 'school_board'],
      ['Casey Example', '2024', '2028', 'school_board'],
      ['Jordan Fixture', '2025', '2029', 'school_board'],
    ]);
    expect(JSON.stringify(cardRows)).not.toMatch(/omit|@/i);
    // Rejects inconsistent or expired terms on board cards.
    expect(read(cardsWithTerms.replace('<p>Term: 2025–2029</p>', ''), 3)).toEqual([]);
    expect(read(cardsWithTerms.replace('Term: 2025–2029', 'Term: 2022–2026'), 3)).toEqual([]);
  });

  it('rejects stale 2024-25 and 2025-26 school-year headings while accepting current 2026-27 lists', () => {
    const listHtml = (headingText: string) => `<main><h2>${headingText}</h2>
      <ul>
        <li>Avery Sample, President</li>
        <li>Casey Example, Vice President</li>
        <li>Jordan Fixture, Member</li>
        <li>Remy Example, Member</li>
        <li>Skyler Sample, Member</li>
        <li>Lee Fixture, Member</li>
        <li>Parker Test, Member</li>
      </ul>
    </main>`;

    for (const staleHeading of [
      '2024-25 Board of Education Members',
      '2024-2025 School Board Members',
      '2025-26 Board of Education Members',
      '2025-2026 Board of Education',
    ]) {
      expect(read(listHtml(staleHeading), 7), staleHeading).toEqual([]);
    }

    // Current 2026-27 heading succeeds in both December 2026 and January 2027.
    for (const today of ['2026-12-26', '2027-01-15']) {
      const current = readBodyPage({
        url: 'https://district.example.org/board',
        role: 'members',
        today,
        html: listHtml('2026-27 Board of Education Members'),
        schoolBoard: { seats: 7, districtNumber: false },
      });
      expect(current.family).toBe('school_board');
      expect(current.members).toHaveLength(7);
    }
  });

  it('excludes trailing non-member secretary/treasurer/bookkeeper staff lines and rejects TBD placeholders', () => {
    const eightWithStaff = `<main><h2>Board of Education Members</h2>
      <ul>
        <li>Avery Sample, President</li>
        <li>Casey Example, Vice President</li>
        <li>Jordan Fixture, Treasurer</li>
        <li>Remy Example, Member</li>
        <li>Skyler Sample, Member</li>
        <li>Lee Fixture, Member</li>
        <li>Parker Test, Member</li>
        <li>Morgan Staff, Board Secretary</li>
      </ul>
    </main>`;
    const rows = read(eightWithStaff, 7);
    expect(rows.map((r) => r.name.full)).toEqual(names.slice(0, 7));
    expect(JSON.stringify(rows)).not.toMatch(/Morgan Staff/i);

    // Bookkeeper after 7 voting members is also excluded.
    const withBookkeeper = eightWithStaff.replace('Board Secretary', 'Bookkeeper');
    expect(read(withBookkeeper, 7).map((r) => r.name.full)).toEqual(names.slice(0, 7));

    // TBD placeholder in a seat is rejected as a member.
    const withTbd = eightWithStaff.replace('Parker Test, Member', 'TBD, Member');
    expect(read(withTbd, 7)).toEqual([]);
  });

  it('strips home addresses and private phones from Missouri-style school board lists and tables', () => {
    const listWithPii = `<main><h2>Board of Education Members</h2>
      <p>Avery Sample, President</p>
      <p>123 Oak Street</p>
      <p>Ash Grove, MO 65604</p>
      <p>(417) 555-0101</p>
      <p>Casey Example, Vice President</p>
      <p>456 Pine Avenue, Ash Grove, MO 65604</p>
      <p>417-555-0102</p>
      <p>Jordan Fixture, Member</p>
      <p>789 Maple Road</p>
      <p>Ash Grove, MO 65604</p>
      <p>417-555-0103</p>
    </main>`;
    const listRows = read(listWithPii, 3);
    expect(listRows.map((r) => r.name.full)).toEqual([
      'Avery Sample',
      'Casey Example',
      'Jordan Fixture',
    ]);
    expect(JSON.stringify(listRows)).not.toMatch(/Oak|Pine|Maple|65604|417|555/i);

    const tableWithPii = `<main><table>
      <tr><th>Board Member</th><th>Role</th><th>Term</th><th>Phone</th><th>Home Address</th></tr>
      <tr><td>Avery Sample</td><td>President</td><td>2024–2028</td><td>417-555-0101</td><td>123 Oak St</td></tr>
      <tr><td>Casey Example</td><td>Vice President</td><td>2024–2028</td><td>417-555-0102</td><td>456 Pine Ave</td></tr>
      <tr><td>Jordan Fixture</td><td>Member</td><td>2025–2029</td><td>417-555-0103</td><td>789 Maple Rd</td></tr>
    </table></main>`;
    const tableRows = read(tableWithPii, 3);
    expect(tableRows.map((r) => [r.name.full, r.title, r.termEnd])).toEqual([
      ['Avery Sample', 'President', '2028'],
      ['Casey Example', 'Vice President', '2028'],
      ['Jordan Fixture', 'Member', '2029'],
    ]);
    expect(JSON.stringify(tableRows)).not.toMatch(/Oak|Pine|Maple|417|555/i);
  });

  it('respects not_school_board / foundation classification through every readBodyPage fallback and stops cleanly after last valid member before trailing non-member headings or ended-term lines (CR-46)', () => {
    const eggHarborFoundation = `<html><head><title>Board of Trustees</title></head><body>
      <nav aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/education-foundation">Education Foundation</a> / Board of Trustees</nav>
      <main>
        <h1>Board of Trustees</h1>
        <ul>
          <li>Avery Sample, President</li>
          <li>Casey Example, Vice President</li>
          <li>Jordan Fixture, Trustee</li>
        </ul>
      </main>
    </body></html>`;
    const blocked = readBodyPage({
      url: 'https://district.example.org/education-foundation/board',
      html: eggHarborFoundation,
      role: 'members',
      today: '2026-12-30',
      schoolBoard: { seats: 3, districtNumber: false },
    });
    expect(blocked.members).toEqual([]);
    expect(blocked.counts['not_school_board']).toBe(1);

    // Explicit negative classification blocks even a clean-looking roster through all fallbacks.
    const explicitNegative = readBodyPage({
      url: 'https://district.example.org/board',
      html: `<main><h2>Board of Education Members</h2><p>Avery Sample, President</p><p>Casey Example, Vice President</p><p>Jordan Fixture, Member</p></main>`,
      role: 'members',
      today: '2026-12-30',
      schoolBoard: { seats: 3, districtNumber: false },
      schoolBoardClassification: 'not_school_board',
    });
    expect(explicitNegative.members).toEqual([]);

    // Partial district_cms count is refused when explicit verified schoolBoard size is larger.
    const partialCards = `<html><head><title>School Committee</title></head><body><main>
      <h1>School Committee</h1>
      <div class="board-member-card"><h3 class="member-name">Avery Sample</h3><p class="member-role">Chair</p></div>
      <div class="board-member-card"><h3 class="member-name">Casey Example</h3><p class="member-role">Vice Chair</p></div>
      <div class="board-member-card"><h3 class="member-name">Jordan Fixture</h3><p class="member-role">Board Member</p></div>
    </main></body></html>`;
    const refusedPartial = readBodyPage({
      url: 'https://district.example.org/school-committee',
      html: partialCards,
      role: 'members',
      today: '2026-12-30',
      schoolBoard: { seats: 8, districtNumber: false },
    });
    expect(refusedPartial.members).toEqual([]);
    expect(refusedPartial.counts['partial_count_refused']).toBe(1);

    // Mechanicville / Silver Creek: trailing non-member heading or ended-term line after last valid member
    // stops cleanly right AFTER the last valid member without dropping that member.
    const trailingHeadingHtml = `<main>
      <h2>Board of Education Members</h2>
      <p>Avery Sample, President</p>
      <p>Casey Example, Vice President</p>
      <p>Jordan Fixture, Member</p>
      <h3>Standing Committees</h3>
      <p>Finance Committee</p>
    </main>`;
    expect(read(trailingHeadingHtml, 3).map((r) => r.name.full)).toEqual([
      'Avery Sample',
      'Casey Example',
      'Jordan Fixture',
    ]);

    const trailingEndedTermHtml = `<main>
      <h2>Board of Education Members</h2>
      <p>Avery Sample, President</p>
      <p>Casey Example, Vice President</p>
      <p>Jordan Fixture, Member</p>
      <p>Term ended June 30, 2025: Former Member</p>
    </main>`;
    expect(read(trailingEndedTermHtml, 3).map((r) => r.name.full)).toEqual([
      'Avery Sample',
      'Casey Example',
      'Jordan Fixture',
    ]);
  });
});
