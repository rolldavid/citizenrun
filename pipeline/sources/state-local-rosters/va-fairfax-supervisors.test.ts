import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VA_FAIRFAX_SUPERVISORS,
  VA_FAIRFAX_SUPERVISORS_URL,
  parseFairfaxSupervisorsHtml,
  readFairfaxSupervisors,
} from './va-fairfax-supervisors.ts';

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

describe('Fairfax County Board of Supervisors adapter', () => {
  it('parses Chairman At-Large, Vice-Chairman, and magisterial district supervisors including suffixes', () => {
    const html = `
      <h2>Department Resources</h2>
      <h2>Jordan C. Mercer, Chairman</h2>
      <h2>Casey L. Vance, Vice-Chairman, Sully District</h2>
      <h2>Morgan N. Ellis, Jr., Dranesville District</h2>
      <h2>Taylor A. Quinn, Mount Vernon District</h2>
    `;
    const parsed = parseFairfaxSupervisorsHtml(
      html,
      { sourceUrl: VA_FAIRFAX_SUPERVISORS_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.role, r.holder?.full])).toEqual([
      ['At-Large', 'Chairman', 'Jordan C. Mercer'],
      ['Dranesville District', null, 'Morgan N. Ellis, Jr.'],
      ['Mount Vernon District', null, 'Taylor A. Quinn'],
      ['Sully District', 'Vice-Chairman', 'Casey L. Vance'],
    ]);
  });

  it('fails closed when fewer than all 10 Fairfax Board seats are present', async () => {
    const html = `<h2>Jordan C. Mercer, Chairman</h2>`;
    const ctx = mockContext({ [VA_FAIRFAX_SUPERVISORS_URL]: { status: 200, body: html } });
    expect(await readFairfaxSupervisors(ctx)).toEqual({
      kind: 'format',
      directory: VA_FAIRFAX_SUPERVISORS.key,
      url: VA_FAIRFAX_SUPERVISORS_URL,
    });
  });
});
