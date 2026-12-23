import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_HARRIS_OFFICIALS,
  TX_HARRIS_OFFICIALS_URL,
  parseTxHarrisOfficialsHtml,
  readTxHarrisOfficials,
  txHarrisOfficialTitle,
} from './tx-harris-officials.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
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

describe('Harris County, Texas Elected Officials adapter', () => {
  it('maps Harris County offices and precincts to canonical TX county template titles', () => {
    expect(txHarrisOfficialTitle('Harris County', 'County Judge', null)).toBe(
      'Harris County Judge',
    );
    expect(txHarrisOfficialTitle('Harris County', 'Commissioner', 'Precinct 2')).toBe(
      'Harris County Commissioner, Precinct 2',
    );
    expect(txHarrisOfficialTitle('Harris County', 'Constable', 'Precinct 7')).toBe(
      'Harris County Constable, Precinct 7',
    );
    expect(txHarrisOfficialTitle('Harris County', 'District Clerk', null)).toBe(
      'Harris County District Clerk',
    );
    expect(txHarrisOfficialTitle('Travis County', 'County Judge', null)).toBeNull();
  });

  it('parses all five elected officer sections and ignores Courts links', async () => {
    const html = `
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">County Judge</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>County Judge</span><span>Alex Mercer</span></div></li>
        </ul></div>
      </div>
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">Commissioners</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>Precinct 1</span><span>Jordan Vance</span></div></li>
          <li><div class="HCEOTitle"><span>Precinct 2</span><span>Morgan Ellis</span></div></li>
        </ul></div>
      </div>
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">Administration of Justice</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>Sheriff</span><span>Taylor Quinn</span></div></li>
          <li><div class="HCEOTitle"><span>District Attorney</span><span>Casey Brooks</span></div></li>
        </ul></div>
      </div>
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">Fiscal Services</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>County Treasurer</span><span>Riley Shaw</span></div></li>
        </ul></div>
      </div>
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">Constables</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>Precinct 7</span><span>Jamie “Jay” Parker</span></div></li>
        </ul></div>
      </div>
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">Courts</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>District Civil Courts</span><span></span></div></li>
        </ul></div>
      </div>
    `;
    const parsed = parseTxHarrisOfficialsHtml(html, {
      sourceUrl: TX_HARRIS_OFFICIALS_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.selection])).toEqual([
      ['Commissioner', 'Precinct 1', 'Jordan Vance', 'elected'],
      ['Commissioner', 'Precinct 2', 'Morgan Ellis', 'elected'],
      ['Constable', 'Precinct 7', 'Jamie “Jay” Parker', 'elected'],
      ['County Judge', null, 'Alex Mercer', 'elected'],
      ['County Treasurer', null, 'Riley Shaw', 'elected'],
      ['District Attorney', null, 'Casey Brooks', 'elected'],
      ['Sheriff', null, 'Taylor Quinn', 'elected'],
    ]);

    const ctx = mockContext({ [TX_HARRIS_OFFICIALS_URL]: { status: 200, body: html } });
    const read = await readTxHarrisOfficials(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(TX_HARRIS_OFFICIALS.key);
      expect(read.counts.holders).toBe(7);
    }
  });

  it('fails closed on duplicate seats', () => {
    const html = `
      <div class="DNNContainer_HCEO-Title">
        <div class="contHCEOTitle"><span class="Head">Commissioners</span></div>
        <div class="HCEOWrap"><ul>
          <li><div class="HCEOTitle"><span>Precinct 1</span><span>Alex Mercer</span></div></li>
          <li><div class="HCEOTitle"><span>Precinct 1</span><span>Jordan Vance</span></div></li>
        </ul></div>
      </div>
    `;
    expect(
      parseTxHarrisOfficialsHtml(html, {
        sourceUrl: TX_HARRIS_OFFICIALS_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
