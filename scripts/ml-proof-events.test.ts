import { describe, expect, it } from 'vitest';
import {
  chunk,
  feedRowsOf,
  parseProofArgs,
  planProofEvents,
  ProofUsageError,
  proofVersion,
} from './ml-proof-events.ts';
import type { ServedItem } from './ml-proof-events.ts';

function items(count: number): ServedItem[] {
  return Array.from({ length: count }, (_, position) => ({
    position,
    key: `post:00000000-0000-7000-8000-${String(position).padStart(12, '0')}`,
  }));
}

describe('ml-proof-events', () => {
  it('parses the two modes', () => {
    expect(parseProofArgs(['--export'])).toEqual({
      mode: 'export',
      baseUrl: 'http://localhost:8080',
      databaseUrl: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      version: null,
    });
    expect(parseProofArgs(['--register', '--version', '20270104-abcdef0'])).toMatchObject({
      mode: 'register',
      version: '20270104-abcdef0',
    });
    for (const argv of [
      [],
      ['--export', '--register'],
      ['--export', '--verbose'],
      ['--register', '--version', '2027-01-04'],
    ]) {
      expect(() => parseProofArgs(argv)).toThrow(ProofUsageError);
    }
  });

  it('plans an impression for every served item', () => {
    const served = items(10);
    const plan = planProofEvents(served);
    const impressions = plan.events.slice(0, 10);
    expect(impressions.every((event) => event.event === 'impression')).toBe(true);
    expect(impressions.map((event) => [event.position, event.itemKey])).toEqual(
      served.map((item) => [item.position, item.key]),
    );
    expect(plan.events.slice(10).some((event) => event.event === 'impression')).toBe(false);
  });

  it('plans labels of every kind', () => {
    const plan = planProofEvents(items(30));
    const kinds = new Set(plan.events.map((event) => event.event));
    for (const kind of ['open', 'like', 'follow'] as const) {
      expect(kinds.has(kind)).toBe(true);
    }
    expect(plan.hide?.position).toBe(27);
    expect(planProofEvents(items(4)).hide?.position).toBe(3);
    expect(planProofEvents(items(3)).hide).toBeNull();
  });

  it("dwell values are milliseconds within the API's range", () => {
    const plan = planProofEvents(items(30));
    for (const event of plan.events) {
      if (event.event === 'dwell') {
        expect(Number.isInteger(event.value)).toBe(true);
        expect(event.value).toBeGreaterThanOrEqual(0);
        expect(event.value).toBeLessThanOrEqual(600_000);
      } else {
        expect(event.value).toBeNull();
      }
    }
  });

  it('batches hold at most 100 events', () => {
    const list = Array.from({ length: 230 }, (_, index) => index);
    expect(chunk(list, 100).map((batch) => batch.length)).toEqual([100, 100, 30]);
  });

  it('the version is the UTC date and seven hex', () => {
    expect(
      proofVersion(new Date('2027-01-04T23:59:59Z'), '0123456789abcdef0123456789abcdef01234567'),
    ).toBe('20270104-0123456');
  });

  it('reads the feed rows of a pointer', () => {
    expect(
      feedRowsOf({
        export_id: 'x',
        files: [
          { name: 'votes.ndjson.gz', rows: 3 },
          { name: 'feed.ndjson.gz', rows: 61 },
        ],
      }),
    ).toBe(61);
    expect(feedRowsOf({ files: [{ name: 'votes.ndjson.gz', rows: 3 }] })).toBeNull();
    expect(feedRowsOf('latest')).toBeNull();
    expect(feedRowsOf({ files: [{ name: 'feed.ndjson.gz', rows: '61' }] })).toBeNull();
  });
});
