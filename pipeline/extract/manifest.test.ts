// The label manifest's `subject` (PIPE-ai-label 5.3 for an executive document): what a label pass
// reads, a measure version by default or an executive order's text keyed by its action key.
import { describe, expect, it } from 'vitest';
import { labelEntry } from '../records/label-queue.fixtures.ts';
import { customIdForLabel } from '../records/label-queue.ts';
import {
  LabelManifestSchema,
  ManifestSchema,
  MinutesManifestSchema,
  labelItemSubject,
  labelSubjectOf,
} from './manifest.ts';

const ORDER_KEY = 'exec:US:executive_order:14999';
const CREATED_AT = '2026-12-01T12:00:00.000Z';

function manifestWith(fields: Readonly<Record<string, unknown>>) {
  const entry = labelEntry('label_a', 'a'.repeat(64));
  return LabelManifestSchema.safeParse({
    run_id: 'run-1-labels',
    created_at: CREATED_AT,
    purpose: 'labels',
    model: 'claude-haiku-5-5',
    prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
    cache: false,
    vocabulary: { issues: [], families: [], countries: [], rubric_versions: {} },
    batch_id: null,
    items: [
      {
        custom_id: customIdForLabel(entry),
        kind: 'label_a',
        text_sha256: entry.text_sha256,
        version_key: entry.version_key,
        body: entry.body,
        items: null,
        attempt: 1,
        basis: 'whole',
        entry,
        reserved_micro_usd: 1,
        ...fields,
      },
    ],
  });
}

describe('the label manifest subject', () => {
  it('a measure version by default, read from an item written without the field', () => {
    const parsed = manifestWith({});
    expect(parsed.success).toBe(true);
    const item = parsed.data?.items[0];
    expect(item?.subject).toBeUndefined();
    expect(item === undefined ? null : labelItemSubject(item)).toBe('measure_version');
  });

  it("an executive document is a label pass keyed by its order's action key", () => {
    const parsed = manifestWith({
      subject: 'executive_document',
      version_key: ORDER_KEY,
      body: null,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.items[0]?.subject).toBe('executive_document');
    expect(
      manifestWith({
        subject: 'executive_document',
        version_key: ORDER_KEY,
        kind: 'label_b',
        custom_id: `L${'a'.repeat(40)}B`,
      }).success,
    ).toBe(true);
  });

  it('a subject that contradicts the version key or the kind is refused', () => {
    expect(manifestWith({ subject: 'measure_version' }).success).toBe(true);
    expect(manifestWith({ subject: 'executive_document' }).success).toBe(false);
    expect(manifestWith({ subject: 'measure_version', version_key: ORDER_KEY }).success).toBe(
      false,
    );
    expect(
      manifestWith({
        subject: 'executive_document',
        version_key: ORDER_KEY,
        kind: 'tag_only',
        custom_id: `T${'a'.repeat(40)}`,
      }).success,
    ).toBe(false);
    expect(manifestWith({ subject: 'a_person' }).success).toBe(false);
  });

  it('only an executive order is a document; other executive actions are not', () => {
    expect(labelSubjectOf({ version_key: ORDER_KEY })).toBe('executive_document');
    expect(labelSubjectOf({ version_key: 'exec:US:bill_signed:congress:119:hr:9001' })).toBe(
      'measure_version',
    );
    expect(labelSubjectOf({ version_key: 'us-house:fixture-version:ih' })).toBe('measure_version');
    expect(labelSubjectOf({ version_key: null })).toBe('measure_version');
  });
});

describe('the minutes manifest', () => {
  const SHA = 'a'.repeat(64);

  function minutesManifest(itemFields: Readonly<Record<string, unknown>> = {}) {
    const entry = labelEntry('minutes_b', SHA);
    return {
      run_id: 'run-1-minutes',
      created_at: CREATED_AT,
      purpose: 'minutes',
      model: 'claude-haiku-5-5',
      prompt_versions: { A: 'minutes-a-v1', B: 'minutes-b-v1' },
      batch_id: null,
      items: [
        {
          custom_id: customIdForLabel(entry),
          kind: 'minutes_b',
          text_sha256: SHA,
          body: entry.body,
          attempt: 1,
          entry,
          reserved_micro_usd: 800,
          ...itemFields,
        },
      ],
    };
  }

  it('a minutes pass is an item of a minutes manifest, never of a label manifest', () => {
    expect(MinutesManifestSchema.safeParse(minutesManifest()).success).toBe(true);
    expect(ManifestSchema.parse(minutesManifest()).purpose).toBe('minutes');
    // The label manifest's items take the label kinds only.
    const entry = labelEntry('minutes_a', SHA);
    expect(
      manifestWith({ kind: 'minutes_a', custom_id: customIdForLabel(entry), entry }).success,
    ).toBe(false);
  });

  it('the custom id, the kind and the queue entry agree', () => {
    expect(
      MinutesManifestSchema.safeParse(minutesManifest({ custom_id: `M${'a'.repeat(40)}A` }))
        .success,
    ).toBe(false);
    expect(
      MinutesManifestSchema.safeParse(minutesManifest({ entry: labelEntry('minutes_a', SHA) }))
        .success,
    ).toBe(false);
    expect(MinutesManifestSchema.safeParse(minutesManifest({ attempt: 2 })).success).toBe(false);
    expect(
      MinutesManifestSchema.safeParse({
        ...minutesManifest(),
        prompt_versions: { A: 'minutes-a-v1', B: 'minutes-a-v1' },
      }).success,
    ).toBe(false);
  });
});
