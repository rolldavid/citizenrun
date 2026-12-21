import { BundlePointerSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  AFTER_AS_OF,
  AFTER_VERSION,
  BEFORE_AS_OF,
  BEFORE_VERSION,
  editionRows,
  writeBundle,
} from './office-coverage/report/__fixtures__/zz-editions.fixtures.ts';
import { ATTEMPTS_FILE, zeroYieldDigest } from './collection/attempts.ts';
import { bit, PlanSchema, planKey } from './collection/engine.ts';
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
  it('keeps sourced claims, capacity and filing evidence independent for each office', async () => {
    const bucket = createMemoryBucket();
    const base = editionRows('before');
    const slug = 'ky-fixture-house-1';
    const source_url = 'https://example.gov/proof';
    const clerk = 'ky-fixture-clerk-1';
    await writeBundle(bucket, {
      version,
      createdAt: BEFORE_AS_OF,
      rows: {
        ...base,
        offices: (base.offices ?? []).map((o) =>
          o['slug'] === slug
            ? {
                ...o,
                seats: 2,
                full_time: false,
                hours_per_week: 12,
                pay_kind: 'none',
                field_meta: { pay_kind: { source_url } },
              }
            : o,
        ),
        officeholders: [
          {
            office_key: slug,
            person_key: 'fixture-person:a',
            since: null,
            until: null,
            field_meta: { person: { derived: { rule: 'result_winner' } } },
          },
          { office_key: slug, person_key: 'fixture-person:b', since: '2028-01-01', until: null },
        ],
        office_powers: [
          { office_key: slug, source_url, quote: 'budget approval' },
          { office_key: clerk, source_url, quote: ' ' },
        ],
        filing_tracks: (base.filing_tracks ?? []).map((t) =>
          t['track'] === 'independent' && t['fee_cents'] === 5000
            ? { ...t, fee_cents: 0, closes_time: '16:00' }
            : t,
        ),
        results: [],
      },
    });
    const { observations } = await scanOffices(bucket, version, day);
    const ky = observations.get('KY');
    const h = ky?.get(slug)?.hits ?? 0;
    for (const field of [
      'sized',
      'hours',
      'schedule',
      'citedPay',
      'citedAuthority',
      'withHolder',
      'holderAndPay',
      'nearHolder',
      'track',
      'filingDestination',
      'filingBasics',
      'filingThreshold',
      'cutoffTime',
    ] as const)
      expect(h & bit(field), field).toBeTruthy();
    for (const field of ['headcountAgrees', 'nonResultHolder', 'sourcedRoster'] as const)
      expect(h & bit(field), field).toBe(0);
    const split = ky?.get(clerk)?.hits ?? 0;
    expect(split & bit('filingBasics')).toBeTruthy();
    expect(split & (bit('filingThreshold') | bit('citedAuthority'))).toBe(0);
    expect(ky?.get('ky-fixture-clerk-2')?.hits).toBe(0);
    const later =
      (await scanOffices(bucket, version, '2027-06-02')).observations.get('KY')?.get(slug)?.hits ??
      0;
    expect(later & bit('track')).toBeTruthy();
    expect(later & (bit('cutoffTime') | bit('filingThreshold') | bit('nearHolder'))).toBe(0);
  });
  it.each(['body_page_url', 'contact_url'])(
    'recovers a lost %s even with a full roster and no filing deadline',
    async (lost) => {
      const bucket = createMemoryBucket();
      const unit = 'census:111111';
      const slug = 'wa-fixture-council-1';
      const base = editionRows('before');
      const office = base.offices?.find((o) => o['slug'] === slug);
      if (!office) throw Error('Missing fixture council');
      const publishEdition = async (id: string, createdAt: string, drop: boolean) => {
        await writeBundle(bucket, {
          version: id,
          createdAt,
          rows: {
            ...base,
            jurisdictions: [{ source_key: unit, state: 'WA', kind: 'city', census_id: '111111' }],
            offices: [
              {
                ...office,
                jurisdiction_key: unit,
                seats: 1,
                placeholder: false,
                body_page_url: 'https://example.gov/board',
                contact_url: 'https://example.gov/contact',
                ...(drop ? { [lost]: null } : {}),
              },
            ],
            officeholders: [
              {
                office_key: slug,
                person_key: 'fixture-person:a',
                since: null,
                until: null,
                field_meta: { person: { source_url: 'https://example.gov/board' } },
              },
            ],
            elections: [],
            filing_tracks: [],
            office_powers: [],
            results: [],
          },
        });
        await bucket.putJson(
          bucketKeys.pointer('full'),
          {
            kind: 'full',
            version: id,
            manifest: 'bundles/' + id + '/manifest.json',
            published_at: createdAt,
          },
          BundlePointerSchema,
        );
        await publishPriorities(fixtureContext(bucket), id, day);
        return [...(await readPriorities(bucket, 'WA', day)).keys()];
      };
      expect(await publishEdition(version, BEFORE_AS_OF, false)).toEqual([]);
      expect(await publishEdition(AFTER_VERSION, AFTER_AS_OF, true)).toEqual([unit]);
      expect(await publishEdition(AFTER_VERSION, AFTER_AS_OF, true)).toEqual([unit]);
      expect(
        await publishEdition('20270309T120000Z-full', '2027-03-09T12:00:00.000Z', false),
      ).toEqual([]);
    },
  );
  it('queues incomplete rosters even with a holder, counting each active person once', async () => {
    const base = editionRows('before');
    const slug = 'ky-fixture-house-1';
    const person = { source_url: 'https://example.gov/board', checked_at: BEFORE_AS_OF };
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
        digests: result.observations.get('KY')?.get(slug)?.evidence?.sourcedRoster,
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
    expect(partial.digests).toBeUndefined();
    const complete = await check(2, [active, active, other]);
    expect(complete.digests).toHaveLength(2);
    expect(new Set(complete.digests).size).toBe(2);
    expect(
      (
        await check(2, [
          active,
          { ...other, field_meta: { person: { source_url: person.source_url } } },
        ])
      ).digests,
    ).toBeUndefined();
    expect((await check(1, [active, other])).digests).toBeUndefined();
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
  it('merges recoveries once, preserving the earliest deadline before the unit cap', () => {
    const gaps = Array.from({ length: 2000 }, (_, i) => ({
      unit: 'gap-' + String(i),
      closing: null,
      missing: 2,
      page: true,
    }));
    const ranks = rankUnits(
      [
        ...gaps,
        { unit: 'early', closing: '2027-05-02', missing: 1, page: false },
        { unit: 'later', closing: '2027-05-08', missing: 1, page: false },
      ],
      new Map(),
      new Map([
        ['recovered', null],
        ['early', '2027-05-06'],
        ['later', '2027-05-03'],
        ['third', '2027-05-04'],
      ]),
    );
    expect(ranks.slice(0, 4)).toEqual(['early', 'later', 'third', 'recovered']);
    expect(ranks).toHaveLength(2000);
    expect(new Set(ranks).size).toBe(2000);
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

  it('surfaces per-method yield efficiency and top zero-yield hotspots in collection.engine_health without leaking PII', async () => {
    const bucket = await bundle();
    const checked = '2027-04-20T08:00:00.000Z';
    const checks = [
      'local',
      'judges',
      'directories',
      'rosters',
      'photos',
      'member_types',
      'wikidata',
    ].map((name) => ({ name, passed: true, detail: 'ok' }));
    const seedAttempts = async (
      state: string,
      attempts: readonly Record<string, unknown>[],
    ): Promise<void> => {
      await writeStageOutput(bucket, 's09-local', state, { [ATTEMPTS_FILE]: attempts });
      const meta = await bucket.getJson(bucketKeys.stageMeta('s09-local', state), StageMetaSchema);
      if (!meta) throw new Error('Missing stage meta');
      await bucket.putJson(
        bucketKeys.stageMeta('s09-local', state),
        { ...meta, checks },
        StageMetaSchema,
      );
    };
    await seedAttempts('KY', [
      {
        office: 'ky-fixture-house-1',
        method: 'body-page',
        checked,
        digest: zeroYieldDigest('ky-fixture-house-1', 'body-page', 'sourcedRoster', checked),
        rejected: false,
        outcome: 'zero_yield',
        cost: 3,
      },
      {
        office: 'ky-fixture-clerk-1',
        method: 'state-directory',
        checked,
        digest: zeroYieldDigest('ky-fixture-clerk-1', 'state-directory', 'sourcedRoster', checked),
        rejected: false,
        outcome: 'zero_yield',
        cost: 1,
      },
    ]);
    await seedAttempts('WA', [
      {
        office: 'wa-fixture-council-1',
        method: 'roster-page',
        checked,
        digest: zeroYieldDigest('wa-fixture-council-1', 'roster-page', 'sourcedRoster', checked),
        rejected: false,
        outcome: 'zero_yield',
        cost: 2,
      },
    ]);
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
    const { log, lines } = captureLogger();
    const result = await publishPriorities(fixtureContext(bucket, { log }), version, day);
    const event = lines.find((line) => line.parsed.event === 'collection.engine_health')?.parsed;
    expect(event).toMatchObject({
      zeroYieldReceipts: 3,
      totalCost: 6,
    });
    expect(result.engineHealth.methodYield).toEqual([
      {
        method: 'body-page',
        attempted: 1,
        verified: 0,
        zeroYield: 1,
        rejected: 0,
        totalCost: 3,
        yieldPerCost: 0,
      },
      {
        method: 'roster-page',
        attempted: 1,
        verified: 0,
        zeroYield: 1,
        rejected: 0,
        totalCost: 2,
        yieldPerCost: 0,
      },
      {
        method: 'state-directory',
        attempted: 1,
        verified: 0,
        zeroYield: 1,
        rejected: 0,
        totalCost: 1,
        yieldPerCost: 0,
      },
    ]);
    expect(result.engineHealth.topZeroYieldHotspots[0]).toEqual({
      state: 'KY',
      method: 'body-page',
      attempted: 1,
      verified: 0,
      zeroYield: 1,
      rejected: 0,
      totalCost: 3,
      zeroYieldRate: 1,
    });
    expect(result.markdown).toContain('#### Method yield efficiency');
    expect(result.markdown).toContain('#### Top zero-yield repair targets');
    expect(result.markdown).toContain('#### Automated gap-closure repair queue');
    expect(result.markdown).toContain('| KY | body-page | 1 | 0 | 0 | 3 | 100.0% |');
    expect(result.markdown).toContain('| WA | roster-page | 1 | 0 | 0 | 2 | 100.0% |');
    expect(result.markdown).not.toMatch(/https?:|fixture:|ky-fixture-/u);
    expect(JSON.stringify(result.engineHealth)).not.toMatch(/https?:|fixture:|ky-fixture-/u);
  });

  it('wires starvation-proof national dispatch budgeting, demoted-method alerts, and gap-closure diagnostics live (ENG-07/08/09)', async () => {
    const bucket = await bundle();
    const checks = [
      'local',
      'judges',
      'directories',
      'rosters',
      'photos',
      'member_types',
      'wikidata',
    ].map((name) => ({ name, passed: true, detail: 'ok' }));
    // Seed 10 zero-yield attempts across days for (KY, body-page) so ENG-08 flags it as demoted.
    const zeroAttempts = Array.from({ length: 10 }, (_, i) => {
      const checked = `2027-04-${String(10 + i).padStart(2, '0')}T08:00:00.000Z`;
      return {
        office: 'ky-fixture-house-1',
        method: 'body-page',
        checked,
        digest: zeroYieldDigest('ky-fixture-house-1', 'body-page', 'sourcedRoster', checked),
        rejected: false,
        outcome: 'zero_yield',
        cost: 2,
      };
    });
    await writeStageOutput(bucket, 's09-local', 'KY', { [ATTEMPTS_FILE]: zeroAttempts });
    const meta = await bucket.getJson(bucketKeys.stageMeta('s09-local', 'KY'), StageMetaSchema);
    if (!meta) throw new Error('Missing stage meta');
    await bucket.putJson(
      bucketKeys.stageMeta('s09-local', 'KY'),
      { ...meta, checks },
      StageMetaSchema,
    );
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

    // First publish initializes ledgers on day; second publish 20 days later ages due checks into starved routes.
    const { log, lines } = captureLogger();
    await publishPriorities(fixtureContext(bucket), version, '2027-04-01');
    const result = await publishPriorities(fixtureContext(bucket, { log }), version, day, {
      dispatchBudget: 2,
    });

    // ENG-07: live starvation-proof budget allocation & metrics recorded in engine_health and markdown.
    expect(result.engineHealth.dispatchBudget).toBe(2);
    expect(result.engineHealth.allocatedTotal).toBe(2);
    expect(
      result.engineHealth.starvedAllocated + result.engineHealth.protectedAllocated,
    ).toBeGreaterThan(0);
    expect(result.engineHealth.deferredDemands).toBeGreaterThan(0);
    expect(result.markdown).toContain('National dispatch budget: 2/2 allocated');

    // ENG-08: decaying (KY, body-page) method flagged as demoted in engineHealth & markdown.
    expect(result.engineHealth.demotedMethodCount).toBe(1);
    expect(result.engineHealth.demotedMethods[0]).toMatchObject({
      state: 'KY',
      method: 'body-page',
      status: 'demoted',
      reason: 'consecutive_zero_yield',
      consecutiveZeroYield: 10,
    });
    expect(result.markdown).toContain('#### Demoted and decaying methods');
    expect(result.markdown).toContain('| KY | body-page | demoted | consecutive_zero_yield | 10 |');

    // ENG-09: gap-closure repair queue and no-reader breakdown recorded in engineHealth & markdown.
    expect(result.engineHealth.gapSummary.totalMissing).toBeGreaterThan(0);
    expect(result.engineHealth.topGapBottlenecks.length).toBeGreaterThan(0);
    expect(result.engineHealth.noReaderByField.length).toBeGreaterThan(0);
    expect(result.markdown).toContain('Gap-closure backlog:');
    expect(result.markdown).toContain('#### Automated gap-closure repair queue');
    expect(result.markdown).toContain('#### Coverage gaps without automated reader');

    // Structured event matches returned engineHealth and obeys D-116 privacy rules.
    const event = lines.find((line) => line.parsed.event === 'collection.engine_health')?.parsed;
    expect(event).toMatchObject({
      dispatchBudget: 2,
      allocatedTotal: 2,
      demotedMethodCount: 1,
    });
    expect(result.markdown).not.toMatch(/https?:|fixture:|ky-fixture-|wa-fixture-/u);
    expect(JSON.stringify(result.engineHealth)).not.toMatch(
      /https?:|fixture:|ky-fixture-|wa-fixture-/u,
    );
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
