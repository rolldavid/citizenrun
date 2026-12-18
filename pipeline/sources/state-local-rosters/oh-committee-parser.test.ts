import { describe, expect, it } from 'vitest';
import { formBody, parseCommittee } from './oh-committee-parser.ts';

const day = '2026-12-18';
const controls = `<input name="__VIEWSTATE" type="hidden" value="a+b=">
  <input name="__VIEWSTATEGENERATOR" type="hidden" value="other">
  <input name="__EVENTVALIDATION" type="hidden" value="valid">
  <input name="unused" type="hidden" value="not included">
  <input name="output" type="radio" value="rdo_screen">
  <input name="btnsubmit" type="submit" value="Display Officials">
  <select name="cmbDistrictCat"><option value="X2">All officials</option>
  <option value="21" selected>CENTRAL COMMITTEE MEMBERS</option></select>`;
function page(cards: string) {
  return `<form action="./cnm.aspx" method="post">
    <p>The Elected Official Information was last updated: 12/17/26 09:00:00 PM</p>
    ${controls}${cards}</form>`;
}
const title = 'DEMOCRAT CENTRAL COMMITTEE MEMBER - EXAMPLE A';
const terms = 'Commences: 5/1/2026 Expires: 4/30/2028';
const card = `<div class="officeWrap">
  <div class="officeHeader"><h2><span>${title}</span>
    (2 Year Term) Total Seats:1</h2></div>
  <div class="officeData">
    <div>Alex Example (D) *Appointed*</div><div>Ignored location</div>
    <div>Ignored channel</div><div>${terms} Next Election: 3/21/2028</div>
  </div></div>`;

describe('Ohio public central committee report', () => {
  it('replays only the public screen fields', () => {
    const form = page('').replace(' selected', '');
    const body = formBody(form);
    expect(Object.fromEntries(new URLSearchParams(body ?? ''))).toEqual({
      __VIEWSTATE: 'a+b=',
      __VIEWSTATEGENERATOR: 'other',
      __EVENTVALIDATION: 'valid',
      output: 'rdo_screen',
      cmbDistrictCat: '21',
      btnsubmit: 'Display Officials',
    });
    for (const invalid of [
      form + form,
      form.replace('cnm.aspx', 'other.aspx'),
      form.replace('CENTRAL COMMITTEE MEMBERS', 'ALL OFFICIALS'),
      form.replace('__VIEWSTATE', 'unused'),
      form.replace('rdo_screen', 'rdo_csv'),
      form.replace('21', '22'),
    ])
      expect(formBody(invalid)).toBeNull();
  });
  it('separates the parties, the report date and term, and omits unrelated fields', () => {
    const other = card
      .replace(title, 'REPUBLICAN - EXAMPLE A - CENTRAL COMM')
      .replace('Alex Example (D) *Appointed*', 'Morgan Sample (R)');
    const result = parseCommittee(page(card + other), day);
    expect(result.asOf).toBe('2026-12-17');
    expect(result.rows).toEqual([
      {
        party: 'democratic',
        precinct: 'EXAMPLE A',
        name: 'Alex Example',
        termStart: '2026-05-01',
        termEnd: '2028-04-30',
        appointed: true,
        quote: title + ' … Alex Example (D) *Appointed* … ' + terms,
      },
      expect.objectContaining({ party: 'republican', name: 'Morgan Sample', appointed: false }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Ignored|Next Election|VIEWSTATE|unused/u);
    expect(
      parseCommittee(page(card.replace(title, 'DEMOCRATIC CENTRAL COMMITTEE - EXAMPLE A')), day)
        .counts.accepted,
    ).toBe(1);
  });
  it('does not resolve a conflict by source order', () => {
    const vacancy = card.replace('Seats:1', 'Seats:1 Vacancies:1');
    for (const cards of [card + card, card + vacancy, vacancy + card]) {
      const result = parseCommittee(page(cards), day);
      expect(result.rows).toEqual([]);
      expect(result.counts.duplicates).toBeGreaterThan(0);
    }
  });
  it('rejects unselected, stale, invalid, future or ambiguous report dates', () => {
    const html = page(card);
    for (const bad of [
      html.replace(' selected', ''),
      html.replace('12/17/26', '12/10/26'),
      html.replace('12/17/26', '12/19/26'),
      html.replace('12/17/26', '11/31/26'),
      html.replace('last updated', 'created'),
      html + html,
    ]) {
      expect(parseCommittee(bad, day)).toMatchObject({ rows: [], asOf: null });
    }
    expect(parseCommittee(html, '2026-11-31').asOf).toBeNull();
  });
  it('withholds mixed, incomplete and inactive records', () => {
    for (const [from, to] of [
      ['Seats:1', 'Seats:2'],
      ['Seats:1', 'Seats:1 Vacancies:1'],
      ['DEMOCRAT', 'LIBERTARIAN'],
      ['(D)', '(R)'],
      ['(D)', ''],
      ['DEMOCRAT', 'STATE DEMOCRAT'],
      ['Alex Example', 'Vacant Seat'],
      ['Alex Example', 'Alex Example 123'],
      ['Alex Example', 'Alex Example@'],
      ['*Appointed*', '(former)'],
      ['Alex Example', '<span>Alex Example</span>'],
      ['5/1/2026', '12/18/2026'],
      ['4/30/2028', '12/18/2026'],
      ['4/30/2028', '2/30/2028'],
      ['4/30/2028', '5/2/2033'],
      ['Commences', 'Next Election'],
      ['Expires', 'Updated'],
    ] as const)
      expect(parseCommittee(page(card.replace(from, to)), day).rows).toEqual([]);
  });
});
