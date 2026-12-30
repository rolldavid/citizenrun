import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import { IL_COUNTY_2027_SOURCE_ID, ilCounty2027, parseIlCounty2027 } from './adapter.ts';

describe('il-county-2027 adapter', () => {
  it('registers metadata and parses Pike VRMS HTML through parseIlCounty2027', () => {
    expect(ilCounty2027.id).toBe(IL_COUNTY_2027_SOURCE_ID);
    expect(ilCounty2027.state).toBe('IL');
    expect(ilCounty2027.coversLocalOffices).toBe(true);

    const html = `<html><body>
      <h1>PIKE COUNTY, IL — APRIL 6, 2027 CONSOLIDATED ELECTION</h1>
      <table>
        <tr>
          <td><span>Alex Sample</span><span>Filed: Nov 18, 2026</span></td>
          <td><span>Alderman Ward 2</span><span>City of Griggsville</span></td>
          <td></td>
          <td>Active</td>
        </tr>
      </table>
    </body></html>`;
    const parsed = parseIlCounty2027(new TextEncoder().encode(html));
    expect(parsed.rows).toHaveLength(1);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows[0]?.row.name).toBe('Alex Sample');
    expect(parsed.rows[0]?.row.election_date).toBe('2027-04-06');
  });

  it('parses structured Kankakee and LaSalle envelopes and rejects malformed JSON', () => {
    const kankakee = parseIlCounty2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'kankakee',
          rows: [
            {
              district: 'Bourbonnais Elementary #53',
              candidate: 'Jordan Example',
              filedOn: '11/16/2026',
            },
          ],
        }),
      ),
    );
    expect(kankakee.rows).toHaveLength(1);
    expectNoPersonalData(kankakee.rows);
    expect(kankakee.rows[0]?.row.name).toBe('Jordan Example');

    const lasalle = parseIlCounty2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'lasalle',
          regular: [
            {
              officeScope: 'Somonauk CUSD 432',
              officeSlug: null,
              candidateName: 'NO CANDIDATE FILED',
            },
          ],
          writeIn: [
            {
              officeScope: 'Somonauk CUSD 432',
              officeSlug: null,
              candidateName: 'Morgan Writein',
              filedOn: '12/15/2026',
            },
          ],
        }),
      ),
    );
    expect(lasalle.rows).toHaveLength(1);
    expectNoPersonalData(lasalle.rows);
    expect(lasalle.rows[0]?.row.name).toBe('Morgan Writein');

    expect(() => parseIlCounty2027(new TextEncoder().encode('{"kind":"unknown"}'))).toThrow(
      FilingFormatError,
    );
  });
});
