import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_CTAP_OFFICIALS_URL,
  PA_CTAP_TREASURERS,
  paCtapTreasurerTitle,
  parsePaCtapTreasurersHtml,
  readPaCtapTreasurers,
} from './pa-ctap-treasurers.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Pennsylvania CTAP treasurers adapter', () => {
  it('maps canonical PA County Treasurer office titles', () => {
    expect(paCtapTreasurerTitle('Adams County', 'Treasurer')).toBe('Adams County Treasurer');
    expect(paCtapTreasurerTitle('Adams County', 'Sheriff')).toBeNull();
    expect(paCtapTreasurerTitle('Philadelphia', 'Treasurer')).toBeNull();
  });

  it('retains only explicitly elected county treasurers and drops appointed/acting roles and PII', () => {
    const html = `
      <h2>Adams County</h2>
      <div class="county">
        <div class="top-row-txt">
          <div>Alex Mercer</div>
          <div>Elected County Treasurer</div>
          <div><a href="mailto:treasurer@example.org">treasurer@example.org</a></div>
          <div>First Year in Office: 2018</div>
          <div>Current Term Expires: 2029</div>
        </div>
        <table>
          <tr><th>Website:</th><td><a href="https://www.adamscounty.example.gov/">https://www.adamscounty.example.gov/</a></td></tr>
          <tr><th>Address:</th><td>100 Main St., Gettysburg, PA 17325</td></tr>
          <tr><th>Phone:</th><td>(555) 555-0100</td></tr>
        </table>
      </div>
      <h2>Bucks County</h2>
      <div class="county">
        <div class="top-row-txt">
          <div>Jordan Vance</div>
          <div>Acting County Treasurer</div>
        </div>
      </div>
      <h2>Erie County</h2>
      <div class="county">
        <div class="top-row-txt">
          <div>Morgan Reyes</div>
          <div>Director Erie County Bureau of Revenue &amp; Tax Claim</div>
        </div>
      </div>
      <h2>Fulton County</h2>
      <div class="county">
        <div class="top-row-txt">
          <div>Taylor Quinn</div>
          <div>Elected County Treasurer, Tax Claim Director</div>
          <div>Current Term Expires: 2027</div>
        </div>
        <table><tr><th>Website:</th><td><a href="https://fultoncounty.example.gov">site</a></td></tr></table>
      </div>
    `;

    const parsed = parsePaCtapTreasurersHtml(
      html,
      { sourceUrl: PA_CTAP_OFFICIALS_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd, r.unitSite])).toEqual([
      ['Adams County', 'Alex Mercer', '2029', 'https://www.adamscounty.example.gov/'],
      ['Fulton County', 'Taylor Quinn', '2027', 'https://fultoncounty.example.gov'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refusedCtx = mockContext({ [PA_CTAP_OFFICIALS_URL]: { status: 403, body: '' } });
    expect(await readPaCtapTreasurers(refusedCtx)).toEqual({
      kind: 'refused',
      directory: PA_CTAP_TREASURERS.key,
      url: PA_CTAP_OFFICIALS_URL,
      status: 403,
    });

    const cards = Array.from({ length: 50 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<h2>County${a}${b} County</h2><div class="county"><div class="top-row-txt"><div>Alex Mercer</div><div>Elected County Treasurer</div></div></div>`;
    }).join('');
    const okCtx = mockContext({ [PA_CTAP_OFFICIALS_URL]: { status: 200, body: cards } });
    const res = await readPaCtapTreasurers(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.length).toBe(50);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
