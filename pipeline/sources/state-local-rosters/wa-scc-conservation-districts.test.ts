import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_SCC_CONSERVATION_DISTRICTS,
  WA_SCC_DISTRICTS_URL,
  parseWaSccDistrictsHtml,
  readWaSccConservationDistricts,
} from './wa-scc-conservation-districts.ts';

function mockContext(body: string): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(store.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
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

describe('Washington SCC Conservation Districts adapter', () => {
  it('parses conservation districts, profile pages, and sanitized meeting schedules', async () => {
    const html = `
      <div class="w-dyn-item">
        <a href="/districts/mason-conservation-district" class="cd-link">Mason Conservation District</a>
        <p class="cd-meeting-details">Meets the third Tuesday of each month at 4:30 p.m. at the district office.</p>
      </div>
      <div class="w-dyn-item">
        <a href="/districts/foster-creek-conservation-district" class="cd-link">Foster Creek Conservation District</a>
        <p class="cd-meeting-details">Meets the second Wednesday of every month. All meetings take place at Pioneer Hall, Mansfield, WA.</p>
      </div>
    `;
    const parsed = parseWaSccDistrictsHtml(html, {
      sourceUrl: WA_SCC_DISTRICTS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.bodyPage, r.meetingSchedule])).toEqual([
      [
        'Foster Creek Conservation District',
        'https://www.scc.wa.gov/districts/foster-creek-conservation-district',
        'Meets the second Wednesday of every month.',
      ],
      [
        'Mason Conservation District',
        'https://www.scc.wa.gov/districts/mason-conservation-district',
        'Meets the third Tuesday of each month at 4:30 p.m. at the district office.',
      ],
    ]);

    const read = await readWaSccConservationDistricts(mockContext(html));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(WA_SCC_CONSERVATION_DISTRICTS.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
