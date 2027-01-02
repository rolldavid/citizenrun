import { describe, expect, it } from 'vitest';
import {
  parseAndValidateCaElectionDate,
  parseCaAlamedaRegistrarHtml,
  parseCaYoloRegistrarHtml,
  resolveCaSplitCanvassReturn,
} from './ca-alameda-yolo.ts';
import { rowCarriesContact } from './types.ts';

describe('CA Alameda and Yolo registrar parsers and split/pooled contest guards', () => {
  it('preserves AC Transit sworn wards and Union Sanitary District pooled Ward 3 seats without dropping or duplicating', () => {
    const alamedaHtml = `
      <html><body>
        <h3>AC Transit</h3>
        <table>
          <tr><td>Ward 1</td><td>Jordan\u200b Vale</td><td>2026 - 2028</td></tr>
          <tr><td>Ward 2</td><td>Morgan Hale</td><td>2024 - 2028</td></tr>
          <tr><td>Ward 3</td><td>Avery Stone</td><td>2026 - 2030</td></tr>
          <tr><td>Ward 4</td><td>Casey Brook</td><td>2026 - 2030</td></tr>
          <tr><td>Ward 5</td><td>Quinn Park</td><td>2026 - 2030</td></tr>
          <tr><td>Ward 6</td><td>Rowan Cedar</td><td>2024 - 2028</td></tr>
          <tr><td>Ward 7</td><td>Taylor Finch</td><td>2026 - 2030</td></tr>
        </table>
        <h3>Union Sanitary District</h3>
        <table>
          <tr><td>Ward 1</td><td>Devon Crest</td><td>2024 - 2028</td></tr>
          <tr><td>Ward 2</td><td>Riley Shaw</td><td>2024 - 2028</td></tr>
          <tr><td>Ward 3</td><td>Skyler Moss</td><td>2026 - 2030</td></tr>
          <tr><td>Ward 3</td><td>Harper Lane</td><td>2024 - 2028</td></tr>
          <tr><td>Ward 3</td><td>Cameron Reed</td><td>2026 - 2030</td></tr>
          <tr><td>Ward 3</td><td>Cameron Reed</td><td>2026 - 2030</td></tr>
        </table>
        <h3>Castro Valley Sanitary District</h3>
        <table>
          <tr><td>Director</td><td>Vacant 12/01/2026</td><td>2024 - 2028</td></tr>
          <tr><td>Director</td><td>Parker Bell</td><td>2022 - 2026</td></tr>
        </table>
      </body></html>
    `;

    const res = parseCaAlamedaRegistrarHtml(alamedaHtml, { readOn: '2026-12-29' });
    const acTransit = res.rows.filter((r) => r.unit.name === 'AC Transit');
    expect(acTransit).toHaveLength(7);
    expect(acTransit[0]?.holder?.full).toBe('Jordan Vale');
    expect(acTransit[0]?.termEnd).toBe('2028-12');

    // Union Sanitary pooled Ward 3 keeps all 3 distinct directors (two 2030 + one 2028) while dropping exact duplicate.
    const unionWard3 = res.rows.filter(
      (r) => r.unit.name === 'Union Sanitary District' && r.seat === 'Ward 3',
    );
    expect(unionWard3).toHaveLength(3);
    expect(unionWard3.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Skyler Moss', '2030-12'],
      ['Harper Lane', '2028-12'],
      ['Cameron Reed', '2030-12'],
    ]);

    expect(res.holds).toEqual([
      {
        body: 'Castro Valley Sanitary District',
        office: 'Director',
        name: null,
        reason: 'vacancy',
      },
      {
        body: 'Castro Valley Sanitary District',
        office: 'Director',
        name: 'Parker Bell',
        reason: 'expired_term',
      },
    ]);
    for (const r of res.rows) {
      expect(rowCarriesContact(r)).toBe(false);
    }
  });

  it('reads Alameda registrar rows whose office stands in a th scope="row" heading cell while skipping header rows', () => {
    const html = `
      <html><body>
        <h3>City of Berkeley</h3>
        <table>
          <thead>
            <tr><th scope="col">Office</th><th scope="col">Incumbent</th><th scope="col">Term</th></tr>
          </thead>
          <tbody>
            <tr><th scope="row">Mayor</th><td>Avery Stone</td><td>2024 - 2028</td></tr>
            <tr><th scope="row">Councilmember, District 1</th><td>Jordan Vale</td><td>2026 - 2030</td></tr>
          </tbody>
        </table>
        <h3>Alameda Unified School District</h3>
        <table>
          <tr><th scope="col">Office</th><th scope="col">Name</th><th scope="col">Term</th></tr>
          <tr><th scope="row">Board Member, Trustee Area 2</th><td>Morgan Hale</td><td>2024 - 2028</td></tr>
        </table>
      </body></html>
    `;
    const res = parseCaAlamedaRegistrarHtml(html, { readOn: '2026-12-29' });
    expect(
      res.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['Berkeley', 'city', 'Mayor', null, 'Avery Stone', '2028-12'],
      ['Berkeley', 'city', 'Councilmember, District 1', 'District 1', 'Jordan Vale', '2030-12'],
      [
        'Alameda Unified School District',
        'school_district',
        'Board Member, Trustee Area 2',
        'Trustee Area 2',
        'Morgan Hale',
        '2028-12',
      ],
    ]);
  });

  it('excludes Yolo landowner entries and holds non-Tuesday West Sacramento election dates (Sunday Nov 3, 2030)', () => {
    expect(parseAndValidateCaElectionDate('November 3, 2030')).toEqual({
      iso: '2030-11-03',
      isTuesday: false,
      invalidReason: 'non_tuesday',
    });
    expect(parseAndValidateCaElectionDate('November 7, 2028')).toEqual({
      iso: '2028-11-07',
      isTuesday: true,
      invalidReason: null,
    });

    const yoloHtml = `
      <html><body>
        <h3>Cities and Special Districts</h3>
        <table>
          <tr>
            <td>City of West Sacramento - Councilmember, District 1</td>
            <td>Ellis Glen</td>
            <td>2026 to 2030</td>
            <td>November 3, 2030</td>
          </tr>
          <tr>
            <td>City of Davis - Councilmember, District 2</td>
            <td>Drew Mercer</td>
            <td>2024 to 2028</td>
            <td>November 7, 2028</td>
          </tr>
          <tr>
            <td>Reclamation District 1600 - Trustee</td>
            <td>Logan Birch</td>
            <td>2025 to 2029</td>
            <td>November 2029 Landowner Election</td>
          </tr>
        </table>
      </body></html>
    `;
    const res = parseCaYoloRegistrarHtml(yoloHtml, { readOn: '2026-12-29' });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.holder?.full).toBe('Drew Mercer');
    expect(res.holds.map((h) => h.reason)).toEqual(['non_tuesday_election_date', 'landowner']);
  });

  it('resolves EBMUD Ward 7 split return via paired multi-county total while holding Short Term and RCV conflicts', () => {
    const ebmud = resolveCaSplitCanvassReturn({
      contestTitle: 'East Bay Municipal Utility District, Ward 7',
      registrarEndYear: 2030,
      electionYear: 2026,
      registrarName: 'Jordan Vale',
      candidates: [
        { name: 'Morgan Hale', countyVotes: 14100, pairedMultiCountyTotal: 22100 },
        { name: 'Jordan Vale', countyVotes: 12900, pairedMultiCountyTotal: 25824 },
      ],
    });
    expect(ebmud).toEqual({
      resolvedWinner: 'Jordan Vale',
      status: 'confirmed_paired_total',
    });

    const shortTermConflict = resolveCaSplitCanvassReturn({
      contestTitle: 'San Leandro Unified School District, District 2 (Short Term)',
      registrarEndYear: 2030,
      electionYear: 2026,
      registrarName: 'Avery Stone',
      candidates: [{ name: 'Avery Stone', countyVotes: 9000, pairedMultiCountyTotal: 9000 }],
    });
    expect(shortTermConflict.status).toBe('held_short_term_conflict');
    expect(shortTermConflict.resolvedWinner).toBeNull();

    const rcvHold = resolveCaSplitCanvassReturn({
      contestTitle: 'Oakland Unified School District, District 6 (RCV)',
      registrarEndYear: 2030,
      electionYear: 2026,
      registrarName: 'Casey Brook',
      candidates: [{ name: 'Casey Brook', countyVotes: 8000, pairedMultiCountyTotal: 8000 }],
    });
    expect(rcvHold.status).toBe('held_rcv_requires_final_transfer');
    expect(rcvHold.resolvedWinner).toBeNull();
  });
});
