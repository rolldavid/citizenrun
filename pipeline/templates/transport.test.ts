import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import { groundCited } from './ground.ts';
import type { GroundItem, GroundedMark, PreviousMarks } from './ground.ts';
import { templateTransport } from './transport.ts';

const now = new Date('2026-11-21T20:00:00.000Z');
const quote = 'the first day following the general election';
const checked = '2026-11-21T17:00:00.000Z';
const sha = 'd'.repeat(64);
const items: GroundItem[] = Array.from({ length: 23 }, (_, i) => ({
  path: 'part.' + String(i),
  node: {
    source_url: 'https://law.example.test/rule/' + String(i),
    quote,
    citation: 'ZZ State Code ' + String(i),
  },
}));
const prior: PreviousMarks = Object.fromEntries(
  items.map(({ path, node }) => [
    path,
    { ...node, reason: 'grounded', checked_at: checked, text_sha256: sha, grounded: true },
  ]),
);
const opts = {
  state: 'ZZ',
  previous: prior,
  rulePaths: new Set<string>(),
  outages: new Set<string>(),
};
const network = { kind: 'error', status: null, reason: 'network' } as const;
const url = 'https://law.example.test/rule/4';

describe('template transport during a cloud outage', () => {
  it('retains only the old evidence clock, probes again, and immediately resumes contact', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      'https://law.example.test/rule/12': { body: quote, contentType: 'text/plain' },
      'https://law.example.test/rule/13': { body: 'The law changed', contentType: 'text/plain' },
    });
    const ctx = { ...fixtureContext({ bucket, fetcher, now }), isCi: true };
    const marks = await groundCited(ctx, items, opts);
    expect(fetcher.requests.slice(0, 6).map((r) => r.url)).toEqual(
      [0, 1, 2, 3, 12, 13].map((i) => 'https://law.example.test/rule/' + String(i)),
    );
    expect(marks['part.4']).toEqual({
      grounded: true,
      reason: 'carried',
      checked_at: checked,
      text_sha256: sha,
    });
    expect(marks['part.12']?.checked_at).toBe(now.toISOString());
    expect(marks['part.13']?.reason).toBe('not_found');
    expect(opts.outages.size).toBe(0);
    expect(Object.keys(marks)).toHaveLength(23);
  });
  it('does not defer local reads or a state without prior proof', async () => {
    for (const isCi of [false, true]) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, {});
      await groundCited({ ...fixtureContext({ bucket, fetcher, now }), isCi }, items, {
        ...opts,
        previous: isCi ? null : prior,
      });
      expect(fetcher.requests).toHaveLength(items.length);
    }
  });
  it('always requests rule proofs, changed and unverified facts, and separate origins', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {});
    const group = items.slice(0, 11);
    const previous: PreviousMarks = { ...prior };
    const amended: Record<string, PreviousMarks[string]> = {};
    const changes = [
      { quote: 'a different passage' },
      { checked_at: '2026-11-20T20:00:00.000Z' },
      { checked_at: '2026-12-01T00:00:00.000Z' },
      { reason: 'carried' as const },
      { text_sha256: null },
    ];
    for (const [i, change] of changes.entries()) {
      const key = 'part.' + String(5 + i);
      const old = previous[key];
      if (old) amended[key] = { ...old, ...change };
    }
    group.push({
      path: 'other',
      node: { source_url: 'https://other.example.test/rule/10', quote, citation: 'ZZ Rules' },
    });
    const outages = new Set<string>();
    await groundCited({ ...fixtureContext({ bucket, fetcher, now }), isCi: true }, group, {
      ...opts,
      previous: { ...previous, ...amended },
      rulePaths: new Set(['part.4']),
      outages,
    });
    expect(fetcher.requests.map((r) => r.url)).toEqual(
      group.filter((r) => r.path !== 'part.10').map((r) => r.node.source_url),
    );
    expect([...outages]).toEqual(['part.4']);
  });
  it('does not count fragments, redirects, refusals or status responses as a failed origin', () => {
    const state = templateTransport(now, prior, opts.rulePaths);
    const marks: Record<string, GroundedMark> = {};
    const group = items.slice(4, 5);
    for (const suffix of ['#one', '#two', '#three', '#four'])
      state.observe(url + suffix, network, false);
    expect(state.retain(url, group, marks)).toBe(false);
    for (const [response, redirect] of [
      [{ kind: 'challenge', status: 403 }, false],
      [{ kind: 'error', reason: 'http_status', status: 503 }, false],
      [{ kind: 'disallowed', reason: 'blocked_host' }, false],
      [network, true],
    ] as const) {
      for (const { node } of items.slice(0, 4)) state.observe(node.source_url, network, false);
      state.observe(url, response, redirect);
      expect(state.retain(url, group, marks)).toBe(false);
    }
    expect(state.report()).toEqual([
      { host: 'law.example.test', network_failures: 20, deferred_pages: 0, consecutive: 0 },
    ]);
  });
});
