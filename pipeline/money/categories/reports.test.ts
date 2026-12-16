// PIPE-money-categories, the run reports (D-946, D-944): counts of texts, cents and shares only.
// The fixture home's partials carry bounds under five and its private queue and review sample carry
// individuals' marker texts; no report may hold either.
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  BUILD_MARKERS,
  categoriesContext,
  categoriesOutput,
  writeBuildWorld,
} from './__fixtures__/build/zz-build.fixtures.ts';
import { CATEGORY_OUTPUT, runCategoriesBuild } from './build.ts';
import {
  AgreementQueueSchema,
  CATEGORY_REPORT_FILES,
  ModelReportSchema,
  SplitReportSchema,
  UnknownReportSchema,
  modelReport,
  splitEntry,
  unknownReport,
  writeBulkReport,
} from './reports.ts';

/** Every key of a JSON value, at any depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
  }
  return [];
}

describe('the reports of the build', () => {
  it('no report holds a contributor count or a text below five', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket, { itemised: 200_000 });
    await writeBulkReport(bucket, {
      version: 1,
      cycle: 2026,
      edition: '2026-12-14',
      streamed_at: '2026-12-14T07:00:00.000Z',
      kept_rows: 9,
      kept_cents: 190_000,
      unknown_rows: 1,
      unknown_cents: 100,
      excluded_rows: 2,
    });
    const { ctx } = categoriesContext(bucket);
    const outcome = await runCategoriesBuild(ctx);
    expect(outcome.exitCode).toBe(0);
    const names = [...Object.values(CATEGORY_REPORT_FILES), CATEGORY_OUTPUT.split];
    for (const name of names) {
      const text = await categoriesOutput(bucket, name);
      expect(text, name).not.toBeNull();
      for (const marker of BUILD_MARKERS) expect(text, name).not.toContain(marker);
      const keys = keysOf(JSON.parse(text ?? 'null'));
      expect(
        keys.filter((key) => /contributor|bound|^name$|^text$/i.test(key)),
        name,
      ).toEqual([]);
    }
    const split = SplitReportSchema.parse(
      JSON.parse((await categoriesOutput(bucket, CATEGORY_REPORT_FILES.split)) ?? ''),
    );
    expect(split.entries.find((entry) => entry.givers === 'individuals')).toMatchObject({
      scope: 'federal',
      cycle: 2026,
      base_cents: 190_000,
      methods_cents: {
        rule: 143_000,
        model: 40_000,
        review: 0,
        filed_code: 0,
        not_classified: 7_000,
      },
      kinds_cents: { industry: 180_000, interest_group: 0, status: 3_000, not_classified: 7_000 },
    });
    const agreement = AgreementQueueSchema.parse(
      JSON.parse((await categoriesOutput(bucket, CATEGORY_REPORT_FILES.agreement)) ?? ''),
    );
    // 190,000 against 200,000 is a 5% gap: the conflict is queued with both figures.
    expect(agreement.conflicts).toMatchObject([
      { base_cents: 190_000, second_source_cents: 200_000, difference_bp: 500 },
    ]);
    const model = ModelReportSchema.parse(
      JSON.parse((await categoriesOutput(bucket, CATEGORY_REPORT_FILES.model)) ?? ''),
    );
    expect(model.queue).toMatchObject({ texts: 1, waiting: 1, submitted: 0 });
    const unknown = UnknownReportSchema.parse(
      JSON.parse((await categoriesOutput(bucket, CATEGORY_REPORT_FILES.unknown)) ?? ''),
    );
    expect(unknown.cycles).toEqual([
      {
        cycle: 2026,
        edition: '2026-12-14',
        unknown_rows: 1,
        unknown_cents: 100,
        unknown_bp: 5,
        kept_rows: 9,
        kept_cents: 190_000,
      },
    ]);
  });
});

describe('the report builders', () => {
  it('splitEntry gives shares of the base and clamps a negative part at zero', () => {
    const entry = splitEntry({
      scope: 'federal',
      cycle: 2026,
      givers: 'committees',
      methods: { rule: 0, model: 0, review: 1_000, filed_code: 3_000, not_classified: -50 },
      kinds: { industry: 1_000, interest_group: 3_000, status: 0, not_classified: -50 },
    });
    expect(entry.base_cents).toBe(4_000);
    expect(entry.methods_bp).toEqual({
      rule: 0,
      model: 0,
      review: 2_500,
      filed_code: 7_500,
      not_classified: 0,
    });
    expect(entry.kinds_bp.interest_group).toBe(7_500);
  });

  it('modelReport counts texts by state and version, never a text', () => {
    const entry = (code: string, field: 'employer' | 'organisation', version = '2026-12') => ({
      hash: code.padEnd(64, '0').replace(/[^0-9a-f]/g, '0'),
      field,
      code,
      quote_start: null,
      quote_end: null,
      model: null,
      scheme_version: version,
      prompt_version: 'donor-category-v1',
      decided_on: '2026-12-14',
    });
    const report = modelReport({
      schemeVersion: '2026-12',
      promptVersion: 'donor-category-v1',
      queue: [
        {
          hash: 'b'.repeat(64),
          field: 'occupation',
          text: 'FIXTURE OCCUPATION 1',
          cents: 10,
          scheme_version: '2026-12',
          prompt_version: 'donor-category-v1',
          attempt: 2,
          batch_id: 'msgbatch_fixture1',
          enqueued_on: '2026-12-14',
        },
      ],
      cache: [
        entry('naics-52', 'employer'),
        entry('none', 'employer'),
        entry('ungrounded', 'organisation'),
        entry('naics-52', 'employer', '2025-01'),
      ],
    });
    expect(report.queue).toEqual({
      texts: 1,
      waiting: 0,
      submitted: 1,
      retrying: 1,
      by_field: { employer: 0, occupation: 1, organisation: 0 },
    });
    expect(report.cache).toEqual({
      texts: 3,
      grounded: 1,
      none: 1,
      ungrounded: 1,
      by_field: { employer: 2, occupation: 0, organisation: 1 },
      other_versions: 1,
    });
    expect(JSON.stringify(report)).not.toContain('FIXTURE OCCUPATION');
  });

  it('unknownReport lists each cycle with its unknown share', () => {
    expect(
      unknownReport([
        {
          version: 1,
          cycle: 2026,
          edition: '2026-12-14',
          streamed_at: '2026-12-14T07:00:00.000Z',
          kept_rows: 10,
          kept_cents: 9_990,
          unknown_rows: 1,
          unknown_cents: 10,
          excluded_rows: 0,
        },
      ]).cycles,
    ).toEqual([
      {
        cycle: 2026,
        edition: '2026-12-14',
        unknown_rows: 1,
        unknown_cents: 10,
        unknown_bp: 10,
        kept_rows: 10,
        kept_cents: 9_990,
      },
    ]);
  });
});
