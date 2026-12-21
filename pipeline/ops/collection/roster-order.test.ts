import { describe, it, expect } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fixtureContext, fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { StageMetaSchema } from '../../lib/runner.ts';
import type { StageMeta } from '../../lib/runner.ts';
import { rosterInput, inventoryMatch } from '../../stages/shared/roster-input.ts';
import { orderRosters, rosterStatus, rosterOrder } from './roster-order.ts';

const ref = officeRef('representative'),
  place = office('representative');
const known = rosterInput('s02-known', [ref], [place]);
const expanded = rosterInput('s04-expand', [ref], [place]);
const next = rosterInput('s04-expand', [{ ...ref, district_key: 'precinct:NY:updated' }], [place]);
const marker = (...checks: StageMeta['checks']) => ({ checks });
const now = new Date('2026-12-21T10:00:00Z');

describe('roster join dependency', () => {
  it('compares actual geography and office identity, independent of input order, pay and refresh time', () => {
    const r = officeRef('second'),
      o = office('second');
    const pay = { ...ref, pay_annual_cents: 100 };
    const index = rosterInput('s02-known', [ref, r], [place, o]);
    expect(index).toEqual(rosterInput('s02-known', [r, pay], [o, place]));
    expect(index.detail).not.toContain(place.slug);
    expect(index).not.toEqual(rosterInput('s02-known', [r, ref, ref], [place, o]));
    expect(index).not.toEqual(rosterInput('s02-known', [ref, r], [place]));
    expect(index).not.toEqual(
      rosterInput('s02-known', [ref, r], [place, { ...o, title: o.title + ' chair' }]),
    );
    expect(index).not.toEqual(
      rosterInput('s02-known', [ref, r], [place, { ...o, placeholder: !o.placeholder }]),
    );
    expect(index).not.toEqual(
      rosterInput('s02-known', [ref, { ...r, seats: r.seats + 1 }], [place, o]),
    );
    expect(index).not.toEqual(
      rosterInput('s02-known', [ref, { ...r, ramp: 'county' }], [place, o]),
    );
  });
  it('does not treat missing, duplicated, malformed or failed receipts as a matched inventory', () => {
    const both = marker(known, expanded);
    expect(rosterStatus(marker(known), marker(expanded), both)).toBe('aligned');
    expect(rosterStatus(marker(known), marker(next), both)).toBe('expanded');
    expect(rosterStatus(null, marker(next), both)).toBe('expanded');
    expect(rosterStatus(null, marker(expanded), both)).toBe('unmeasured');
    for (const sample of [
      null,
      marker(),
      marker(known),
      marker(expanded, expanded),
      marker({ ...expanded, detail: 'x' }),
      marker({ ...expanded, passed: false }),
    ]) {
      expect(inventoryMatch('s04-expand', sample, both)).toBe('unknown');
    }
  });
  it('checks individual stage receipts and keeps unreadable states in the national pass', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, now, fetcher: fakeFetcher(bucket, {}) });
    async function save(
      state: string,
      stage: StageMeta['stage'],
      checks: StageMeta['checks'],
      reported = state,
    ) {
      await bucket.putJson(
        bucketKeys.stageMeta(stage, state),
        {
          stage,
          state: reported,
          run_id: 'sample-11',
          started_at: now.toISOString(),
          finished_at: now.toISOString(),
          git_sha: null,
          files: [],
          checks,
          datasets: {},
        },
        StageMetaSchema,
      );
    }
    for (const code of ['WA', 'NY', 'PA']) {
      await save(code, 's02-known', [known]);
      await save(code, 's04-expand', [code === 'WA' ? expanded : next]);
      await save(code, 's09-local', [known, expanded], code === 'PA' ? 'NY' : code);
    }
    const plan = await rosterOrder(ctx, ['WA', 'PA', 'FL', 'NY']);
    expect(plan).toEqual({
      ordered: ['NY', 'WA', 'PA', 'FL'],
      changed: ['NY'],
      unmeasured: ['PA', 'FL'],
    });
    await save('NY', 's09-local', [known, next]);
    expect((await rosterOrder(ctx, ['WA', 'NY'])).changed).toEqual([]);
    expect(orderRosters(['FL', 'NY'], new Map()).ordered).toEqual(['FL', 'NY']);
  });
});
