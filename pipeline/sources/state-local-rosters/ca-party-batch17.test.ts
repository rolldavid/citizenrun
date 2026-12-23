import { describe, expect, it } from 'vitest';
import {
  CA_PARTY_BATCH17_SOURCES,
  SOURCE_IDS,
  caPartyBatch17Period,
  parseCaSanDiegoDemocraticHtml,
  parseCaSanMateoDemocraticHtml,
} from './ca-party-batch17.ts';

const DAY = '2026-12-23';

describe('ca-party-batch17', () => {
  it('declares San Diego and San Mateo Democratic Central Committee sources', () => {
    expect(CA_PARTY_BATCH17_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(caPartyBatch17Period('2025-12-31')).toBe(false);
    expect(caPartyBatch17Period('2026-01-01')).toBe(true);
    expect(caPartyBatch17Period('2028-09-01')).toBe(false);
  });

  it('parses San Diego Public Ballot Members by Assembly District, excluding Ex Officio and Vacant', () => {
    const html = `
      <div class="accordion">
        <div class="accordion__item">
          <div class="accordion__title"><div class="paragraph">Assembly District 74&#8203;</div></div>
          <div class="accordion__content"><div class="paragraph">&#8203;Alex Rivera<br />Jordan Patel<br />[Vacant]</div></div>
        </div>
        <div class="accordion__item">
          <div class="accordion__title"><div class="paragraph">Assembly District 75</div></div>
          <div class="accordion__content"><div class="paragraph">Morgan Chen<br />Samira Pe&ntilde;a</div></div>
        </div>
        <div class="accordion__item">
          <div class="accordion__title"><div class="paragraph">Ex Officio Members</div></div>
          <div class="accordion__content"><div class="paragraph">Casey Brooks</div></div>
        </div>
      </div>
    `;

    const res = parseCaSanDiegoDemocraticHtml(html, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Assembly District 74', 'Alex Rivera'],
      ['Assembly District 74', 'Jordan Patel'],
      ['Assembly District 75', 'Morgan Chen'],
      ['Assembly District 75', 'Samira Peña'],
    ]);
    expect(res.counts.droppedContact).toBe(0);
  });

  it('parses San Mateo paired Supervisorial District table, stripping city suffixes and skipping Ex Officio', () => {
    const html = `
      <h2>Elected Members</h2>
      <table>
        <tbody>
          <tr>
            <td>&nbsp;</td>
            <td colspan="2"><h3>First Supervisorial District</h3></td>
            <td>&nbsp;</td>
            <td colspan="2"><h3>Second Supervisorial District</h3></td>
          </tr>
          <tr>
            <td>&nbsp;</td>
            <td><h4>Alex Rivera, South San Francisco</h4></td>
            <td><img src="photo.jpg" /></td>
            <td>&nbsp;</td>
            <td><h4><span>Jordan Patel</span>, Foster City</h4></td>
            <td><img src="photo2.jpg" /></td>
          </tr>
          <tr>
            <td>&nbsp;</td>
            <td colspan="2"><h3>Fifth Supervisorial District</h3></td>
            <td>&nbsp;</td>
            <td colspan="2"></td>
          </tr>
          <tr>
            <td>&nbsp;</td>
            <td><h4>Morgan Chen</h4></td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
          </tr>
        </tbody>
      </table>
      <h2>Ex Officio Members</h2>
      <p>Casey Brooks, U.S. Congress</p>
    `;

    const res = parseCaSanMateoDemocraticHtml(html, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Supervisorial District 1', 'Alex Rivera'],
      ['Supervisorial District 2', 'Jordan Patel'],
      ['Supervisorial District 5', 'Morgan Chen'],
    ]);
    expect(res.counts.droppedContact).toBe(0);
  });
});
