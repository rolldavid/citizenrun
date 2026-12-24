import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OR_ODA_SWCD_DIRECTORS,
  OR_ODA_SWCD_QUERY_URL,
  parseOrOdaSwcdJson,
  readOrOdaSwcdDirectors,
} from './or-oda-swcd-directors.ts';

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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Oregon ODA SWCD ArcGIS Directors adapter', () => {
  const sampleJson = JSON.stringify({
    features: [
      {
        attributes: {
          SWCD_Name: 'Benton SWCD',
          Web_Page: 'www.bentonswcd.org',
          Zone_1: 'Devon Morales',
          Zone1_Term: '2026',
          Zone_2: 'Vacant',
          Zone2_Term: '2028',
          At_Large_1: 'Jamie (Jim Bob) Alvarez',
          At_Large1_Term: 2028,
          At_Large_2: 'Skyler Cho (West)',
          At_Large2_Term: '2026',
        },
      },
    ],
  });

  it('parses elected Zone and At-Large directors, term years, and official district websites', async () => {
    const parsed = parseOrOdaSwcdJson(sampleJson, {
      sourceUrl: OR_ODA_SWCD_QUERY_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(4);
    const site = parsed?.rows.find((r) => r.unitSite !== null);
    expect(site?.unit.name).toBe('Benton Soil and Water Conservation District');
    expect(site?.unitSite).toBe('https://www.bentonswcd.org/');

    const holders = parsed?.rows.filter((r) => r.holder !== null) ?? [];
    expect(holders.map((r) => [r.seat, r.holder?.full, r.termEnd, r.selection])).toEqual([
      ['At-Large 1', 'Jamie Alvarez', '2028', 'elected'],
      ['At-Large 2', 'Skyler Cho', '2026', 'elected'],
      ['Zone 1', 'Devon Morales', '2026', 'elected'],
    ]);

    const read = await readOrOdaSwcdDirectors(mockContext(sampleJson));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(OR_ODA_SWCD_DIRECTORS.key);
      expect(read.counts.rows).toBe(4);
      expect(read.counts.holders).toBe(3);
      expect(read.counts.droppedContact).toBe(0);
    }
  });

  it('normalizes known ODA ArcGIS spelling typos for Clatsop and Fort Rock/Silver Lake', () => {
    const typoJson = JSON.stringify({
      features: [
        {
          attributes: {
            SWCD_Name: 'Clastop SWCD',
            Zone_1: 'Morgan Ellis',
            Zone1_Term: '2028',
          },
        },
        {
          attributes: {
            SWCD_Name: 'Fork Rock/Silver Lake SWCD',
            Zone_2: 'Riley Park',
            Zone2_Term: '2026',
          },
        },
      ],
    });
    const parsed = parseOrOdaSwcdJson(typoJson, {
      sourceUrl: OR_ODA_SWCD_QUERY_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Clatsop Soil and Water Conservation District', 'Zone 1', 'Morgan Ellis'],
      ['Fort Rock/Silver Lake Soil and Water Conservation District', 'Zone 2', 'Riley Park'],
    ]);
  });

  it('returns format error on invalid JSON', async () => {
    const read = await readOrOdaSwcdDirectors(mockContext('{bad json'));
    expect(read.kind).toBe('format');
  });
});
