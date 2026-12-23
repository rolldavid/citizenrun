import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_IRA_RECORDERS,
  IN_IRA_RECORDERS_URL,
  parseInIraRecordersHtml,
  readInIraRecorders,
} from './in-ira-recorders.ts';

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

describe('Indiana IRA county recorders adapter', () => {
  it('parses map config entries with special county casing and skips vacant rows', () => {
    const html = `
      <script>
        var us_in_config = {
          'us_in_1': {
            'hover': '<p>DEKALB - Jordan K. Mercer - Fidlar; Simplifile</p>',
            'url': 'https://www.co.dekalb.in.us/recorder',
            'enbl': true
          },
          'us_in_2': {
            'hover': '<p>ST. JOSEPH - Casey R. Vance, Jr. - CSI</p>',
            'url': 'http://www.sjcindiana.com/recorder',
            'enbl': true
          },
          'us_in_3': {
            'hover': '<p>ALLEN - Vacant - CSI</p>',
            'url': 'https://www.allencountyrecorder.us/',
            'enbl': true
          }
        };
      </script>
    `;
    const parsed = parseInIraRecordersHtml(
      html,
      { sourceUrl: IN_IRA_RECORDERS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.officePage]),
    ).toEqual([
      [
        'DeKalb County',
        'County Recorder',
        'Jordan K. Mercer',
        'https://www.co.dekalb.in.us/recorder',
      ],
      [
        'St. Joseph County',
        'County Recorder',
        'Casey R. Vance, Jr.',
        'https://www.sjcindiana.com/recorder',
      ],
    ]);
    expect(parsed?.unread).toEqual(['Allen County | Vacant']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `<script>var us_in_config = {'us_in_1': {'hover': '<p>ADAMS - Jordan Mercer - CSI</p>', 'url': ''}};</script>`;
    const ctx = mockContext({ [IN_IRA_RECORDERS_URL]: { status: 200, body: html } });
    expect(await readInIraRecorders(ctx)).toEqual({
      kind: 'format',
      directory: IN_IRA_RECORDERS.key,
      url: IN_IRA_RECORDERS_URL,
    });
  });
});
