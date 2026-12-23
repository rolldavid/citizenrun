import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfItem } from './va.ts';
import {
  OH_CINCINNATI_COUNCIL,
  OH_CINCINNATI_COUNCIL_URL,
  parseCincinnatiCouncilPages,
  readCincinnatiCouncil,
} from './oh-cincinnati-council.ts';

function item(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: 10 };
}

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
          contentType: 'application/pdf',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Cincinnati City Council PDF adapter', () => {
  it('parses Mayor and At-Large Council Members while ignoring contact and staff columns', () => {
    const page1: PdfItem[] = [
      item('MAYOR', 36, 608),
      item('Jordan Mercer', 36, 586),
      item('mayor@example.invalid', 36, 576),
      item('150', 190, 586),
      item('Staff Assistant', 320, 586),
      item('Casey Vance (Vice-Mayor)', 36, 506),
      item('casey@example.invalid', 36, 497),
      item('Morgan Ellis (Pres Pro Tempore)', 36, 449),
      item('Taylor Quinn-Reyes', 35, 355),
    ];
    const parsed = parseCincinnatiCouncilPages(
      [page1],
      { sourceUrl: OH_CINCINNATI_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.role, r.holder?.full])).toEqual([
      ['City Council Member', 'At-Large', 'Vice-Mayor', 'Casey Vance'],
      ['City Council Member', 'At-Large', 'Pres Pro Tempore', 'Morgan Ellis'],
      ['City Council Member', 'At-Large', null, 'Taylor Quinn-Reyes'],
      ['Mayor', null, null, 'Jordan Mercer'],
    ]);
  });

  it('fails closed when fewer than all 10 Cincinnati elected seats are present', async () => {
    const ctx = mockContext({ [OH_CINCINNATI_COUNCIL_URL]: { status: 200, body: 'PDF' } });
    const result = await readCincinnatiCouncil(ctx, {
      pdfItems: () => Promise.resolve([[item('MAYOR', 36, 608), item('Jordan Mercer', 36, 586)]]),
    });
    expect(result).toEqual({
      kind: 'format',
      directory: OH_CINCINNATI_COUNCIL.key,
      url: OH_CINCINNATI_COUNCIL_URL,
    });
  });
});
