import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TN_MTAS_GOVERNING_BODIES,
  TN_MTAS_GOVERNING_BODIES_URL,
  classifyTnMtasBodyRole,
  parseTnMtasGoverningBodyPage,
  readTnMtasGoverningBodies,
} from './tn-mtas-governing-bodies.ts';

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

describe('tn-mtas-governing-bodies', () => {
  it('classifies governing body seats and excludes plain mayors and appointed staff', () => {
    expect(classifyTnMtasBodyRole('Mayor')).toBeNull();
    expect(classifyTnMtasBodyRole('City Recorder')).toBeNull();
    expect(classifyTnMtasBodyRole('Alderman Ward 2')).toEqual({
      officeTitle: 'Board of Aldermen',
      bodyName: 'Board of Aldermen',
      seat: 'Ward 2',
      role: null,
    });
    expect(classifyTnMtasBodyRole('Vice Mayor')).toEqual({
      officeTitle: 'City Council',
      bodyName: 'City Council',
      seat: null,
      role: 'Vice Mayor',
    });
    expect(classifyTnMtasBodyRole('Councilmember District 4')).toEqual({
      officeTitle: 'City Council',
      bodyName: 'City Council',
      seat: 'District 4',
      role: null,
    });
  });

  it('parses governing body members while skipping plain mayors and modal contact fields', async () => {
    const html = `
      <div class="aggregate__items official-items">
        <h2>Alcoa</h2>
        <div class="card-profile">
          <h3 class="card-profile__name"><span>Jamie Parker</span></h3>
          <p class="card-profile__position">Mayor, Alcoa</p>
        </div>
        <div class="card-profile">
          <h3 class="card-profile__name"><span>Quinn Morales</span></h3>
          <p class="card-profile__position">Vice Mayor, Alcoa</p>
        </div>
        <div class="card-profile">
          <h3 class="card-profile__name"><span>Devon Patel</span></h3>
          <p class="card-profile__position">Commissioner, Alcoa</p>
        </div>
        <dialog id="profile-2" class="modal-profile">
          <p>100 Main St, Alcoa, TN 37701 | (865) 555-0199</p>
        </dialog>
      </div>
    `;

    const parsed = parseTnMtasGoverningBodyPage(html, {
      sourceUrl: TN_MTAS_GOVERNING_BODIES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.bodyName, r.role, r.holder?.full])).toEqual([
      ['Alcoa', 'City Council', 'Vice Mayor', 'Quinn Morales'],
      ['Alcoa', 'Board of Commissioners', null, 'Devon Patel'],
    ]);

    const ctx = mockContext({ [TN_MTAS_GOVERNING_BODIES_URL]: html });
    const res = await readTnMtasGoverningBodies(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(TN_MTAS_GOVERNING_BODIES.key);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
