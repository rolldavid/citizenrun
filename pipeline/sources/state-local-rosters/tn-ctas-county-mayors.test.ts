import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TN_CTAS_COUNTY_MAYORS,
  TN_CTAS_COUNTY_MAYORS_URL,
  normalizeTnCounty,
  parseTnCtasCountyMayors,
  readTnCtasCountyMayors,
  tnCtasCountyMayorTitle,
} from './tn-ctas-county-mayors.ts';

function mockContext(responses: Readonly<Record<string, string>>): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const body = responses[req.url];
        if (body === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('tn-ctas-county-mayors', () => {
  it('normalizes Tennessee county names and maps exact county mayor titles', () => {
    expect(normalizeTnCounty('Dekalb')).toBe('DeKalb County');
    expect(normalizeTnCounty('Mcminn')).toBe('McMinn County');
    expect(normalizeTnCounty('Anderson')).toBe('Anderson County');
    expect(tnCtasCountyMayorTitle('Anderson County', 'County Mayor')).toBe('Anderson County Mayor');
    expect(tnCtasCountyMayorTitle('Anderson County', 'Sheriff')).toBeNull();
  });

  it('parses sitting county mayors while discarding addresses, phones, emails, and vacant rows', () => {
    const html = `
      <table><tbody>
        <tr>
          <td class="views-field-field-county">Anderson</td>
          <td class="views-field-title"><a href="/official/morgan-ellis">Morgan Ellis</a></td>
          <td class="views-field-field-zip-preferred">100 Main St<br>Clinton, TN 37716</td>
          <td class="views-field-nothing">(865) 555-0100<br>mayor@example.gov</td>
        </tr>
        <tr>
          <td class="views-field-field-county">Dekalb</td>
          <td class="views-field-title"><a href="/official/casey-rivera">Casey Rivera</a></td>
          <td class="views-field-field-zip-preferred">PO Box 10<br>Smithville, TN 37166</td>
          <td class="views-field-nothing">(615) 555-0101<br>office@example.gov</td>
        </tr>
        <tr>
          <td class="views-field-field-county">Bedford</td>
          <td class="views-field-title">Vacant</td>
          <td class="views-field-field-zip-preferred">1 Public Sq</td>
          <td class="views-field-nothing">(931) 555-0102</td>
        </tr>
      </tbody></table>
    `;

    const parsed = parseTnCtasCountyMayors(html, {
      sourceUrl: TN_CTAS_COUNTY_MAYORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.unread).toBe(1);
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]).toMatchObject({
      directory: TN_CTAS_COUNTY_MAYORS.key,
      unit: { state: 'TN', name: 'Anderson County', kind: 'county', county: null },
      officeTitle: 'County Mayor',
      selection: 'elected',
      holder: { full: 'Morgan Ellis', first: 'Morgan', last: 'Ellis' },
    });
    expect(parsed?.rows[1]?.unit.name).toBe('DeKalb County');
  });

  it('reads through RunContext and fails closed on empty tables', async () => {
    const emptyCtx = mockContext({ [TN_CTAS_COUNTY_MAYORS_URL]: '<html><body></body></html>' });
    expect(await readTnCtasCountyMayors(emptyCtx)).toEqual({
      kind: 'format',
      directory: TN_CTAS_COUNTY_MAYORS.key,
      url: TN_CTAS_COUNTY_MAYORS_URL,
    });
  });
});
