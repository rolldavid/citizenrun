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
import { StoredDirectoriesSchema, writeRosterState } from '../stages/local/state.ts';
import { CMS_FAILURE_REPORT_KEY, CmsFailureReportSchema } from './collection/gap-diagnostics.ts';
import { ORDER_KEY, OrderSchema } from './collection/work-order.ts';
import { ENDED_TERMS_KEY, EndedTermsReportSchema } from './collection/ended-terms.ts';
import { evaluateUnprovedSeats } from './collection/unproved-seats.ts';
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
    const { log, lines } = captureLogger();
    const partial = await publishPriorities(fixtureContext(bucket, { log }), version, day);
    expect(partial.unavailable).toContain('WA');
    expect(partial.unavailable).not.toContain('KY');
    expect(Buffer.from((await bucket.getBytes(key)) ?? [])).toEqual(raw);
    expect((await readPriorities(bucket, 'WA', day)).size).toBeGreaterThan(0);
    // Exact error details are logged and healthy state outputs are still written.
    const warnLine = lines.find((line) => line.parsed.event === 'collection.plan_unavailable');
    expect(warnLine?.parsed).toMatchObject({
      state: 'WA',
      errorClass: expect.any(String),
      errorMessage: expect.any(String),
    });
    expect(await bucket.getJson(planKey('KY'), PlanSchema)).not.toBeNull();
    expect(await bucket.getJson(CMS_FAILURE_REPORT_KEY, CmsFailureReportSchema)).not.toBeNull();
  });

  it('quarantines a single conflicting receipt without dropping the state plan', async () => {
    const bucket = await bundle();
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
    const conflictDigest = zeroYieldDigest(
      'ky-fixture-house-1',
      'body-page',
      'sourcedRoster',
      '2027-04-10T09:00:00.000Z',
    );
    const healthyDigest = zeroYieldDigest(
      'ky-fixture-house-1',
      'state-directory',
      'sourcedRoster',
      '2027-04-11T09:00:00.000Z',
    );
    const checks = [
      'local',
      'judges',
      'directories',
      'rosters',
      'photos',
      'member_types',
      'wikidata',
    ].map((name) => ({ name, passed: true, detail: 'ok' }));
    await writeStageOutput(bucket, 's09-local', 'KY', {
      [ATTEMPTS_FILE]: [
        {
          office: 'ky-fixture-house-1',
          method: 'body-page',
          checked: '2027-04-10T09:00:00.000Z',
          digest: conflictDigest,
          rejected: false,
          outcome: 'zero_yield',
        },
        {
          office: 'ky-fixture-house-1',
          method: 'body-page',
          checked: '2027-04-12T09:00:00.000Z',
          digest: conflictDigest,
          rejected: false,
          outcome: 'zero_yield',
        },
        {
          office: 'ky-fixture-house-1',
          method: 'state-directory',
          checked: '2027-04-11T09:00:00.000Z',
          digest: healthyDigest,
          rejected: false,
          outcome: 'zero_yield',
        },
      ],
    });
    const stageMeta = await bucket.getJson(
      bucketKeys.stageMeta('s09-local', 'KY'),
      StageMetaSchema,
    );
    if (!stageMeta) throw new Error('Missing stage meta');
    await bucket.putJson(
      bucketKeys.stageMeta('s09-local', 'KY'),
      { ...stageMeta, checks },
      StageMetaSchema,
    );
    const { log, lines } = captureLogger();
    const published = await publishPriorities(fixtureContext(bucket, { log }), version, day);
    expect(published.unavailable).toEqual([]);
    const plan = await bucket.getJson(planKey('KY'), PlanSchema);
    expect(plan).not.toBeNull();
    expect(plan?.receipts.map((r) => r.digest)).toEqual([healthyDigest]);
    expect(
      lines.find((line) => line.parsed.event === 'collection.receipt_quarantined')?.parsed,
    ).toMatchObject({
      state: 'KY',
      count: 1,
      reasons: { date: 1 },
    });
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

  it('surfaces s09-local parser failure bottlenecks, s07-results unmapped backlogs, and untried/parser-recovery dispatch boosts live without PII', async () => {
    const bucket = createMemoryBucket();
    const base = editionRows('before');
    await writeBundle(bucket, {
      version,
      createdAt: BEFORE_AS_OF,
      rows: {
        ...base,
        offices: (base.offices ?? []).map((o) =>
          o['slug'] === 'wa-fixture-council-2'
            ? { ...o, body_page_url: 'https://example.gov/wa-council' }
            : o,
        ),
        office_powers: [],
        results: [],
      },
    });
    const kyAttempts = Array.from({ length: 10 }, (_, i) => {
      const checked = `2027-04-${String(16 + i).padStart(2, '0')}T08:00:00.000Z`;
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
    const waChecked = '2027-04-20T08:00:00.000Z';
    const waAttempts = [
      {
        office: 'wa-fixture-council-1',
        method: 'roster-page',
        checked: waChecked,
        digest: zeroYieldDigest('wa-fixture-council-1', 'roster-page', 'sourcedRoster', waChecked),
        rejected: false,
        outcome: 'zero_yield',
        cost: 2,
      },
    ];
    const seedLocal = async (
      state: string,
      attempts: readonly Record<string, unknown>[],
      rostersDetail: string,
      localDetail = 'clients_failed=1 wikidata_no_office=3 stopped=no',
    ) => {
      await writeStageOutput(bucket, 's09-local', state, { [ATTEMPTS_FILE]: attempts });
      const meta = await bucket.getJson(bucketKeys.stageMeta('s09-local', state), StageMetaSchema);
      if (!meta) throw new Error('Missing stage meta');
      await bucket.putJson(
        bucketKeys.stageMeta('s09-local', state),
        {
          ...meta,
          checks: [
            { name: 'local', passed: true, detail: localDetail },
            { name: 'judges', passed: true, detail: 'ok' },
            { name: 'directories', passed: true, detail: 'ok' },
            { name: 'rosters', passed: true, detail: rostersDetail },
            { name: 'photos', passed: true, detail: 'ok' },
            { name: 'member_types', passed: true, detail: 'ok' },
            { name: 'wikidata', passed: true, detail: 'ok' },
          ],
        },
        StageMetaSchema,
      );
    };
    await seedLocal(
      'KY',
      kyAttempts,
      'body_member_not_a_member=35 body_pages_unread=12 body_bodies_no_offices=8 sd_district_no_unit=4 body_cms_civicplus_body_no_members=7 pages_read=100',
    );
    await seedLocal(
      'WA',
      waAttempts,
      'body_member_not_a_member=15 roster_page_ambiguous=6 sd_district_no_unit=9 cms_revize_meeting_no_time=5',
      'stopped=no',
    );

    const resultsDetail = JSON.stringify({
      source: 'ky-sbe-results',
      status: 'loaded',
      dates: 2,
      contests: 30,
      mapped: 12,
      unmapped: 18,
      reasons: {
        empty: 1,
        writeInOnly: 2,
        unresolved: 12,
        magnitude: 3,
        turnout: 0,
        sharedKey: 0,
      },
      skipped: { tie: 0, too_many_candidates: 0 },
    });
    await bucket.putJson(
      bucketKeys.stageMeta('s07-results', 'KY'),
      {
        stage: 's07-results',
        state: 'KY',
        run_id: 'fixture-results',
        started_at: '2027-04-30T01:00:00.000Z',
        finished_at: '2027-04-30T01:05:00.000Z',
        git_sha: null,
        files: [],
        datasets: {},
        checks: [{ name: 'results_export:KY:ky-sbe-results', passed: true, detail: resultsDetail }],
      },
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

    const { log, lines } = captureLogger();
    const result = await publishPriorities(fixtureContext(bucket, { log }), version, day, {
      dispatchBudget: 50,
      parserUpdatedOn: { 'roster-page': '2027-04-28', 'body-page': '2027-04-28' },
    });

    // 1. Parser/matching failure bottlenecks aggregated across states.
    expect(result.engineHealth.parserFailures.totalCount).toBe(93);
    expect(result.engineHealth.parserFailures.byCategory[0]).toMatchObject({
      category: 'parser-fix',
      topReason: 'body_member_not_a_member',
    });
    expect(result.engineHealth.parserFailures.topReasons[0]).toEqual({
      reason: 'body_member_not_a_member',
      category: 'parser-fix',
      count: 50,
      states: 2,
      topState: 'KY',
      topStateCount: 35,
    });
    expect(result.markdown).toContain('#### Parser and matching failure bottlenecks');
    expect(result.markdown).toContain(
      '| body_member_not_a_member | parser-fix | 50 | 2 | KY | 35 |',
    );

    // 2. Results unmapped-contest diagnostics surfaced in GapDiagnostics & engineHealth.
    expect(result.engineHealth.resultsBacklog).toEqual({
      statesWithBacklog: 1,
      totalContests: 30,
      totalMapped: 12,
      totalUnmapped: 18,
      mappedRatio: 0.4,
      unmappedRatio: 0.6,
      topStates: [
        {
          state: 'KY',
          sources: 1,
          contests: 30,
          mapped: 12,
          unmapped: 18,
          mappedRatio: 0.4,
          unmappedRatio: 0.6,
          topAction: 'inspect-map',
          topReason: 'unresolved',
        },
      ],
    });
    expect(result.markdown).toContain('#### Certified-results unmapped contest backlog');
    expect(result.markdown).toContain(
      '| KY | 1 | 30 | 12 | 18 | 40.0% | 60.0% | inspect-map | unresolved |',
    );

    // 3. Untried official-page boost + recovery probes & cooldowns wired:
    // KY body-page is demoted in cooldown; WA council-2 has an untried official page; WA roster-page gets parser-upgrade probe.
    expect(result.engineHealth.coolingDownMethodCount).toBe(1);
    expect(result.engineHealth.recoveryProbeCandidateCount).toBe(1);
    expect(result.engineHealth.untriedAllocated).toBeGreaterThanOrEqual(1);
    expect(result.engineHealth.recoveryProbeAllocated).toBeGreaterThanOrEqual(1);
    expect(result.engineHealth.gapSummary).toMatchObject({
      parserFailureCount: 93,
      cmsFailureCount: 12,
      cmsFailureFamilies: 2,
      resultsUnmappedContests: 18,
      resultsBacklogStates: 1,
    });
    expect(result.engineHealth.cmsFailures.byCmsFamily).toEqual([
      {
        cmsFamily: 'CivicPlus',
        totalCount: 7,
        states: 1,
        topRootCause: 'body_no_members',
        byRootCause: { body_no_members: 7 },
      },
      {
        cmsFamily: 'Revize',
        totalCount: 5,
        states: 1,
        topRootCause: 'meeting_no_time',
        byRootCause: { meeting_no_time: 5 },
      },
    ]);
    expect(result.markdown).toContain('#### Parser failure root causes by CMS family');
    const savedCmsFailures = await bucket.getJson(CMS_FAILURE_REPORT_KEY, CmsFailureReportSchema);
    expect(savedCmsFailures?.summary.totalCount).toBe(12);

    // Strict D-116 privacy + OrderSchema compatibility.
    const event = lines.find((line) => line.parsed.event === 'collection.engine_health')?.parsed;
    expect(event).toMatchObject({
      coolingDownMethodCount: 1,
      recoveryProbeCandidateCount: 1,
    });
    expect(JSON.stringify(result.engineHealth)).not.toMatch(
      /https?:|fixture:|ky-fixture-|wa-fixture-|ky-sbe-results/u,
    );
    expect(result.markdown).not.toMatch(/https?:|fixture:|ky-fixture-|wa-fixture-/u);
    const savedOrder = await bucket.getJson(ORDER_KEY, OrderSchema);
    if (savedOrder) expect(OrderSchema.safeParse(savedOrder).success).toBe(true);
  });

  it('runs cleanly when results is omitted from the manifest while still requiring core files', async () => {
    const bucket = createMemoryBucket();
    const rows = editionRows('before');
    await writeBundle(bucket, {
      version,
      createdAt: BEFORE_AS_OF,
      rows: { ...rows, office_powers: [] },
    });

    const scan = await scanOffices(bucket, version, day);
    expect(scan.resultsMeasured).toBe(false);
    expect(scan.states.get('KY')?.offices).toBeGreaterThan(0);
    expect(scan.states.get('KY')?.holders).toBe(2);
    expect(scan.states.get('KY')?.margin).toBe(0);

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
    const published = await publishPriorities(fixtureContext(bucket, { log }), version, day);
    expect(published.markdown).toContain(
      'Results file was omitted from this publication; certified-outcome and margin signals were not measured.',
    );
    expect(published.markdown).toContain('| KY |');
    expect(lines.some((line) => line.parsed.event === 'office_scan.results_not_measured')).toBe(
      true,
    );

    // Core files such as offices and officeholders remain strictly required.
    const missingCore = createMemoryBucket();
    const withoutOffices = { ...rows };
    delete withoutOffices.offices;
    await writeBundle(missingCore, {
      version,
      createdAt: BEFORE_AS_OF,
      rows: { ...withoutOffices, office_powers: [] },
    });
    await expect(scanOffices(missingCore, version, day)).rejects.toThrow(
      'Missing office scan input',
    );
  });

  it('surfaces broken directory readers in collection.engine_health and markdown without PII', async () => {
    const bucket = await bundle();
    const ctx = fixtureContext(bucket);
    await writeRosterState(
      ctx,
      {
        state: 'KY',
        source: 'directories',
        read_on: day,
        read_at: `${day}T03:17:00.000Z`,
        payload: {
          rows: [],
          outcomes: {
            'ky-county-clerks': 'format',
            'ky-municipal-roster': 'not_found',
            'ky-refused-site': 'refused',
          },
        },
      },
      StoredDirectoriesSchema,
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
    const { log, lines } = captureLogger();
    const result = await publishPriorities(fixtureContext(bucket, { log }), version, day);
    expect(result.engineHealth.reader_repair).toBe(2);
    expect(result.engineHealth.readerRepairs).toEqual({
      reader_repair: 2,
      states: 1,
      byReason: { format: 1, not_found: 1, unknown: 0 },
      byState: [{ state: 'KY', count: 2, format: 1, not_found: 1, unknown: 0 }],
      top: [
        { state: 'KY', source: 'ky-county-clerks', reason: 'format' },
        { state: 'KY', source: 'ky-municipal-roster', reason: 'not_found' },
      ],
    });
    const event = lines.find((line) => line.parsed.event === 'collection.engine_health')?.parsed;
    expect(event).toMatchObject({ reader_repair: 2 });
    expect(result.markdown).toContain('#### Broken readers (reader-repair)');
    expect(result.markdown).toContain('| KY | ky-county-clerks | format |');
    expect(result.markdown).toContain('| KY | ky-municipal-roster | not_found |');
    expect(result.markdown).toContain('ky-county-clerks (format), ky-municipal-roster (not_found)');
    expect(result.markdown).not.toMatch(/https?:|fixture:|Fixture Candidate/u);
  });
  it('accepts opening_basis not_set_by_law with citation and verified date for filing basics, cutoff time, and calendar claims', async () => {
    const bucket = createMemoryBucket();
    const base = editionRows('before');
    const proof = {
      source_url: 'https://example.gov/statutes/filing',
      rule_citation: 'Stat. § 10-1',
      quote: 'Nomination papers shall be filed by 5:00 p.m.',
      confidence: 'high' as const,
      checked_at: BEFORE_AS_OF,
    };
    const elections = (base.elections ?? []).map((e) => ({
      ...e,
      field_meta: {
        ...(typeof e['field_meta'] === 'object' && e['field_meta'] !== null
          ? (e['field_meta'] as Record<string, unknown>)
          : {}),
        election_date: proof,
      },
    }));
    const tracks = (base.filing_tracks ?? []).map((t) => ({
      ...t,
      opens_on: null,
      opening_basis: 'not_set_by_law' as const,
      closes_time: t['closes_on'] ? '17:00' : null,
      basis: 'computed' as const,
      source_url: proof.source_url,
      rule_citation: proof.rule_citation,
      quote: proof.quote,
      checked_at: BEFORE_AS_OF,
      field_meta: {
        ...(typeof t['field_meta'] === 'object' && t['field_meta'] !== null
          ? (t['field_meta'] as Record<string, unknown>)
          : {}),
        opens_on: proof,
        ...(t['closes_on'] ? { closes_on: proof, closes_time: proof } : {}),
        ...(t['where_to_file'] ? { where_to_file: proof } : {}),
      },
    }));
    await writeBundle(bucket, {
      version,
      createdAt: BEFORE_AS_OF,
      rows: { ...base, elections, filing_tracks: tracks, office_powers: [], results: [] },
    });
    const scanned = await scanOffices(bucket, version, day);
    const ky = scanned.states.get('KY');
    expect(ky?.closing).toBeGreaterThan(0);
    expect(ky?.needsBasics).toBe(0);
    const kyObs = scanned.observations.get('KY');
    const houseObs = kyObs?.get('ky-fixture-house-1');
    expect(houseObs).toBeDefined();
    expect(Boolean((houseObs?.hits ?? 0) & bit('cutoffTime'))).toBe(true);
    expect(Boolean((houseObs?.hits ?? 0) & bit('filingDestination'))).toBe(true);
    expect(Boolean((houseObs?.hits ?? 0) & bit('filingBasics'))).toBe(true);
    const houseClaims = scanned.claims.get('KY')?.get('ky-fixture-house-1');
    expect(houseClaims?.track).toBeDefined();
    expect(houseClaims?.filingDestination).toBeDefined();
    expect(houseClaims?.cutoffTime).toBeDefined();
  });

  it('detects ended terms without new holders, avoids checked_at and old-year traps, and feeds work-order', async () => {
    const bucket = createMemoryBucket();
    const scanDay = '2026-12-28';
    const base = editionRows('before');
    const caUnit = {
      ...(base.jurisdictions?.[0] as Record<string, unknown>),
      source_key: 'census:900101',
      kind: 'city',
      name: 'Sample Metro city',
      state: 'CA',
      census_id: '900101',
      population: 3_800_000,
    };
    const laUnit = {
      ...(base.jurisdictions?.[0] as Record<string, unknown>),
      source_key: 'census:900102',
      kind: 'city',
      name: 'Sample Bayou city',
      state: 'LA',
      census_id: '900102',
      population: 180_000,
    };
    const caMayorOffice = {
      ...(base.offices?.[0] as Record<string, unknown>),
      source_key: 'ca-sample-metro-mayor',
      slug: 'ca-sample-metro-mayor',
      jurisdiction_key: 'census:900101',
      office_type_id: 'mayor',
      title: 'Sample Metro city Mayor',
      placeholder: false,
      seats: 1,
    };
    const laMayorOffice = {
      ...(base.offices?.[0] as Record<string, unknown>),
      source_key: 'la-sample-bayou-mayor',
      slug: 'la-sample-bayou-mayor',
      jurisdiction_key: 'census:900102',
      office_type_id: 'mayor',
      title: 'Sample Bayou city Mayor',
      placeholder: false,
      seats: 1,
    };
    const oldCaHolder = {
      ...(base.officeholders?.[0] as Record<string, unknown>),
      source_key: 'ca-sample-metro-mayor|person:sample-old-ca',
      office_key: 'ca-sample-metro-mayor',
      person_key: 'person:sample-old-ca',
      since: '2022-12-12',
      until: null,
      term_end: '2026-12-14',
      field_meta: {
        person: {
          source_url: 'https://sample-metro.example.invalid/mayor',
          quote: 'Mayor Sample Incumbent',
          confidence: 'high',
          // checked_at is AFTER firstDay, but stated_on is BEFORE firstDay: must NOT pass as new!
          checked_at: '2026-12-27T05:00:00.000Z',
          stated_on: '2026-10-01',
          stated_by: 'printed_on_page',
        },
      },
    };
    const oldLaHolder = {
      ...(base.officeholders?.[0] as Record<string, unknown>),
      source_key: 'la-sample-bayou-mayor|person:sample-old-la',
      office_key: 'la-sample-bayou-mayor',
      person_key: 'person:sample-old-la',
      since: '2022-12-31',
      until: null,
      term_end: '2026-12-31',
      field_meta: {
        person: {
          source_url: 'https://sample-bayou.example.invalid/mayor',
          quote: 'Mayor Sample Bayou',
          confidence: 'high',
          checked_at: '2026-12-27T05:00:00.000Z',
          stated_on: '2026-12-27',
          stated_by: 'printed_on_page',
        },
      },
    };
    const elections = [
      ...(base.elections ?? []),
      {
        source_key: 'ca-sample-metro-mayor|2026-11-03|general|',
        office_key: 'ca-sample-metro-mayor',
        election_date: '2026-11-03',
        kind: 'general',
        party: null,
        turnout_class: 'midterm_general',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: {},
      },
      {
        source_key: 'la-sample-bayou-mayor|2026-11-03|primary|',
        office_key: 'la-sample-bayou-mayor',
        election_date: '2026-11-03',
        kind: 'primary',
        party: null,
        turnout_class: 'midterm_general',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: {},
      },
      {
        source_key: 'la-sample-bayou-mayor|2026-12-12|general_runoff|',
        office_key: 'la-sample-bayou-mayor',
        election_date: '2026-12-12',
        kind: 'general_runoff',
        party: null,
        turnout_class: 'standalone_local',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: {},
      },
    ];
    const results = [
      // Certified result from 2022 (older year) MUST NOT clear the unread 2026 vote!
      {
        source_key: 'ca-sample-metro-mayor|2022-11-08|general|',
        office_key: 'ca-sample-metro-mayor',
        election_key: null,
        election_date: '2022-11-08',
        kind: 'general',
        party: null,
        turnout_class: 'midterm_general',
        total_votes: 1000,
        winner_votes: 600,
        margin_votes: 200,
        contested: true,
        certified: true,
        candidates: [{ name: 'Jordan Sample', party: null, votes: 600, winner: true }],
        source_url: 'https://sample-metro.example.invalid/results-2022',
        checked_at: '2026-12-27T05:00:00.000Z',
      },
      // LA primary had no majority (<50%), so 2026-12-12 runoff is required and unread.
      {
        source_key: 'la-sample-bayou-mayor|2026-11-03|primary|',
        office_key: 'la-sample-bayou-mayor',
        election_key: 'la-sample-bayou-mayor|2026-11-03|primary|',
        election_date: '2026-11-03',
        kind: 'primary',
        party: null,
        turnout_class: 'midterm_general',
        total_votes: 1000,
        winner_votes: 420,
        margin_votes: 50,
        contested: true,
        certified: true,
        candidates: [{ name: 'Alex Example', party: null, votes: 420, winner: true }],
        source_url: 'https://sample-bayou.example.invalid/results-2026',
        checked_at: '2026-12-27T05:00:00.000Z',
      },
    ];
    await writeBundle(bucket, {
      version,
      createdAt: '2026-12-28T05:00:00.000Z',
      rows: {
        ...base,
        jurisdictions: [...(base.jurisdictions ?? []), caUnit, laUnit],
        offices: [...(base.offices ?? []), caMayorOffice, laMayorOffice],
        officeholders: [...(base.officeholders ?? []), oldCaHolder, oldLaHolder],
        elections,
        results,
        office_powers: [],
      },
    });
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version,
        manifest: 'bundles/' + version + '/manifest.json',
        published_at: '2026-12-28T05:00:00.000Z',
      },
      BundlePointerSchema,
    );

    const termStarts = new Map([
      [
        'ca-sample-metro-mayor',
        { month: 12, day: null, nth_weekday: { n: 2, weekday: 'mon' as const }, year_offset: 0 },
      ],
      ['la-sample-bayou-mayor', { month: 1, day: 1, nth_weekday: null, year_offset: 1 }],
    ]);
    const scan = await scanOffices(bucket, version, scanDay, undefined, { termStarts });
    expect(scan.endedTerms).toEqual([
      {
        officeKey: 'ca-sample-metro-mayor',
        state: 'CA',
        officeType: 'mayor',
        population: 3_800_000,
        state_of_seat: 'old_name',
        cause: 'vote_not_read',
        since: '2026-12-14',
        lastVote: '2026-11-03',
      },
      {
        officeKey: 'la-sample-bayou-mayor',
        state: 'LA',
        officeType: 'mayor',
        population: 180_000,
        state_of_seat: 'soon',
        cause: 'second_vote_not_read',
        since: '2027-01-01',
        lastVote: '2026-11-03',
      },
    ]);

    const { log, lines } = captureLogger();
    const published = await publishPriorities(fixtureContext(bucket, { log }), version, scanDay, {
      termStarts,
    });
    expect(published.markdown).toContain('### Ended terms without a new holder');
    expect(published.markdown).not.toContain('Jordan Sample');
    expect(published.markdown).not.toContain('Alex Example');

    const savedEnded = await bucket.getJson(ENDED_TERMS_KEY, EndedTermsReportSchema);
    expect(savedEnded?.totals.total).toBe(2);
    expect(savedEnded?.rows.map((r) => r.officeKey)).toEqual([
      'ca-sample-metro-mayor',
      'la-sample-bayou-mayor',
    ]);
    const savedOrder = await bucket.getJson(ORDER_KEY, OrderSchema);
    expect(
      savedOrder?.rows.find((r) => r.state === 'CA' && r.lane === 'local')?.endedTermOffices,
    ).toEqual(['ca-sample-metro-mayor']);
    expect(
      savedOrder?.rows.find((r) => r.state === 'LA' && r.lane === 'local')?.endedTermOffices,
    ).toEqual(['la-sample-bayou-mayor']);
    const logged = lines.find((line) => line.parsed.event === 'collection.ended_terms')?.parsed;
    expect(logged).toBeDefined();
    expect(JSON.stringify(logged)).not.toContain('Jordan Sample');
    expect(JSON.stringify(logged)).not.toContain('Alex Example');
  });

  it('keeps per-seat overdue alarms intact on a 5-seat board when 1 member starts today, refuses pre-start list re-reads, counts dated vacancies separately, and emits verify_start without evicting', async () => {
    const bucket = createMemoryBucket();
    const scanDay = '2026-12-29';
    const base = editionRows('before');
    const unit = {
      ...(base.jurisdictions?.[0] as Record<string, unknown>),
      source_key: 'census:500801',
      kind: 'city',
      name: 'Sample Board City',
      state: 'VT',
      census_id: '500801',
      population: 45_000,
    };
    const boardOffice = {
      ...(base.offices?.[0] as Record<string, unknown>),
      source_key: 'vt-sample-board-council',
      slug: 'vt-sample-board-council',
      jurisdiction_key: 'census:500801',
      office_type_id: 'city-council',
      title: 'Sample Board City Council',
      placeholder: false,
      seats: 5,
    };
    const vacantMayorOffice = {
      ...(base.offices?.[0] as Record<string, unknown>),
      source_key: 'vt-sample-vacant-mayor',
      slug: 'vt-sample-vacant-mayor',
      jurisdiction_key: 'census:500801',
      office_type_id: 'mayor',
      title: 'Sample Board City Mayor',
      placeholder: false,
      seats: 1,
    };
    const unknownStartClerk = {
      ...(base.offices?.[0] as Record<string, unknown>),
      source_key: 'vt-sample-clerk',
      slug: 'vt-sample-clerk',
      jurisdiction_key: 'census:500801',
      office_type_id: 'city-clerk',
      title: 'Sample Board City Clerk',
      placeholder: false,
      seats: 1,
    };

    // 4 seats on the 5-seat board started 2026-06-01 (months overdue), re-read on Dec 28
    // from a PRE-START list stated 2026-05-01 -> re-read MUST NOT clear post-start check!
    const overdueBoardHolders = [1, 2, 3, 4].map((n) => ({
      ...(base.officeholders?.[0] as Record<string, unknown>),
      source_key: `vt-sample-board-council|person:sample-member-${String(n)}`,
      office_key: 'vt-sample-board-council',
      person_key: `person:sample-member-${String(n)}`,
      since: '2026-06-01',
      until: null,
      term_end: '2030-06-01',
      field_meta: {
        person: {
          source_url: 'https://sample-board.example.invalid/council',
          quote: `Council Member ${String(n)}`,
          confidence: 'high',
          checked_at: '2026-12-28T12:00:00.000Z',
          stated_on: '2026-05-01',
          stated_by: 'printed_on_page',
        },
      },
    }));
    // 5th member starts TODAY (2026-12-29), inside the 30-day grace period.
    const newBoardHolder = {
      ...(base.officeholders?.[0] as Record<string, unknown>),
      source_key: 'vt-sample-board-council|person:sample-member-5',
      office_key: 'vt-sample-board-council',
      person_key: 'person:sample-member-5',
      since: '2026-12-29',
      until: null,
      term_end: '2030-12-29',
      field_meta: {
        person: {
          source_url: 'https://sample-board.example.invalid/council',
          quote: 'Council Member 5',
          confidence: 'high',
          checked_at: '2026-12-29T12:00:00.000Z',
        },
      },
    };
    // Clerk has a still-present holder whose term ended 2026-12-15, with no known firstDay rule.
    const clerkHolder = {
      ...(base.officeholders?.[0] as Record<string, unknown>),
      source_key: 'vt-sample-clerk|person:sample-clerk',
      office_key: 'vt-sample-clerk',
      person_key: 'person:sample-clerk',
      since: '2022-12-15',
      until: null,
      term_end: '2026-12-15',
      field_meta: {
        person: {
          source_url: 'https://sample-board.example.invalid/clerk',
          quote: 'City Clerk Sample',
          confidence: 'high',
          checked_at: '2026-12-28T12:00:00.000Z',
          stated_on: '2026-10-01',
          stated_by: 'printed_on_page',
        },
      },
    };

    await writeBundle(bucket, {
      version,
      createdAt: '2026-12-29T05:00:00.000Z',
      rows: {
        ...base,
        jurisdictions: [unit],
        offices: [boardOffice, vacantMayorOffice, unknownStartClerk],
        officeholders: [...overdueBoardHolders, newBoardHolder, clerkHolder],
        elections: [
          {
            source_key: 'vt-sample-vacant-mayor|2026-05-05|general|',
            office_key: 'vt-sample-vacant-mayor',
            election_date: '2026-05-05',
            kind: 'general',
            party: null,
            turnout_class: 'standalone_local',
            deadline_conflict: null,
            elects_outright: true,
            field_meta: {},
          },
        ],
        filing_tracks: [],
        results: [],
        office_powers: [],
      },
    });

    const scan = await scanOffices(bucket, version, scanDay, undefined, {
      termStarts: new Map([
        ['vt-sample-vacant-mayor', { month: 6, day: 1, nth_weekday: null, year_offset: 0 }],
      ]),
      vacantOffices: new Map([['vt-sample-vacant-mayor', '2026-07-15']]),
    });

    const report = evaluateUnprovedSeats(scan.monitoredSeats, scanDay);
    const boardAlarm = report.alarms.find((a) => a.officeKey === 'vt-sample-board-council');
    expect(boardAlarm).toMatchObject({
      officeKey: 'vt-sample-board-council',
      termStart: '2026-06-01',
      seatCount: 4,
      unprovedSeats: 4,
      latestProofDate: '2026-05-01',
      reason: 'stale_pre_start_proof',
    });
    expect(report.totals.inGraceWindowSeats).toBe(1);
    expect(report.totals.confirmedVacantSeats).toBe(1);
    expect(report.alarms.some((a) => a.officeKey === 'vt-sample-vacant-mayor')).toBe(false);

    // Still-present clerk with unknown first day is NOT evicted by endedTerms, and gets verify_start action.
    expect(scan.endedTerms.some((r) => r.officeKey === 'vt-sample-clerk')).toBe(false);
    expect(scan.verifyStartActions).toEqual([
      {
        action: 'verify_start',
        officeKey: 'vt-sample-clerk',
        state: 'VT',
        officeType: 'city-clerk',
        population: 45_000,
        lastTermEnd: '2026-12-15',
        lastVote: null,
        holderSince: '2022-12-15',
        holderListDay: '2026-10-01',
        evict: false,
      },
    ]);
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
