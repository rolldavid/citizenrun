import { gzipSync } from 'node:zlib';
import { cycleOf, inCycle } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BElectionSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BResultSchema,
} from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ZZ_BLOCKS } from '../__fixtures__/s04/zz-blocks.ts';
import { ZZ_KNOWN_REFS } from '../__fixtures__/s04/zz-known-refs.ts';
import { zzTemplateOutput } from '../__fixtures__/s04/zz-template-output.ts';
import { ZZ_PL_URL, zzStage1 } from '../__fixtures__/s04/zz-units.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readConflicts } from '../lib/conflicts.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NO_FETCHER, readStageMeta, runStage } from '../lib/runner.ts';
import { PayRegisterRowSchema } from '../pay/schema.ts';
import type { StageId, StageModule, StageResult } from '../lib/runner.ts';
import { writeDatasetRows } from '../sources/dataset.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { ZZ_RULES } from '../templates/__fixtures__/zz-rules.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { InventoryRowSchema } from './contests/inventory.ts';
import type { InventoryRow } from './contests/inventory.ts';
import { S04_FILES, makeS04Expand } from './s04-expand.ts';
import { OfficeRefRowSchema } from './shared/office-ref.ts';
import { loadStageRows } from './shared/stage-io.ts';

const NOW = new Date('2026-11-16T12:00:00.000Z');
const DATASET_ENTRY = { downloaded_on: '2026-11-01', source_url: ZZ_PL_URL };

function context(bucket: DataBucket) {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: testRunId() });
}

/** A stage module that writes the given rows as its output for ZZ. */
function writer(
  id: StageId,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
  datasets: StageResult['datasets'] = {},
): StageModule {
  return {
    id,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const written: StageResult['files'][number][] = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets };
    },
  };
}

async function seed(bucket: DataBucket): Promise<void> {
  const ctx = context(bucket);
  const stage1 = zzStage1();
  const datasets = {
    'census-gus': { edition: '2026', ...DATASET_ENTRY },
    pl94171: { edition: '2020', ...DATASET_ENTRY },
  };
  for (const module of [
    writer(
      's01-base',
      {
        jurisdictions: stage1.jurisdictions,
        districts: stage1.districts,
        district_fallbacks: stage1.fallbacks,
        geometry: stage1.geometry,
      },
      datasets,
    ),
    writer('s02-known', { office_refs: ZZ_KNOWN_REFS }),
    writer('s03-templates', { template: [await zzTemplateOutput()] }),
  ]) {
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
  }
  await writeDatasetRows(
    ctx,
    { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
    stage1.listing,
  );
  await writeDatasetRows(
    ctx,
    { dataset: 'pl94171', edition: '2020', file: 'blocks-ZZ.ndjson.gz' },
    ZZ_BLOCKS,
  );
}

const expand = makeS04Expand({ rulesFor: (state) => (state === 'ZZ' ? ZZ_RULES : null) });

async function rows<T>(
  bucket: DataBucket,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  return (await loadStageRows(context(bucket), 's04-expand', 'ZZ', name, schema)) ?? [];
}

/** A fixture certified regular general result of `office`, with one winner. */
function zzResult(
  office: string,
  date: string,
  url: string,
  extra: Partial<BResult> = {},
): BResult {
  return BResultSchema.parse({
    source_key: `${office}|${date}|general|`,
    office_key: office,
    election_key: null,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'odd_year_general',
    total_votes: 3000,
    winner_votes: 1800,
    margin_votes: 600,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates: [
      { name: 'Fixture Winner', party: null, votes: 1800, winner: true },
      { name: 'Fixture Runner', party: null, votes: 1200, winner: false },
    ],
    certified: true,
    source_url: url,
    checked_at: '2026-11-10T00:00:00.000Z',
    ...extra,
  });
}

/** A contest inventory giving Fixture City a mayor, which its template does not (step 3a). */
async function writeMayorInventory(bucket: DataBucket): Promise<void> {
  const inventory = [
    InventoryRowSchema.parse({
      key: 'ZZ|census:990002|mayor|all',
      state: 'ZZ',
      jurisdiction_key: 'census:990002',
      office_type_id: 'mayor',
      label: null,
      title: 'Fixture City Mayor',
      body_text: 'FIXTURE CITY MAYOR',
      magnitudes: [1],
      special_only: false,
      contests: [
        {
          source: 'medsl',
          election_date: '2025-11-04',
          kind: 'general',
          office_text: 'FIXTURE CITY MAYOR',
          district_text: null,
          source_url: 'https://example.test/zz/medsl-2025',
        },
      ],
      first_seen: '2025-11-04',
      last_seen: '2025-11-04',
    }),
  ];
  const result = await runStage(writer('s03-contests', { inventory }), context(bucket), ['ZZ'], {
    dryRun: false,
  });
  expect(result.exitCode).toBe(0);
}

beforeEach(async () => {
  await resetStorage();
});

describe('stage 4', () => {
  it('omits the history file when no pay register output exists', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    expect(await expand.states(context(bucket))).toEqual(['ZZ']);
    const result = await runStage(expand, context(bucket), ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    const meta = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(meta?.files.map((f) => f.name).sort()).toEqual(
      Object.values(S04_FILES)
        .filter((file) => file !== S04_FILES.officePayYears)
        .sort(),
    );
    expect(meta?.datasets).toEqual({ pl94171: { edition: '2020', ...DATASET_ENTRY } });

    const offices = await rows(bucket, S04_FILES.offices, BOfficeSchema);
    const districts = await rows(bucket, S04_FILES.districts, BDistrictSchema);
    const fallbacks = await rows(bucket, S04_FILES.districtFallbacks, BDistrictFallbackSchema);
    const geometry = await rows(bucket, S04_FILES.geometry, BGeometrySchema);
    const refs = await rows(bucket, S04_FILES.officeRefs, OfficeRefRowSchema);
    expect(offices).toHaveLength(19);
    expect(refs.map((r) => r.slug)).toEqual(offices.map((o) => o.slug));
    expect(await rows(bucket, S04_FILES.jurisdictions, BJurisdictionSchema)).toHaveLength(6);
    // The ZZ template's sheriffs, statewide officers, elected trial judges, council districts and
    // fire board have terms longer than their schedule's cycle and no stagger group: no election
    // (D-923). The associate judge's two retention elections are its two-year term's, and
    // zz-state-senator-district-1 also schedules its next election cycle beyond the window.
    expect((await rows(bucket, S04_FILES.elections, BElectionSchema)).length).toBe(35);
    expect((await rows(bucket, S04_FILES.officePowers, BOfficePowerSchema)).length).toBeGreaterThan(
      0,
    );

    const known = new Set([...zzStage1().districts, ...districts].map((d) => d.source_key));
    for (const key of [
      ...offices.map((o) => o.district_key),
      ...fallbacks.flatMap((f) => [f.district_key, f.via_district_key]),
    ]) {
      expect(known.has(key)).toBe(true);
    }
    for (const d of districts) {
      expect(geometry.find((g) => g.source_key === d.source_key)?.geom_hash).toBe(d.geom_hash);
    }
    const union = districts.find((d) => d.source_key === 'county_union:ZZ:east');
    expect([union?.population, union?.population_18]).toEqual([350, 265]);
    const check = meta?.checks.find((c) => c.name === 'expand');
    expect(check?.detail).toContain('union_population_unknown=0');
    expect(check?.detail).toContain('unit_without_district=0');
    expect(check?.detail).toContain('election_years_unknown=9');
    expect(meta?.checks.filter((c) => !c.passed)).toEqual([]);

    // Without the block table the union's population is not known yet.
    await bucket.delete([bucketKeys.dataset('pl94171', '2020', 'blocks-ZZ.ndjson.gz')]);
    expect((await runStage(expand, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const again = (await rows(bucket, S04_FILES.districts, BDistrictSchema)).find(
      (d) => d.source_key === 'county_union:ZZ:east',
    );
    expect([again?.population, again?.population_18]).toEqual([null, null]);
    const second = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(second?.checks.find((c) => c.name === 'expand')?.detail).toContain(
      'union_population_unknown=1',
    );
    expect(second?.datasets).toEqual({});
  });

  it('a slug the registry holds for another identity fails the state and keeps its last output', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    expect((await runStage(expand, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const before = await readStageMeta(bucket, 's04-expand', 'ZZ');
    const registry = {
      'census:990001|sheriff|tiger:county:99001': 'zz-fixture-county-sheriff',
      'census:990099|sheriff|tiger:county:99099': 'zz-fixture-county-sheriff',
    };
    await bucket.putBytes(
      bucketKeys.slugs('offices'),
      new Uint8Array(gzipSync(JSON.stringify(registry))),
      'application/gzip',
    );
    const failed = await runStage(expand, context(bucket), ['ZZ'], { dryRun: false });
    expect(failed.exitCode).toBe(1);
    expect(failed.summaries[0]?.failedChecks).toEqual(['slug_unique']);
    expect((await readStageMeta(bucket, 's04-expand', 'ZZ'))?.run_id).toBe(before?.run_id);
  });

  it('inventory offices reach stage 4 output and replace placeholders', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    // Without an inventory nothing changes and the absence is counted.
    expect((await runStage(expand, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const before = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(before?.checks.find((c) => c.name === 'inventory')?.detail).toBe(
      'inventory_offices=0 placeholder_replaced=0 inventory_absent=1 inventory_unit_missing=0',
    );
    expect((await rows(bucket, S04_FILES.offices, BOfficeSchema)).length).toBe(19);

    const contest = (office: string, url: string) => ({
      source: 'medsl',
      election_date: '2024-11-05',
      kind: 'general' as const,
      office_text: office,
      district_text: null,
      source_url: url,
    });
    const row = (
      unit: string,
      type: string,
      label: string | null,
      title: string,
      office: string,
    ): InventoryRow =>
      InventoryRowSchema.parse({
        key: `ZZ|${unit}|${type}|${label === null ? 'all' : label}`,
        state: 'ZZ',
        jurisdiction_key: unit,
        office_type_id: type,
        label: label === null ? null : label.toUpperCase().replace('-', ' '),
        title,
        body_text: office,
        magnitudes: [1],
        special_only: false,
        contests: [contest(office, 'https://example.test/zz/medsl-2024')],
        first_seen: '2024-11-05',
        last_seen: '2024-11-05',
      });
    const inventory = [
      // The library district's step 3 placeholder is replaced.
      row(
        'census:990004',
        'special-district-other',
        null,
        'Fixture Library District Board of Trustees',
        'FIXTURE LIBRARY DISTRICT TRUSTEE',
      ),
      // Fixture City has no mayor in the template: added beside its council.
      row('census:990002', 'mayor', null, 'Fixture City Mayor', 'FIXTURE CITY MAYOR'),
      // Its council is the template's: no second council.
      row(
        'census:990002',
        'city-council',
        'ward-2',
        'Fixture City City Council, Ward 2',
        'FIXTURE CITY COUNCIL',
      ),
    ];
    expect(
      (
        await runStage(writer('s03-contests', { inventory }), context(bucket), ['ZZ'], {
          dryRun: false,
        })
      ).exitCode,
    ).toBe(0);

    expect((await runStage(expand, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(meta?.checks.find((c) => c.name === 'inventory')?.detail).toBe(
      'inventory_offices=2 placeholder_replaced=1 inventory_absent=0 inventory_unit_missing=0',
    );
    expect(meta?.checks.filter((c) => !c.passed)).toEqual([]);
    expect(meta?.checks.find((c) => c.name === 'expand')?.detail).toContain('offices=20');

    const offices = await rows(bucket, S04_FILES.offices, BOfficeSchema);
    const refs = await rows(bucket, S04_FILES.officeRefs, OfficeRefRowSchema);
    expect(offices).toHaveLength(20);
    expect(refs.map((r) => r.slug)).toEqual([...offices.map((o) => o.slug)].sort());
    expect(offices.some((o) => o.slug === 'zz-fixture-library-district')).toBe(false);
    expect(offices.filter((o) => o.placeholder)).toEqual([]);
    const made = offices.filter((o) =>
      refs.find((r) => r.slug === o.slug)?.identity.startsWith('contest:'),
    );
    expect(made.map((o) => [o.slug, o.office_type_id, o.district_key, o.placeholder])).toEqual([
      ['zz-fixture-city-mayor', 'mayor', 'tiger:place:9900100', false],
      [
        'zz-fixture-library-district-board-of-trustees',
        'special-district-other',
        'county_approx:census:990004',
        false,
      ],
    ]);
    expect(
      offices.filter(
        (o) => o.jurisdiction_key === 'census:990002' && o.office_type_id === 'city-council',
      ),
    ).toHaveLength(3);
    const elections = await rows(bucket, S04_FILES.elections, BElectionSchema);
    expect(elections.filter((e) => made.some((o) => o.slug === e.office_key))).toEqual([]);
  });

  it('a pay conflict is written to the conflicts file and counted', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    const ctx = context(bucket);
    // A register that disagrees with the template's grounded sheriff salary of 80,000 dollars.
    const register = PayRegisterRowSchema.parse({
      register: 'zz-register',
      year: 2025,
      jurisdiction_key: 'census:990001',
      office_type_id: 'sheriff',
      title_contains: null,
      position: 'Sheriff',
      rows_reported: 2,
      pay: { kind: 'salary', amount_cents: 9_000_000, period: 'year' },
      benefits: null,
      source_url: 'https://example.test/zz/register/2025.csv',
      quote: 'Sheriff, 2025: $90,000 reported',
      checked_at: '2026-11-15T00:00:00.000Z',
    });
    const earlier = {
      ...register,
      year: 2024,
      pay: { kind: 'salary', amount_cents: 700_000, period: 'month' },
      source_url: 'https://example.test/zz/register/2024.csv',
      quote: 'Sheriff, 2024: rate $7,000 per month',
    };
    await runStage(
      writer('s03-pay', { register_pay: [register, earlier], statute_pay: [] }),
      ctx,
      ['ZZ'],
      {
        dryRun: false,
      },
    );
    expect((await runStage(expand, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const sheriff = (await rows(bucket, S04_FILES.offices, BOfficeSchema)).find(
      (office) => office.slug === 'zz-fixture-county-sheriff',
    );
    expect(await rows(bucket, S04_FILES.officePayYears, BOfficePayYearSchema)).toEqual([
      {
        source_key: 'zz-fixture-county-sheriff|2024|month',
        office_key: sheriff?.slug,
        year: 2024,
        period: 'month',
        amount_cents: 700_000,
        basis: 'register',
        source_url: earlier.source_url,
        quote: earlier.quote,
        checked_at: earlier.checked_at,
      },
      expect.objectContaining({
        source_key: 'zz-fixture-county-sheriff|2025|year',
        amount_cents: 9_000_000,
      }),
    ]);
    // The register (a dataset, rank 7) keeps its value at Medium; the template's is the conflict.
    expect(sheriff?.pay_amount_cents).toBe(9_000_000);
    expect(sheriff?.field_meta['pay_amount_cents']?.confidence).toBe('medium');
    expect(sheriff?.field_meta['pay_amount_cents']?.conflict).toEqual([
      expect.objectContaining({
        value: '{"annual_cents":8000000,"kind":"salary"}',
        source_url: 'https://example.test/zz/code',
      }),
    ]);
    // The second county's sheriff has no register row and keeps the template's pay.
    const other = (await rows(bucket, S04_FILES.offices, BOfficeSchema)).find(
      (office) => office.slug === 'zz-fixture-second-county-sheriff',
    );
    expect(other?.pay_amount_cents).toBe(8_000_000);

    const meta = await readStageMeta(bucket, 's04-expand', 'ZZ');
    const detail = meta?.checks.find((c) => c.name === 'pay')?.detail ?? '';
    expect(detail).toContain('pay_conflict=1');
    expect(detail).toContain('pay_from_register=1');
    const refused = Number(/conflict_rows_refused=(\d+)/.exec(detail)?.[1] ?? 'NaN');
    // The file is replaced on every run; a row the conflicts schema refuses is counted instead,
    // and its disagreement stays in the field's proof above.
    const written = await readConflicts(ctx, 'ZZ');
    expect(written.length + refused).toBe(1);
    for (const row of written) {
      expect(row).toMatchObject({
        stage: 's04-expand',
        table: 'offices',
        row_key: 'zz-fixture-county-sheriff',
        field: 'pay_amount_cents',
        chosen: { value: '9000000' },
      });
    }
    // A file is written only when it has rows to hold or an earlier file to replace.
    expect((await bucket.head(bucketKeys.conflictsReport('s04-expand', 'ZZ'))) !== null).toBe(
      written.length > 0,
    );
  });

  it("stage 4 reads stage 7's results and writes derived elections", async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    // ZZ_RULES with a D-923 branch: a key with a derived cycle is elected only in its years.
    const cycleRules: StateRules = {
      ...ZZ_RULES,
      contests(input) {
        const cycle = cycleOf(input.office, undefined);
        return cycle === undefined || inCycle(cycle, input.year) ? ZZ_RULES.contests(input) : [];
      },
    };
    const derivedExpand = makeS04Expand({
      rulesFor: (state) => (state === 'ZZ' ? cycleRules : null),
    });

    // Without stage 7's output every cycle is null and the absence is counted.
    expect(
      (await runStage(derivedExpand, context(bucket), ['ZZ'], { dryRun: false })).exitCode,
    ).toBe(0);
    const before = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(before?.checks.find((c) => c.name === 'derived_cycle')?.detail).toBe(
      'derived_cycle_offices=0 derived_elections=0 derived_cycle_date_unknown=0 results_absent=1',
    );
    expect((await rows(bucket, S04_FILES.elections, BElectionSchema)).length).toBe(35);
    const refsBefore = await rows(bucket, S04_FILES.officeRefs, OfficeRefRowSchema);
    expect(refsBefore.every((ref) => ref.derived_cycle === null)).toBe(true);

    // The mayor is an inventory office with no schedule (step 3a).
    await writeMayorInventory(bucket);
    const sheriffUrl = 'https://example.test/zz/results/2024-general';
    const mayorUrl = 'https://example.test/zz/results/2025-general';
    const results = [
      zzResult('zz-fixture-county-sheriff', '2024-11-05', sheriffUrl),
      // Not certified: the second sheriff's years stay unknown.
      zzResult('zz-fixture-second-county-sheriff', '2024-11-05', sheriffUrl, { certified: false }),
      zzResult('zz-fixture-city-mayor', '2021-11-02', mayorUrl),
      zzResult('zz-fixture-city-mayor', '2025-11-04', mayorUrl),
    ];
    expect(
      (
        await runStage(writer('s07-results', { results }), context(bucket), ['ZZ'], {
          dryRun: false,
        })
      ).exitCode,
    ).toBe(0);

    expect(
      (await runStage(derivedExpand, context(bucket), ['ZZ'], { dryRun: false })).exitCode,
    ).toBe(0);
    const meta = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(meta?.checks.filter((c) => !c.passed)).toEqual([]);
    expect(meta?.checks.find((c) => c.name === 'derived_cycle')?.detail).toBe(
      'derived_cycle_offices=2 derived_elections=4 derived_cycle_date_unknown=0 results_absent=0',
    );
    // The sheriff's years are now known; the second sheriff's are not.
    expect(meta?.checks.find((c) => c.name === 'expand')?.detail).toContain(
      'election_years_unknown=8',
    );

    const refs = await rows(bucket, S04_FILES.officeRefs, OfficeRefRowSchema);
    expect(refs.find((r) => r.slug === 'zz-fixture-county-sheriff')?.derived_cycle).toMatchObject({
      first: 2024,
      every: 4,
      result_key: 'zz-fixture-county-sheriff|2024-11-05|general|',
    });
    expect(refs.find((r) => r.slug === 'zz-fixture-city-mayor')?.derived_cycle).toMatchObject({
      first: 2025,
      every: 4,
      result_key: 'zz-fixture-city-mayor|2025-11-04|general|',
    });
    expect(
      refs.find((r) => r.slug === 'zz-fixture-second-county-sheriff')?.derived_cycle,
    ).toBeNull();

    const elections = await rows(bucket, S04_FILES.elections, BElectionSchema);
    expect(elections.length).toBe(39);
    const of = (slug: string) => elections.filter((e) => e.office_key === slug);
    expect(of('zz-fixture-county-sheriff').map((e) => e.source_key)).toEqual([
      'zz-fixture-county-sheriff|2028-05-02|primary|democratic',
      'zz-fixture-county-sheriff|2028-05-02|primary|republican',
      'zz-fixture-county-sheriff|2028-11-07|general|',
    ]);
    expect(of('zz-fixture-second-county-sheriff')).toEqual([]);
    const general = of('zz-fixture-county-sheriff')[2];
    expect(general?.field_meta['election_date']).toMatchObject({
      source_url: sheriffUrl,
      quote: null,
      confidence: 'low',
      rule_citation: 'ZZ Fixture Code 101',
      derived: { rule: 'result_cycle', inputs: ['zz-fixture-county-sheriff|2024-11-05|general|'] },
    });
    expect(
      of('zz-fixture-city-mayor').map((e) => [e.source_key, e.field_meta['election_date']]),
    ).toEqual([
      [
        'zz-fixture-city-mayor|2029-11-06|general|',
        {
          source_url: mayorUrl,
          quote: null,
          confidence: 'low',
          checked_at: '2026-11-10T00:00:00.000Z',
          derived: { rule: 'result_cycle', inputs: ['zz-fixture-city-mayor|2025-11-04|general|'] },
        },
      ],
    ]);
    // Every other election carries no derived mark.
    expect(
      elections.filter((e) => e.field_meta['election_date']?.derived !== undefined).length,
    ).toBe(4);
  });

  it("a board's held vote stays while another part, or none, decides its next vote", async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    const board = 'zz-fixture-fire-district-board-of-fire-commissioners';
    const url = 'https://example.test/zz/results/odd-general';
    const part = (date: string, winners: number) =>
      zzResult(board, date, url, {
        candidates: Array.from({ length: winners }, (_, i) => ({
          name: `Fixture Member ${String(i + 1)}`,
          party: null,
          votes: 900 - i,
          winner: true,
        })),
      });
    const generals = async (results: readonly BResult[]) => {
      for (const module of [writer('s07-results', { results }), expand]) {
        expect((await runStage(module, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(
          0,
        );
      }
      return (await rows(bucket, S04_FILES.elections, BElectionSchema))
        .filter((e) => e.office_key === board)
        .map((e) => [e.election_date, e.field_meta['election_date']?.derived?.inputs[0]]);
    };
    // Two of the three seats voted in 2021 and again on 2025-11-04, not certified yet.
    const held = ['2025-11-04', `${board}|2021-11-02|general|`];
    expect(await generals([part('2021-11-02', 2)])).toEqual([held]);
    expect(await generals([part('2021-11-02', 2), part('2023-11-07', 1)])).toEqual([
      held,
      ['2027-11-02', `${board}|2023-11-07|general|`],
    ]);
  });

  it('an office the contest inventory makes takes the pay join', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    const ctx = context(bucket);
    await writeMayorInventory(bucket);
    const register = PayRegisterRowSchema.parse({
      register: 'zz-register',
      year: 2025,
      jurisdiction_key: 'census:990002',
      office_type_id: 'mayor',
      title_contains: null,
      position: 'Mayor',
      rows_reported: 1,
      pay: { kind: 'salary', amount_cents: 1_200_000, period: 'year' },
      benefits: null,
      source_url: 'https://example.test/zz/register/2025.csv',
      quote: 'Mayor, 2025: $12,000 reported',
      checked_at: '2026-11-15T00:00:00.000Z',
    });
    await runStage(writer('s03-pay', { register_pay: [register], statute_pay: [] }), ctx, ['ZZ'], {
      dryRun: false,
    });
    expect((await runStage(expand, context(bucket), ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const mayor = (await rows(bucket, S04_FILES.offices, BOfficeSchema)).find(
      (office) => office.slug === 'zz-fixture-city-mayor',
    );
    expect(await rows(bucket, S04_FILES.officePayYears, BOfficePayYearSchema)).toEqual([
      expect.objectContaining({
        source_key: 'zz-fixture-city-mayor|2025|year',
        office_key: mayor?.slug,
        amount_cents: 1_200_000,
      }),
    ]);
    expect([mayor?.pay_kind, mayor?.pay_amount_cents, mayor?.pay_annual_cents]).toEqual([
      'salary',
      1_200_000,
      1_200_000,
    ]);
    expect(mayor?.field_meta['pay_amount_cents']?.source_url).toBe(
      'https://example.test/zz/register/2025.csv',
    );
    // The title's proof from the inventory stays.
    expect(mayor?.field_meta['title']?.source_url).toBe('https://example.test/zz/medsl-2025');
    const ref = (await rows(bucket, S04_FILES.officeRefs, OfficeRefRowSchema)).find(
      (r) => r.slug === 'zz-fixture-city-mayor',
    );
    expect(ref?.pay_annual_cents).toBe(1_200_000);
    const meta = await readStageMeta(bucket, 's04-expand', 'ZZ');
    expect(meta?.checks.find((c) => c.name === 'pay')?.detail).toContain('pay_from_register=1');
  });

  it('a state with no stage 1 output fails', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket);
    await runStage(writer('s03-templates', { template: [await zzTemplateOutput()] }), ctx, ['ZZ'], {
      dryRun: false,
    });
    const result = await runStage(expand, context(bucket), ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.errorClass).toBe('ExpandInputMissing');
  });
});
