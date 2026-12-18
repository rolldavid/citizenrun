import { BundlePointerSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  BEFORE_AS_OF,
  BEFORE_VERSION,
  editionRows,
  writeBundle,
} from './office-coverage/report/__fixtures__/zz-editions.fixtures.ts';
import { PlanSchema, planKey } from './collection/engine.ts';
import { prioritizeBodies, priorityKey, readPriorities } from './office-priority.ts';
import {
  publishPriorities,
  rankUnits,
  scanOffices,
  toNinetyFive,
  typeBreakdown,
} from './office-scan.ts';

const version = BEFORE_VERSION;
const day = '2027-05-01';
async function bundle() {
  const bucket = createMemoryBucket();
  const rows = editionRows('before');
  await writeBundle(bucket, {
    version,
    createdAt: BEFORE_AS_OF,
    rows: { ...rows, office_powers: [], results: [] },
  });
  return bucket;
}
async function publish(bucket: Awaited<ReturnType<typeof bundle>>) {
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version,
      manifest: 'bundles/' + version + '/manifest.json',
      published_at: BEFORE_AS_OF,
    },
    BundlePointerSchema,
  );
  return publishPriorities(fixtureContext(bucket), version, day);
}

describe('scheduled office evidence', () => {
  it('scans a pinned edition, reduces every body to a single hint and reports only counts', async () => {
    const bucket = await bundle();
    const { markdown, missing } = await publish(bucket);
    expect(markdown).toContain('| KY |');
    expect(markdown).toContain('Additional records to reach 95%');
    expect(markdown).toContain('| Party committees | — | — | — | — | — | — | — | — |');
    expect(markdown).not.toMatch(/fixture:|Fixture Candidate|https?:/);
    expect(missing).toContain('OH');
    const ranks = await readPriorities(bucket, 'WA', day);
    expect(ranks.size).toBeGreaterThan(0);
    expect(await readPriorities(bucket, 'WA', '2027-05-04')).toEqual(new Map());
    expect(await readPriorities(bucket, 'WA', '2027-04-30')).toEqual(new Map());
    const { states, types } = await scanOffices(bucket, version, day);
    const clerk = types.get('county-clerk');
    if (!clerk) throw new Error('Fixture type missing');
    expect(clerk.placeholder).toBe(1);
    expect(markdown).toContain('| Other offices | 7 | 1 |');
    expect(markdown).toContain('| Party committees | 0 |');
    const mixed = typeBreakdown(
      new Map([
        ['county-clerk', clerk],
        ['party-precinct-committee', clerk],
        ['party-committee', clerk],
      ]),
    );
    expect(mixed).toContain('| Party committees | ' + String(2 * clerk.offices) + ' | 2 |');
    expect(mixed).toContain('| Other offices | ' + String(clerk.offices) + ' | 1 |');
    for (const key of Object.keys(clerk) as (keyof typeof clerk)[]) {
      expect([...states.values()].reduce((n, c) => n + c[key], 0)).toBe(
        [...types.values()].reduce((n, c) => n + c[key], 0),
      );
    }
    expect(states.get('KY')?.holders).toBe(2);
    expect(states.get('WA')?.holders).toBe(1);
    expect(states.get('KY')?.closing).toBeGreaterThan(0);
    expect(states.get('KY')?.needsBasics).toBe(0);
    // A fee on a different filing path cannot fill a gap on the closing track.
    expect(states.get('KY')?.needsThreshold).toBe(1);
  });
  it('queues incomplete rosters even with a holder, counting each active person once', async () => {
    const base = editionRows('before');
    const slug = 'ky-fixture-house-1';
    const person = { source_url: 'https://example.gov/board' };
    const active = {
      office_key: slug,
      person_key: 'fixture-person:a',
      since: null,
      until: null,
      field_meta: { person },
    };
    const other = { ...active, person_key: 'fixture-person:b' };
    const check = async (
      seats: number,
      roster: readonly Record<string, unknown>[],
      placeholder = false,
    ) => {
      const bucket = createMemoryBucket();
      await writeBundle(bucket, {
        version,
        createdAt: BEFORE_AS_OF,
        rows: {
          ...base,
          office_powers: [],
          results: [],
          offices:
            base.offices?.map((o) =>
              o['slug'] === slug
                ? { ...o, seats, placeholder, body_page_url: 'https://example.gov/board' }
                : o,
            ) ?? [],
          officeholders: roster,
        },
      });
      const result = await scanOffices(bucket, version, day);
      return {
        counts: result.types.get('state-house'),
        queued: result.gaps.get('KY')?.has('state:KY'),
      };
    };
    const partial = await check(2, [
      active,
      active,
      { ...other, since: '2027-05-02' },
      { ...other, until: '2027-04-30' },
    ]);
    expect(partial.counts).toMatchObject({
      holders: 1,
      partialRoster: 1,
      overCapacity: 0,
      sourcedRoster: 0,
    });
    expect(partial.queued).toBe(true);
    expect((await check(1, [active, other])).counts).toMatchObject({
      overCapacity: 1,
      sourcedRoster: 0,
    });
    expect((await check(2, [active, other])).counts?.sourcedRoster).toBe(1);
    expect((await check(2, [active, other], true)).counts?.sourcedRoster).toBe(0);
    for (const weak of [
      { ...other, field_meta: {} },
      { ...other, field_meta: { person: { ...person, derived: { rule: 'result_winner' } } } },
      { ...other, person_key: 'irs990:fixture:b' },
      { ...other, term_end: '2027-04-30' },
    ]) {
      const mixed = await check(2, [active, weak]);
      expect(mixed.counts).toMatchObject({
        holders: 1,
        onlyResult: 0,
        partialRoster: 0,
        sourcedRoster: 0,
      });
      expect(mixed.queued).toBe(true);
    }
    expect((await check(1, [{ ...active, until: day, term_end: day }])).counts?.sourcedRoster).toBe(
      1,
    );
  });
  it('stores validated plans, repeats safely and preserves corrupt evidence for review', async () => {
    const bucket = await bundle();
    const key = planKey('WA');
    expect((await publish(bucket)).unavailable).toEqual([]);
    const before = await bucket.getJson(key, PlanSchema);
    expect(before?.actions.length).toBeGreaterThan(0);
    await publish(bucket);
    expect(await bucket.getJson(key, PlanSchema)).toEqual(before);
    const raw = Buffer.from('{"broken":true}');
    await bucket.putBytes(key, raw, 'application/json');
    expect((await publish(bucket)).unavailable).toContain('WA');
    expect(Buffer.from((await bucket.getBytes(key)) ?? [])).toEqual(raw);
    expect((await readPriorities(bucket, 'WA', day)).size).toBeGreaterThan(0);
  });
  it('rejects changed or missing files and superseded publications before writing priorities', async () => {
    const bucket = await bundle();
    await expect(publishPriorities(fixtureContext(bucket), version, day)).rejects.toThrow(
      /Publication changed/,
    );
    await bucket.delete([bucketKeys.bundleFile(version, 'elections.ndjson.gz')]);
    await expect(publish(bucket)).rejects.toThrow(/file_missing/);
    expect(await bucket.head(priorityKey('KY'))).toBeNull();
  });
  it('keeps urgent work ahead of larger late gaps without starving unranked bodies', () => {
    const keys = rankUnits([
      { unit: 'b', missing: 17, closing: null, page: true },
      { unit: 'c', missing: 4, closing: '2027-05-05', page: false },
      { unit: 'd', missing: 1, closing: '2027-05-04', page: false },
    ]);
    expect(keys).toEqual(['d', 'c', 'b']);
    const ranks = new Map(keys.map((k, i) => [k, i]));
    const bodies = ['a', 'b', 'c', 'd', 'e'].map((unit_key) => ({ unit_key }));
    expect(prioritizeBodies(bodies, ranks).map((b) => b.unit_key)).toEqual([
      'd',
      'a',
      'c',
      'e',
      'b',
    ]);
    expect(prioritizeBodies(bodies, new Map())).toEqual(bodies);
  });
});

it('rounds each 95% workload up and keeps a missing denominator distinct from success', () => {
  expect(toNinetyFive(192111, 12678)).toBe(169828);
  expect(toNinetyFive(1, 0)).toBe(1);
  expect(toNinetyFive(20, 19)).toBe(0);
  expect(toNinetyFive(20, 20)).toBe(0);
  expect(toNinetyFive(21, 19)).toBe(1);
  expect(toNinetyFive(0, 0)).toBeNull();
  for (const n of [-1, 0.5, 3, NaN]) expect(() => toNinetyFive(2, n)).toThrow();
});
