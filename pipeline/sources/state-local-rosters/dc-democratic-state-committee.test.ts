import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  DC_DEMOCRATIC_STATE_COMMITTEE,
  DC_DEM_STATE_COMMITTEE_URL,
  parseDcDemCommitteeHtml,
  readDcDemocraticStateCommittee,
} from './dc-democratic-state-committee.ts';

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

describe('DC Democratic State Committee adapter', () => {
  it('parses officers and Ward 1-8 chairs while discarding mailto links and vacant rows', () => {
    const html = `
      <div class="wixui-repeater__item">
        <h4>CHAIR</h4>
        <p>Jordan K. Mercer</p>
        <a href="mailto:example@example.invalid">EMAIL</a>
      </div>
      <div class="wixui-repeater__item">
        <h4>WARD 1 CHAIR</h4>
        <p>Casey R. Vance Jr.</p>
        <a href="mailto:ward1@example.invalid">EMAIL</a>
      </div>
      <div class="wixui-repeater__item">
        <h4>WARD 2 CHAIR</h4>
        <p>Vacant</p>
      </div>
    `;
    const parsed = parseDcDemCommitteeHtml(
      html,
      { sourceUrl: DC_DEM_STATE_COMMITTEE_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.role, r.holder?.full, r.party])).toEqual([
      ['At-Large', 'Chair', 'Jordan K. Mercer', 'Democratic'],
      ['Ward 1', 'Ward 1 Chair', 'Casey R. Vance Jr.', 'Democratic'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 Chair | Vacant']);
  });

  it('fails closed when fewer than the minimum expected leaders parse', async () => {
    const html = `<div class="wixui-repeater__item"><h4>CHAIR</h4><p>Jordan K. Mercer</p></div>`;
    const ctx = mockContext({ [DC_DEM_STATE_COMMITTEE_URL]: { status: 200, body: html } });
    expect(await readDcDemocraticStateCommittee(ctx)).toEqual({
      kind: 'format',
      directory: DC_DEMOCRATIC_STATE_COMMITTEE.key,
      url: DC_DEM_STATE_COMMITTEE_URL,
    });
  });
});
