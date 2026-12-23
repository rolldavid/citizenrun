import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ND_NDACO_COMMISSIONERS,
  ND_NDACO_COMMISSIONERS_URL,
  parseNdNdacoCommissionersHtml,
  readNdNdacoCommissioners,
} from './nd-ndaco-commissioners.ts';

function mockContext(body: string, status = 200): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(store.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        if (status !== 200) return Promise.resolve({ kind: 'error', status });
        const key = `mock:${req.url}`;
        store.set(key, new TextEncoder().encode(body));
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

describe('North Dakota NDACo County Commissioners adapter', () => {
  const sampleHtml = `
    <h3 class="sshow" data="show_county">Adams County</h3>
    <div class="deptinfo">
      <div class="eblock" data-position="Commission Chair">
        <div class="cpaddr">
          <div class="cpname"><strong>Parker <span class="hide"> </span>Lin</strong></div>
          <div class="position"><i>Commission Chair</i></div>
          <div class="address"><div>100 Main Ave</div><div>Hettinger, ND 58639</div></div>
        </div>
        <div class="cphone">701-555-0101 plin@example.gov</div>
      </div>
      <div class="eblock" data-position="Commissioner">
        <div class="cpaddr">
          <div class="cpname"><strong>Rowan "" Foster</strong></div>
          <div class="position"><i>Commissioner</i></div>
        </div>
      </div>
      <div class="eblock" data-position="Sheriff">
        <div class="cpaddr">
          <div class="cpname"><strong>Should Skip</strong></div>
          <div class="position"><i>Sheriff</i></div>
        </div>
      </div>
    </div>
  `;

  it('parses sitting county commissioners with chair roles and drops non-commissioners and contact PII', async () => {
    const parsed = parseNdNdacoCommissionersHtml(sampleHtml, {
      sourceUrl: ND_NDACO_COMMISSIONERS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role, r.selection]),
    ).toEqual([
      ['Adams County', 'County Commissioner', 'Parker Lin', 'Chair', 'elected'],
      ['Adams County', 'County Commissioner', 'Rowan Foster', null, 'elected'],
    ]);

    const read = await readNdNdacoCommissioners(mockContext(sampleHtml));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(ND_NDACO_COMMISSIONERS.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.holders).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
