import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_ICAA_ASSESSORS,
  IN_ICAA_JSON_URL,
  inIcaaAssessorTitle,
  parseInIcaaAssessorItems,
  readInIcaaAssessors,
} from './in-icaa-assessors.ts';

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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Indiana ICAA county assessors adapter', () => {
  it('maps county assessor titles to the canonical IN county template title', () => {
    expect(inIcaaAssessorTitle('St. Joseph County', 'Assessor')).toBe('St. Joseph County Assessor');
    expect(inIcaaAssessorTitle('White County', 'Auditor')).toBeNull();
  });

  it('parses county assessor items, skips township items, and strips contact fields', () => {
    const items = [
      {
        title: 'White',
        fullUrl: '/assessor-list-page/white',
        body: '<p>Northwest</p><p>Jordan K. Mercer<br>Level III<br>Term : 4<br>100 Main St.<br>Work : 574-555-0100<br>Email : office@example.invalid</p>',
      },
      {
        title: 'St Joseph',
        fullUrl: '/assessor-list-page/st-joseph',
        body: '<svg><path/></svg><p>Northeast</p><p>Casey R. Vance<br>Level II</p>',
      },
      {
        title: 'Wayne – Wayne Township',
        fullUrl: '/assessor-list-page/wayne-twp',
        body: '<p>East Central</p><p>Morgan Ellis</p>',
      },
    ];
    const parsed = parseInIcaaAssessorItems(
      items,
      { sourceUrl: IN_ICAA_ASSESSORS.url, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.quote])).toEqual([
      [
        'St. Joseph County',
        'Assessor',
        'Casey R. Vance',
        'St. Joseph County Assessor | Casey R. Vance',
      ],
      ['White County', 'Assessor', 'Jordan K. Mercer', 'White County Assessor | Jordan K. Mercer'],
    ]);
  });

  it('fails closed when fewer than the minimum expected counties parse', async () => {
    const payload = JSON.stringify({
      items: [{ title: 'White', body: '<p>Northwest</p><p>Jordan K. Mercer</p>' }],
      pagination: { nextPage: false },
    });
    const ctx = mockContext({ [IN_ICAA_JSON_URL]: { status: 200, body: payload } });
    expect(await readInIcaaAssessors(ctx)).toEqual({
      kind: 'format',
      directory: IN_ICAA_ASSESSORS.key,
      url: IN_ICAA_JSON_URL,
    });
  });
});
