import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IA_ISACA_AUDITORS,
  IA_ISACA_DIRECTORY_URL,
  iaIsacaAuditorTitle,
  parseIaIsacaAuditorsHtml,
  readIaIsacaAuditors,
} from './ia-isaca-auditors.ts';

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

describe('Iowa ISACA auditors adapter', () => {
  it('maps canonical Iowa County Auditor titles', () => {
    expect(iaIsacaAuditorTitle('Adair County', 'Auditor')).toBe('Adair County Auditor');
    expect(iaIsacaAuditorTitle("O'Brien County", 'Auditor')).toBe("O'Brien County Auditor");
    expect(iaIsacaAuditorTitle('Adair County', 'Treasurer')).toBeNull();
  });

  it('parses auditor cards with party icons, skips vacant rows, and drops courthouse PII', () => {
    const html = `
      <div class="auditorListing">
        <h2><a href="/adair/">Adair</a></h2>
        <div class="contentDetails"><b>Alex Mercer <i class="far fa-republican"></i></b></div>
        <div class="contentDetails"><b>Adair County Courthouse</b><br>400 Public Square</div>
        <div class="contentDetails"><b>Phone</b><br>(555) 555-0100</div>
      </div>
      <div class="auditorListing">
        <h2><a href="/johnson/">Johnson</a></h2>
        <div class="contentDetails"><b>Jordan Vance <i class="far fa-democrat"></i></b></div>
      </div>
      <div class="auditorListing">
        <h2><a href="/obrien/">O'Brien</a></h2>
        <div class="contentDetails"><b>Taylor Quinn</b></div>
      </div>
      <div class="auditorListing">
        <h2><a href="/story/">Story</a></h2>
        <div class="contentDetails"><b>Vacant</b></div>
      </div>
    `;

    const parsed = parseIaIsacaAuditorsHtml(
      html,
      { sourceUrl: IA_ISACA_DIRECTORY_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.holder?.full, r.party])).toEqual([
      ['Adair County', 'Alex Mercer', 'Republican'],
      ['Johnson County', 'Jordan Vance', 'Democratic'],
      ["O'Brien County", 'Taylor Quinn', null],
    ]);
    expect(parsed?.unread).toEqual(['Story County | Vacant']);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refusedCtx = mockContext({ [IA_ISACA_DIRECTORY_URL]: { status: 403, body: '' } });
    expect(await readIaIsacaAuditors(refusedCtx)).toEqual({
      kind: 'refused',
      directory: IA_ISACA_AUDITORS.key,
      url: IA_ISACA_DIRECTORY_URL,
      status: 403,
    });

    const cards = Array.from({ length: 90 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<div class="auditorListing"><h2>County${a}${b}</h2><div class="contentDetails"><b>Alex Mercer <i class="far fa-republican"></i></b></div></div>`;
    }).join('');
    const okCtx = mockContext({ [IA_ISACA_DIRECTORY_URL]: { status: 200, body: cards } });
    const res = await readIaIsacaAuditors(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.length).toBe(90);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
