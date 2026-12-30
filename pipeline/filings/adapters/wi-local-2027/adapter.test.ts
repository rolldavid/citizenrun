import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import { WI_LOCAL_2027_SOURCE_ID, parseWiLocal2027, wiLocal2027 } from './adapter.ts';

describe('wi-local-2027 adapter', () => {
  it('registers metadata and parses Neenah and Eau Claire envelopes', () => {
    expect(wiLocal2027.id).toBe(WI_LOCAL_2027_SOURCE_ID);
    expect(wiLocal2027.state).toBe('WI');
    expect(wiLocal2027.coversLocalOffices).toBe(true);

    const neenah = parseWiLocal2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'neenah',
          entries: [
            {
              district: '1',
              candidateName: 'Casey Example',
              kind: 'declared',
              filedOn: '12/05/2026',
            },
            {
              district: '2',
              candidateName: 'Robin Sitting',
              kind: 'noncandidacy',
              filedOn: '12/18/2026',
            },
          ],
        }),
      ),
    );
    expect(neenah.rows).toHaveLength(1);
    expectNoPersonalData(neenah.rows);
    expect(neenah.rows[0]?.row.name).toBe('Casey Example');

    const eauClaire = parseWiLocal2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'eau_claire',
          entries: [
            {
              kind: 'candidate',
              district: '3',
              candidateName: 'Taylor Runner',
              status: 'Approved',
              filedOn: '12/10/2026',
            },
          ],
        }),
      ),
    );
    expect(eauClaire.rows).toHaveLength(1);
    expectNoPersonalData(eauClaire.rows);
    expect(eauClaire.rows[0]?.row.status).toBe('qualified');
  });

  it('validates live Neenah roster HTML as listedEmpty and rejects unknown HTML', () => {
    const html = `<table><tr><td><strong>Pat Member</strong> 1st Aldermanic District – Term Expiration: April 2027</td></tr></table>`;
    const parsed = parseWiLocal2027(new TextEncoder().encode(html));
    expect(parsed.rows).toEqual([]);
    expect(parsed.listedEmpty).toBe(true);
    expect(parsed.withheld).toBe(1);

    expect(() =>
      parseWiLocal2027(new TextEncoder().encode('<html><body>empty</body></html>')),
    ).toThrow(FilingFormatError);
  });
});
