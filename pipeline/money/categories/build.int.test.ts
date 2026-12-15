// PIPE-money-categories on the store (D-946): the fixture home's partials and `money-build` output
// give the expected breakdown rows, each parsed by the bundle row schema, through the runner's
// parts, final names and `_meta.json`.
import {
  BDonorCategorySchema,
  BMoneyCategoryBreakdownSchema,
  CategorySplitSchema,
} from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import { isPrivateKey } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { readStageMeta, readStageRows } from '../../lib/runner.ts';
import { getTestBucket, resetStorage, testRunId } from '../../testing/setup.ts';
import {
  BUILD_MARKERS,
  CAMPAIGN_A,
  CAMPAIGN_B,
  CHECKED,
  PERSON,
  categoriesContext,
  categoriesOutput,
  writeBuildWorld,
} from './__fixtures__/build/zz-build.fixtures.ts';
import {
  CATEGORIES_STAGE,
  CATEGORY_OUTPUT,
  candidatePageUrl,
  runCategoriesBuild,
} from './build.ts';
import { CATEGORY_REPORT_FILES } from './reports.ts';

let bucket: DataBucket;

beforeEach(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
});

async function rowsOf<T>(name: string, schema: { parse(value: unknown): T }): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, CATEGORIES_STAGE, 'US', name, schema as never)) {
    out.push(row as T);
  }
  return out;
}

describe('money-categories --build on the store', () => {
  it('partials and a fixture money-build output give the expected rows', async () => {
    await writeBuildWorld(bucket);
    const { ctx } = categoriesContext(bucket, testRunId());
    const outcome = await runCategoriesBuild(ctx);
    expect(outcome).toMatchObject({ exitCode: 0, changed: true });

    const meta = await readStageMeta(bucket, CATEGORIES_STAGE, 'US');
    expect(meta?.files.map((file) => file.name).sort()).toEqual(
      [...Object.values(CATEGORY_OUTPUT), ...Object.values(CATEGORY_REPORT_FILES)].sort(),
    );

    const rows = await rowsOf(CATEGORY_OUTPUT.breakdowns, BMoneyCategoryBreakdownSchema);
    const base = { scope: 'federal', cycle: 2026, scheme_version: '2026-12' };
    expect(rows).toEqual([
      {
        ...base,
        source_key: `cat|federal|2026|committee|fec:${CAMPAIGN_A}|individuals`,
        subject_kind: 'committee',
        person_key: null,
        entity_key: `fec:${CAMPAIGN_A}`,
        givers: 'individuals',
        withheld: null,
        base_cents: 110_000,
        // Retired rests on two contributors: it and the smallest published line are "smaller".
        lines: [{ code: 'naics-5411', cents: 60_000 }],
        smaller_cents: 43_000,
        smaller_includes_not_classified: false,
        not_classified_cents: 7_000,
        agreement: 'no_second_source',
        second_source_cents: null,
        source_url: `https://www.fec.gov/data/committee/${CAMPAIGN_A}/?cycle=2026`,
        checked_at: expect.any(String) as string,
      },
      {
        ...base,
        source_key: `cat|federal|2026|committee|fec:${CAMPAIGN_B}|individuals`,
        subject_kind: 'committee',
        person_key: null,
        entity_key: `fec:${CAMPAIGN_B}`,
        givers: 'individuals',
        withheld: 'few_contributors',
        base_cents: null,
        lines: [],
        smaller_cents: null,
        smaller_includes_not_classified: false,
        not_classified_cents: null,
        agreement: 'no_second_source',
        second_source_cents: null,
        source_url: `https://www.fec.gov/data/committee/${CAMPAIGN_B}/?cycle=2026`,
        checked_at: expect.any(String) as string,
      },
      {
        ...base,
        source_key: `cat|federal|2026|person|${PERSON}|committees`,
        subject_kind: 'person',
        person_key: PERSON,
        entity_key: null,
        givers: 'committees',
        withheld: null,
        base_cents: 370_000,
        lines: [
          { code: 'ig-party', cents: 300_000 },
          { code: 'ig-nonconnected', cents: 50_000 },
        ],
        smaller_cents: null,
        smaller_includes_not_classified: false,
        not_classified_cents: 20_000,
        agreement: 'no_second_source',
        second_source_cents: null,
        source_url: candidatePageUrl('H6ZZ01001', 2026),
        checked_at: CHECKED,
      },
      {
        ...base,
        source_key: `cat|federal|2026|person|${PERSON}|individuals`,
        subject_kind: 'person',
        person_key: PERSON,
        entity_key: null,
        givers: 'individuals',
        withheld: null,
        base_cents: 190_000,
        lines: [{ code: 'naics-5411', cents: 140_000 }],
        smaller_cents: 43_000,
        smaller_includes_not_classified: false,
        not_classified_cents: 7_000,
        agreement: 'agrees',
        second_source_cents: 190_000,
        source_url: candidatePageUrl('H6ZZ01001', 2026),
        checked_at: expect.any(String) as string,
      },
    ]);

    const files = await loadCategoryFiles();
    const categories = await rowsOf(CATEGORY_OUTPUT.categories, BDonorCategorySchema);
    expect(categories.map((row) => row.code)).toEqual(
      [...files.scheme.categories].sort((a, b) => a.sort - b.sort).map((c) => c.code),
    );
    const split = CategorySplitSchema.parse(
      JSON.parse((await categoriesOutput(bucket, CATEGORY_OUTPUT.split)) ?? 'null'),
    );
    expect(split.map((entry) => entry.givers)).toEqual(['individuals', 'committees']);

    // Nothing under the stage output names an individual, and no output is private.
    for (const name of [
      ...Object.values(CATEGORY_OUTPUT),
      ...Object.values(CATEGORY_REPORT_FILES),
    ]) {
      const text = (await categoriesOutput(bucket, name)) ?? '';
      for (const marker of BUILD_MARKERS) expect(text, name).not.toContain(marker);
    }
    expect(meta?.files.every((file) => !isPrivateKey(file.name))).toBe(true);

    // The same content again: unchanged.
    const again = categoriesContext(bucket, testRunId());
    expect(await runCategoriesBuild(again.ctx)).toMatchObject({ exitCode: 0, changed: false });
  });
});
