import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_CCTPTA_ROSTER_URL,
  CO_CCTPTA_TREASURERS,
  coCctptaTreasurerTitle,
  parseCoCctptaTreasurersHtml,
  readCoCctptaTreasurers,
} from './co-cctpta-treasurers.ts';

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

describe('Colorado CCTPTA treasurers adapter', () => {
  it('maps elected CO County Treasurer titles and excludes Denver and Broomfield', () => {
    expect(coCctptaTreasurerTitle('Adams County', 'Treasurer')).toBe('Adams County Treasurer');
    expect(coCctptaTreasurerTitle('El Paso County', 'Treasurer')).toBe('El Paso County Treasurer');
    expect(coCctptaTreasurerTitle('Denver County', 'Treasurer')).toBeNull();
    expect(coCctptaTreasurerTitle('Broomfield County', 'Treasurer')).toBeNull();
  });

  it('parses elected treasurers, skips Denver/Broomfield and vacant rows, and drops PII', () => {
    const html = `
      <ul>
        <li class="member-roster-card-column">
          <h5>Adams County Treasurer &amp; Public Trustee</h5>
          <p><strong>Alex Mercer</strong><br/>100 Main St.<br/>Phone: 555-555-0100</p>
          <p><a href="mailto:treas@example.org">treas@example.org</a><br/>Website: <a href="https://adams.example.gov">adams.example.gov</a></p>
        </li>
        <li class="member-roster-card-column">
          <h5>Denver City and County Treasurer</h5>
          <p><strong>Morgan Reyes, CCTA contact</strong></p>
        </li>
        <li class="member-roster-card-column">
          <h5>Broomfield City and County Treasurer &amp; Public Trustee</h5>
          <p><strong>Taylor Quinn</strong></p>
        </li>
        <li class="member-roster-card-column">
          <h5>Boulder County Treasurer</h5>
          <p><strong>Jordan Vance</strong></p>
          <p>Website: <a href="https://boulder.example.gov">boulder.example.gov</a></p>
        </li>
      </ul>
    `;

    const parsed = parseCoCctptaTreasurersHtml(
      html,
      { sourceUrl: CO_CCTPTA_ROSTER_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.unitSite]),
    ).toEqual([
      ['Adams County', 'Treasurer', 'Alex Mercer', 'https://adams.example.gov'],
      ['Boulder County', 'Treasurer', 'Jordan Vance', 'https://boulder.example.gov'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refusedCtx = mockContext({ [CO_CCTPTA_ROSTER_URL]: { status: 403, body: '' } });
    expect(await readCoCctptaTreasurers(refusedCtx)).toEqual({
      kind: 'refused',
      directory: CO_CCTPTA_TREASURERS.key,
      url: CO_CCTPTA_ROSTER_URL,
      status: 403,
    });

    const cards = Array.from({ length: 55 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<li class="member-roster-card-column"><h5>County${a}${b} County Treasurer</h5><p><strong>Alex Mercer</strong></p></li>`;
    }).join('');
    const okCtx = mockContext({
      [CO_CCTPTA_ROSTER_URL]: { status: 200, body: `<ul>${cards}</ul>` },
    });
    const res = await readCoCctptaTreasurers(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.length).toBe(55);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
