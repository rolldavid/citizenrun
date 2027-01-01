import { rm } from 'node:fs/promises';
import {
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  doublePeople,
  doublePeopleManifestCheck,
  doublePeopleSummary,
  parseSameSeatFromDetail,
} from './double-people.ts';
import { holder, office, person } from './testing/rows.ts';
import {
  rewriteStageOutput,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('doublePeople detection and manifest check', () => {
  it('detects all six categories without mutating rows and emits slug-only summaries', () => {
    const mayor = office('zz-river-mayor', {
      office_type_id: 'mayor',
      seats: 1,
      placeholder: false,
      jurisdiction_key: 'census:990001',
    });
    const otherMayor = office('zz-pine-mayor', {
      office_type_id: 'mayor',
      seats: 1,
      placeholder: false,
      jurisdiction_key: 'census:990002',
    });
    const council = office('zz-river-council', {
      office_type_id: 'city-council',
      seats: 3,
      body_size: 4,
      placeholder: false,
      jurisdiction_key: 'census:990001',
    });
    const board = office('zz-pine-board', {
      office_type_id: 'school-board',
      seats: 3,
      placeholder: false,
      jurisdiction_key: 'census:990003',
    });

    const pSame1 = person('openstates:fixture-1', { name: 'Morgan Rivera' });
    const pSame2 = person('wikidata:Q101', { name: 'Morgan Q. Rivera' });
    const pDiff1 = person('openstates:fixture-2', { name: 'Taylor Grant' });
    const pDiff2 = person('wikidata:Q102', { name: 'Casey Nguyen' });
    const pBoard1 = person('roster:zz-pine-board:robert-vale', { name: 'Robert Vale' });
    const pBoard2 = person('wikidata:Q103', { name: 'Bob Vale' });
    const pPast = person('wikidata:Q104', { name: 'Morgan Rivera' });
    const pPageOnly = person('wikidata:Q105', { name: 'Taylor Grant' });

    const rows = {
      offices: [mayor, otherMayor, council, board],
      people: [pSame1, pSame2, pDiff1, pDiff2, pBoard1, pBoard2, pPast, pPageOnly],
      officeholders: [
        holder(mayor.source_key, pSame1.source_key),
        holder(mayor.source_key, pSame2.source_key),
        holder(mayor.source_key, pPast.source_key, { until: '2025-12-31' }),
        holder(council.source_key, pSame1.source_key),
        holder(otherMayor.source_key, pDiff1.source_key),
        holder(otherMayor.source_key, pDiff2.source_key),
        holder(board.source_key, pBoard1.source_key),
        holder(board.source_key, pBoard2.source_key),
      ],
    };

    const found = doublePeople(rows);
    expect(found.sameSeat).toEqual([
      { office: 'zz-river-mayor', people: ['openstates:fixture-1', 'wikidata:Q101'] },
    ]);
    expect(found.twoNames).toEqual([
      { office: 'zz-pine-mayor', people: ['openstates:fixture-2', 'wikidata:Q102'] },
    ]);
    expect(found.sameBoard).toEqual([
      {
        office: 'zz-pine-board',
        people: ['roster:zz-pine-board:robert-vale', 'wikidata:Q103'],
      },
    ]);
    expect(found.pastAndNow).toHaveLength(2);
    expect(found.sameBody.length).toBeGreaterThanOrEqual(1);
    expect(found.pageOnly).toEqual([{ person: 'wikidata:Q105', holder: 'openstates:fixture-2' }]);

    const summary = doublePeopleSummary(found);
    expect(summary.counts).toEqual({
      sameSeat: 1,
      twoNames: 1,
      sameBoard: 1,
      pastAndNow: 2,
      sameBody: found.sameBody.length,
      pageOnly: 1,
    });
    expect(summary.offices.sameSeat).toEqual(['zz-river-mayor']);
    expect(summary.offices.twoNames).toEqual(['zz-pine-mayor']);

    const check = doublePeopleManifestCheck('ZZ', found);
    expect(check.name).toBe('double_people:ZZ');
    expect(check.passed).toBe(true);
    expect(parseSameSeatFromDetail(check.detail)).toBe(1);
    // Manifest detail must contain only counts and office slugs, never person names or person keys.
    for (const forbidden of [
      'Morgan',
      'Rivera',
      'Taylor',
      'Grant',
      'Casey',
      'Nguyen',
      'openstates:',
      'wikidata:',
      'roster:',
    ]) {
      expect(check.detail).not.toContain(forbidden);
    }
  });

  it('records double_people:<ST> in the manifest and stops the state when sameSeat rises above its accepted edition', async () => {
    const bucket = createMemoryBucket();
    await writeZzStageOutputs(bucket);
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: 1,
          schema_revision: 1,
          updated_at: '2026-12-21T14:00:00.000Z',
        }),
      ),
      'application/json',
    );
    const templatesDir = await zzTemplatesDir();
    tempDirs.push(templatesDir);

    // 1. First publication establishes baseline double_people:ZZ with sameSeat=0.
    const t1 = new Date('2026-12-21T18:00:00.000Z');
    const ctx1 = await zzContext(bucket, t1, 'zz-dp-baseline');
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    const first = await runBundle(ctx1, { kind: 'full', dryRun: false, states: [] }, deps);
    expect(first.status).toBe('published');
    if (first.status !== 'published' || first.fullVersion === null) {
      throw new Error('expected published baseline');
    }
    const baselineManifest = await bucket.getJson(
      bucketKeys.bundleFile(first.fullVersion, 'manifest.json'),
      BundleManifestSchema,
    );
    const baselineCheck = baselineManifest?.checks.find((c) => c.name === 'double_people:ZZ');
    expect(baselineCheck).toBeDefined();
    expect(parseSameSeatFromDetail(baselineCheck?.detail ?? '')).toBe(0);

    // Mark the baseline edition as accepted by the loader.
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:00:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: first.fullVersion,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: first.fullVersion,
              loaded_at: '2026-12-22T17:55:00.000Z',
              rows: { offices: 1 },
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // 2. Introduce a duplicate person on a single-seat office in ZZ.
    const offices = (await loadStageRows(ctx1, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
    const singleSeat = offices.find((o) => o.seats === 1 && !o.placeholder);
    if (singleSeat === undefined) throw new Error('expected single-seat office in ZZ fixture');
    const dup1 = BPersonSchema.parse(person('openstates:zz-dup-1', { name: 'Avery Fixture' }));
    const dup2 = BPersonSchema.parse(person('legistar:zz:dup-2', { name: 'Avery Q. Fixture' }));
    const h1 = BOfficeholderSchema.parse(holder(singleSeat.slug, dup1.source_key));
    const h2 = BOfficeholderSchema.parse(holder(singleSeat.slug, dup2.source_key));

    await rewriteStageOutput(ctx1, 's09-people', 'ZZ', {
      people: (rows) => [...rows, dup1, dup2],
      officeholders: (rows) => [...rows, h1, h2],
    });

    const { log, lines } = captureLogger();
    const t2 = new Date('2026-12-22T18:00:00.000Z');
    const ctx2 = await zzContext(bucket, t2, 'zz-dp-rise');
    const second = await runBundle(
      { ...ctx2, log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );

    // With one state failing and an accepted edition available, ZZ falls back to the accepted edition
    // with reason double_people_same_seat:ZZ, and logs never expose person names.
    expect(second.status).toBe('published');
    if (second.status !== 'published' || second.fullVersion === null) {
      throw new Error('expected fallback publish');
    }
    const nextManifest = await bucket.getJson(
      bucketKeys.bundleFile(second.fullVersion, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(nextManifest?.checks).toContainEqual(
      expect.objectContaining({
        name: 'state_fallback:ZZ',
        passed: true,
        detail: expect.stringContaining('reasons=double_people_same_seat:ZZ'),
      }),
    );
    const riseLine = lines.find((line) => line.parsed.event === 'bundle.double_people_rise');
    expect(riseLine).toBeDefined();
    expect(riseLine?.raw).not.toContain('Avery');
    expect(riseLine?.parsed).toMatchObject({
      state: 'ZZ',
      previous: 0,
      current: 1,
      offices: [singleSeat.slug],
    });
    // Fallen-back state ZZ must not emit a false 100% state_holder_drop_alarm with current: 0.
    expect(
      lines.some(
        (line) =>
          line.parsed.event === 'bundle.state_holder_drop_alarm' && line.parsed.state === 'ZZ',
      ),
    ).toBe(false);
    expect(nextManifest?.checks.some((c) => c.name === 'state_holder_drop_alarm:ZZ')).toBe(false);
  });
});
