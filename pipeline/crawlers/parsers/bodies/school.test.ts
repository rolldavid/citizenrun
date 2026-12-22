import { describe, expect, it } from 'vitest';
import { isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readBodyPage } from './index.ts';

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
});
