import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TN_MTAS_MAYORS,
  TN_MTAS_MAYORS_URL,
  parseTnMtasMayorsPage,
  readTnMtasMayors,
} from './tn-mtas-mayors.ts';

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

describe('tn-mtas-mayors', () => {
  it('parses regular sitting municipal mayors across pages while ignoring modal contact dialogs', async () => {
    const page0 = `
      <div class="aggregate__items official-items">
        <h2>Alamo</h2>
        <div class="card-profile">
          <h3 class="card-profile__name"><span>Avery Brooks</span></h3>
          <p class="card-profile__position">Mayor, Alamo</p>
        </div>
        <dialog id="profile-1" class="modal-profile">
          <a href="tel:(731) 555-0100">(731) 555-0100</a>
          <a href="mailto:mayor@example.gov">mayor@example.gov</a>
          <p class="modal-profile__address">100 Main St, Alamo, TN 38001</p>
        </dialog>
      </div>
      <div class="aggregate__items official-items">
        <h2>Alcoa</h2>
        <div class="card-profile">
          <h3 class="card-profile__name"><span>Riley Quinn</span></h3>
          <p class="card-profile__position">Vice Mayor, Alcoa</p>
        </div>
      </div>
      <nav class="pager"><ul class="pager__items">
        <li class="pager__item pager__item--next"><a href="?q=mayors&amp;page=%2C1" rel="next">Next</a></li>
      </ul></nav>
    `;
    const page1 = `
      <div class="aggregate__items official-items">
        <h2>Erwin</h2>
        <div class="card-profile">
          <h3 class="card-profile__name"><span>Morgan Reed</span></h3>
          <p class="card-profile__position">Mayor, Erwin</p>
        </div>
      </div>
    `;

    const parsed0 = parseTnMtasMayorsPage(page0, {
      sourceUrl: TN_MTAS_MAYORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed0?.droppedContact).toBe(0);
    expect(parsed0?.rows).toHaveLength(1);
    expect(parsed0?.nextUrl).toBe(`${TN_MTAS_MAYORS_URL}?q=mayors&page=%2C1`);

    const ctx = mockContext({
      [TN_MTAS_MAYORS_URL]: page0,
      [`${TN_MTAS_MAYORS_URL}?q=mayors&page=%2C1`]: page1,
    });
    const res = await readTnMtasMayors(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(TN_MTAS_MAYORS.key);
      expect(res.counts.documents).toBe(2);
      expect(res.counts.droppedContact).toBe(0);
      expect(res.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Alamo', 'Avery Brooks'],
        ['Erwin', 'Morgan Reed'],
      ]);
    }
  });
});
