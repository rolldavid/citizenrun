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
