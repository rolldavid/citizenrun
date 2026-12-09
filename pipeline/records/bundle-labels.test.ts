import { describe, expect, it } from 'vitest';
import { BLabelChangeSchema, MeasureLabelLabelValueSchema } from '@citizenrun/shared/kinds';
import type { LabelChangeRow } from '../disputes/records-types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  labelChanges,
  publishedLabelStates,
  readLabelsPublished,
  writeLabelsPublished,
} from './bundle-labels.ts';
import type { LabelValue, PublishedLabelState } from './bundle-labels.ts';
import { bundleContext } from './bundle-testing.ts';
import {
  FAMILY_PLAN,
  M1,
  M2,
  fixtureScopeRows,
  label,
  uid,
} from './__fixtures__/bundle/zz-world.ts';

const TODAY = '2026-12-09';

function value(change: Partial<LabelValue> = {}): LabelValue {
  return {
    issue_id: 'medicare-for-all',
    family: FAMILY_PLAN,
    yes_means: 'advances',
    clean: 'clean',
    status: 'audited',
    ...change,
  };
}

function state(
  key: string,
  change: { internal?: Partial<LabelValue>; published?: Partial<LabelValue>; rubric?: string } = {},
): PublishedLabelState {
  const [versionKey = ''] = key.split('|');
  const internal = value(change.internal);
  return {
    label_key: key,
    measure_key: versionKey.split('@')[0] ?? '',
    version_key: versionKey,
    rubric_version: change.rubric ?? '2026.1',
    internal,
    published: change.published === undefined ? internal : { ...internal, ...change.published },
  };
}

function map(...states: PublishedLabelState[]): Map<string, PublishedLabelState> {
  return new Map(states.map((s) => [s.label_key, s]));
}

function rows(
  previous: Map<string, PublishedLabelState>,
  next: Map<string, PublishedLabelState>,
  opts: {
    causes?: Map<string, { reason: LabelChangeRow['reason']; reportId: string | null }>;
    carried?: LabelChangeRow[];
    audited?: Set<string>;
  } = {},
): LabelChangeRow[] {
  return labelChanges(
    previous,
    next,
    opts.causes ?? new Map(),
    opts.carried ?? [],
    TODAY,
    opts.audited,
  );
}

describe('labelChanges', () => {
  it('a cause from an override wins over a rubric version change', () => {
    const before = map(state(label.L1));
    const after = map(state(label.L1, { internal: { yes_means: 'reverses' }, rubric: '2026.2' }));
    const causes = new Map([[label.L1, { reason: 'dispute_upheld' as const, reportId: uid(7) }]]);
    const [row] = rows(before, after, { causes });
    expect(row).toEqual(
      expect.objectContaining({ reason: 'dispute_upheld', report_id: uid(7), measure_key: M1 }),
    );
    expect(rows(before, after)[0]?.reason).toBe('rubric_edit');
  });

  it('n continues after a carried row of the same measure and day; another measure starts at 1', () => {
    const carried = BLabelChangeSchema.parse({
      source_key: `measure_label|${M1}|${TODAY}|2`,
      subject_type: 'measure_label',
      subject_key: M1,
      measure_key: M1,
      entity_key: null,
      issue_id: 'medicare-for-all',
      old_value: value(),
      new_value: value({ status: 'withdrawn' }),
      reason: 'source_correction',
      report_id: null,
      changed_on: TODAY,
    });
    const before = map(state(label.L1), state(label.L2));
    const after = map(
      state(label.L1, { internal: { clean: 'mixed' } }),
      state(label.L2, { internal: { status: 'withdrawn' } }),
    );
    const out = rows(before, after, { carried: [carried] });
    expect(out.map((row) => row.source_key)).toEqual([
      `measure_label|${M1}|${TODAY}|2`,
      `measure_label|${M1}|${TODAY}|3`,
      `measure_label|${M2}|${TODAY}|1`,
    ]);
    expect(out[0]).toBe(carried);
  });

  it('a gone label with a sibling on a new version is new_text_version; without one it is source_correction', () => {
    const before = map(state(label.L1));
    const sibling = `${M1}@eh|medicare-for-all|${FAMILY_PLAN}`;
    const [row] = rows(before, map(state(sibling)));
    expect(row).toEqual(expect.objectContaining({ reason: 'new_text_version', new_value: null }));
    expect(rows(before, map())[0]?.reason).toBe('source_correction');
  });

  it('a demotion or an error verdict is owner_review', () => {
    const before = map(state(label.L1));
    expect(rows(before, map(state(label.L1, { internal: { status: 'tagged' } })))[0]?.reason).toBe(
      'owner_review',
    );
    const changed = map(state(label.L1, { internal: { clean: 'mixed' } }));
    expect(rows(before, changed, { audited: new Set([label.L1]) })[0]?.reason).toBe('owner_review');
  });

  it('no row for a promotion alone, for equal published values, or for a new label', () => {
    expect(
      rows(
        map(state(label.L1, { internal: { status: 'tagged' } })),
        map(state(label.L1, { internal: { status: 'audited' } })),
      ),
    ).toEqual([]);
    // The direction changed below `directed`: both bundles published it as null.
    expect(
      rows(
        map(state(label.L1, { published: { yes_means: null } })),
        map(
          state(label.L1, { internal: { yes_means: 'reverses' }, published: { yes_means: null } }),
        ),
      ),
    ).toEqual([]);
    expect(rows(map(), map(state(label.L1)))).toEqual([]);
  });

  it('old and new values are the published forms and parse with MeasureLabelLabelValueSchema', () => {
    const before = map(state(label.L1, { published: { yes_means: null } }));
    const after = map(
      state(label.L1, { internal: { status: 'withdrawn' }, published: { yes_means: null } }),
    );
    const [row] = rows(before, after);
    expect(MeasureLabelLabelValueSchema.parse(row?.old_value)).toEqual(value({ yes_means: null }));
    expect(MeasureLabelLabelValueSchema.parse(row?.new_value)).toEqual(
      value({ yes_means: null, status: 'withdrawn' }),
    );
  });
});

describe('the published label state', () => {
  it('holds each label before and after visibility, and round-trips through the bucket', async () => {
    const labels = fixtureScopeRows().US.measure_labels;
    const published = labels.map((row) =>
      row.source_key === label.L6 ? { ...row, yes_means: null } : row,
    );
    const states = publishedLabelStates(labels, published);
    expect(states.get(label.L6)?.internal.yes_means).toBe('advances');
    expect(states.get(label.L6)?.published.yes_means).toBeNull();
    const bucket = createMemoryBucket();
    const ctx = bundleContext(bucket);
    expect((await readLabelsPublished(ctx)).size).toBe(0);
    await writeLabelsPublished(ctx, states);
    expect(await readLabelsPublished(ctx)).toEqual(states);
  });
});
