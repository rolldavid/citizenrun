// PIPE-dispute-loop step 5 for the record targets: every active correction applied to the build's
// rows, repository entries before bucket overrides, each change and its cause recorded.
import { describe, expect, it } from 'vitest';
import { applyRecordCorrections } from './records-apply.ts';
import type { VoteFix } from './records-apply.ts';
import {
  FAMILIES,
  HR2102,
  LABEL_CLIMATE,
  LABEL_COSTS,
  LABEL_COVERAGE,
  QUOTE,
  QUOTE_KEY,
  ROLL_CALLS,
  VERSION_2102,
  VOTE_HOUSE,
  VOTE_ZZ,
  labels,
  publishedVotes,
  uid,
} from './records.fixtures.ts';
import type {
  CorrectionEntry,
  LabelOverrideEntry,
  OverrideExportRow,
  RecordCorrectionFiles,
} from './records-types.ts';

const NONE: RecordCorrectionFiles = { labelOverrides: [], corrections: [] };
const CREATED = '2026-11-16T09:00:00.000Z';

function rows() {
  return {
    labels: labels(),
    memberVotes: publishedVotes(),
    quotes: [QUOTE],
    rollCalls: ROLL_CALLS,
    families: FAMILIES,
  };
}

function override(
  n: number,
  targetType: OverrideExportRow['target_type'],
  targetKey: string,
  value: Record<string, unknown>,
  reportId: string | null = uid(100 + n),
): OverrideExportRow {
  return {
    override_id: uid(n),
    target_type: targetType,
    target_key: targetKey,
    value: { target_type: targetType, ...value },
    source_url: null,
    created_at: CREATED,
    report_id: reportId,
  };
}

function labelEntry(entry: Partial<LabelOverrideEntry>): LabelOverrideEntry {
  return {
    label: LABEL_COVERAGE,
    action: 'withdraw',
    fields: null,
    reason: 'dispute_upheld',
    report_id: uid(105),
    override_id: null,
    decided_on: '2026-11-20',
    ...entry,
  };
}

function correction(entry: Partial<CorrectionEntry>): CorrectionEntry {
  return {
    target: 'member_vote',
    key: VOTE_ZZ,
    action: 'set',
    option: 'no',
    report_id: null,
    override_id: null,
    decided_on: '2026-11-20',
    ...entry,
  };
}

const byKey = <T extends { source_key: string }>(list: readonly T[], key: string) =>
  list.find((row) => row.source_key === key);

describe('applyRecordCorrections', () => {
  it('label withdraw sets withdrawn', () => {
    const applied = applyRecordCorrections(
      rows(),
      [],
      { ...NONE, labelOverrides: [labelEntry({})] },
      [],
      new Set(),
    );
    expect(byKey(applied.labels, LABEL_COVERAGE)?.status).toBe('withdrawn');
    expect(byKey(applied.labels, LABEL_COSTS)?.status).toBe('tagged');
    expect(applied.labelCauses.get(LABEL_COVERAGE)).toEqual({
      reason: 'dispute_upheld',
      reportId: uid(105),
    });
  });

  it('label set writes the fields', () => {
    const entry = labelEntry({
      action: 'set',
      fields: { yes_means: 'reverses', status: 'audited' },
      reason: 'audit_correction',
      report_id: null,
    });
    const applied = applyRecordCorrections(
      rows(),
      [],
      { ...NONE, labelOverrides: [entry] },
      [],
      new Set(),
    );
    expect(byKey(applied.labels, LABEL_COVERAGE)).toMatchObject({
      yes_means: 'reverses',
      clean: 'clean',
      status: 'audited',
      audited_on: '2026-11-20',
    });
    expect(applied.labelCauses.get(LABEL_COVERAGE)).toEqual({
      reason: 'audit_correction',
      reportId: null,
    });
  });

  it('a bucket withdraw takes every label of the measure out', () => {
    const applied = applyRecordCorrections(
      rows(),
      [override(1, 'measure_label', HR2102, { action: 'withdraw' })],
      NONE,
      [],
      new Set(),
    );
    expect(applied.labels.map((l) => l.status)).toEqual(['withdrawn', 'withdrawn', 'withdrawn']);
  });

  it('a bucket set with a null family removes the direction and keeps the family', () => {
    const applied = applyRecordCorrections(
      rows(),
      [
        override(1, 'measure_label', HR2102, {
          action: 'set',
          yes_means: 'advances',
          family_id: null,
          clean: 'clean',
        }),
      ],
      NONE,
      [],
      new Set(),
    );
    expect(byKey(applied.labels, LABEL_COVERAGE)).toMatchObject({
      family_id: 'healthcare.fixture-coverage',
      yes_means: null,
      clean: 'clean',
      method: 'two_pass',
    });
    expect(byKey(applied.labels, LABEL_COSTS)?.yes_means).toBeNull();
    // A tag-only label has no direction and no clean value to set.
    expect(byKey(applied.labels, LABEL_CLIMATE)).toMatchObject({ yes_means: null, clean: null });
  });

  it('a bucket set to another family re-keys the label, or withdraws it when the family already has a label on that version', () => {
    const coverageOnly = {
      ...rows(),
      labels: labels().filter((l) => l.source_key !== LABEL_COSTS),
    };
    const value = {
      action: 'set',
      yes_means: 'reverses',
      family_id: 'healthcare.fixture-abroad',
      clean: 'clean',
    };
    const rekeyed = applyRecordCorrections(
      coverageOnly,
      [override(1, 'measure_label', HR2102, value)],
      NONE,
      [],
      new Set(),
    );
    const newKey = `${VERSION_2102}|healthcare|healthcare.fixture-abroad`;
    expect(byKey(rekeyed.labels, LABEL_COVERAGE)).toBeUndefined();
    expect(byKey(rekeyed.labels, newKey)).toMatchObject({
      family_id: 'healthcare.fixture-abroad',
      country: 'ZZ',
      yes_means: 'reverses',
      status: 'tagged',
    });
    expect(rekeyed.labelCauses.get(LABEL_COVERAGE)?.reason).toBe('dispute_upheld');
    expect(rekeyed.labelCauses.get(newKey)?.reason).toBe('dispute_upheld');
    // The issue's other family is already on the version: the second label is withdrawn instead.
    const both = applyRecordCorrections(
      rows(),
      [override(1, 'measure_label', HR2102, { ...value, family_id: 'healthcare.fixture-costs' })],
      NONE,
      [],
      new Set(),
    );
    expect(byKey(both.labels, LABEL_COVERAGE)?.status).toBe('withdrawn');
    expect(byKey(both.labels, LABEL_COSTS)).toMatchObject({
      status: 'tagged',
      yes_means: 'reverses',
    });
    expect(byKey(both.labels, LABEL_CLIMATE)?.status).toBe('tagged');
  });

  it('member-vote set and withdraw', () => {
    const set = applyRecordCorrections(
      rows(),
      [override(1, 'member_vote', VOTE_ZZ, { action: 'set', option: 'no' })],
      NONE,
      [],
      new Set(),
    );
    expect(byKey(set.memberVotes, VOTE_ZZ)?.option).toBe('no');
    const withdrawn = applyRecordCorrections(
      rows(),
      [override(1, 'member_vote', VOTE_ZZ, { action: 'withdraw' })],
      NONE,
      [],
      new Set(),
    );
    expect(byKey(withdrawn.memberVotes, VOTE_ZZ)).toBeUndefined();
    const fromFile = applyRecordCorrections(
      rows(),
      [],
      { ...NONE, corrections: [correction({ key: VOTE_HOUSE, action: 'withdraw', option: null })] },
      [],
      new Set(),
    );
    expect(byKey(fromFile.memberVotes, VOTE_HOUSE)).toBeUndefined();
  });

  it('quote withdraw removes the quote', () => {
    const fromBucket = applyRecordCorrections(
      rows(),
      [override(1, 'person_quote', QUOTE_KEY, { action: 'withdraw' })],
      NONE,
      [],
      new Set(),
    );
    expect(fromBucket.quotes).toEqual([]);
    expect([...fromBucket.removedQuotes]).toEqual([QUOTE_KEY]);
    const fromFile = applyRecordCorrections(
      rows(),
      [],
      {
        ...NONE,
        corrections: [
          correction({ target: 'person_quote', key: QUOTE_KEY, action: 'withdraw', option: null }),
        ],
      },
      [],
      new Set(),
    );
    expect(fromFile.quotes).toEqual([]);
  });

  it('repository entries apply before bucket overrides and a covered override is not applied twice', () => {
    // The repository sets the vote to `present` after the override that asked for `no`: the
    // override is carried by the file and is not applied on top of it.
    const covered = override(1, 'member_vote', VOTE_ZZ, { action: 'set', option: 'no' });
    const applied = applyRecordCorrections(
      rows(),
      [covered],
      { ...NONE, corrections: [correction({ option: 'present', override_id: uid(1) })] },
      [],
      new Set(),
    );
    expect(byKey(applied.memberVotes, VOTE_ZZ)?.option).toBe('present');
    // A label withdrawn by the repository and set by a covered bucket override stays withdrawn.
    const label = applyRecordCorrections(
      rows(),
      [
        override(2, 'measure_label', HR2102, {
          action: 'set',
          yes_means: 'advances',
          family_id: null,
          clean: 'clean',
        }),
      ],
      { ...NONE, labelOverrides: [labelEntry({ override_id: uid(2) })] },
      [],
      new Set(),
    );
    expect(byKey(label.labels, LABEL_COVERAGE)?.status).toBe('withdrawn');
    expect(byKey(label.labels, LABEL_COSTS)?.yes_means).toBe('reverses');
    // An override dated after the repository entry is not carried by it and is applied.
    const later = {
      ...override(3, 'member_vote', VOTE_ZZ, { action: 'withdraw' }),
      created_at: '2026-11-25T00:00:00.000Z',
    };
    const after = applyRecordCorrections(
      rows(),
      [later],
      { ...NONE, corrections: [correction({ option: 'present' })] },
      [],
      new Set(),
    );
    expect(byKey(after.memberVotes, VOTE_ZZ)).toBeUndefined();
  });

  it('vote fixes write the official option and quotes proved gone are removed', () => {
    const fixes: VoteFix[] = [{ memberVoteKey: VOTE_HOUSE, option: 'no', reportId: uid(101) }];
    const applied = applyRecordCorrections(rows(), [], NONE, fixes, new Set([QUOTE_KEY]));
    expect(byKey(applied.memberVotes, VOTE_HOUSE)?.option).toBe('no');
    expect(applied.quotes).toEqual([]);
  });

  it('touchedBodies holds the bodies of changed votes and of roll calls on changed measures', () => {
    const none = applyRecordCorrections(rows(), [], NONE, [], new Set());
    expect([...none.touchedBodies]).toEqual([]);
    const applied = applyRecordCorrections(
      rows(),
      [override(1, 'member_vote', VOTE_ZZ, { action: 'set', option: 'no' })],
      { ...NONE, labelOverrides: [labelEntry({})] },
      [],
      new Set(),
    );
    expect([...applied.touchedBodies].sort()).toEqual(['us-house', 'zz-house']);
    // A correction that changes nothing touches nothing.
    const same = applyRecordCorrections(
      rows(),
      [override(1, 'member_vote', VOTE_ZZ, { action: 'set', option: 'yes' })],
      NONE,
      [],
      new Set(),
    );
    expect([...same.touchedBodies]).toEqual([]);
  });

  it('labelCauses carries dispute_upheld with the report id', () => {
    const withReport = applyRecordCorrections(
      rows(),
      [override(1, 'measure_label', HR2102, { action: 'withdraw' }, uid(105))],
      NONE,
      [],
      new Set(),
    );
    expect(withReport.labelCauses.get(LABEL_COVERAGE)).toEqual({
      reason: 'dispute_upheld',
      reportId: uid(105),
    });
    const withoutReport = applyRecordCorrections(
      rows(),
      [override(1, 'measure_label', HR2102, { action: 'withdraw' }, null)],
      NONE,
      [],
      new Set(),
    );
    expect(withoutReport.labelCauses.get(LABEL_COVERAGE)).toEqual({
      reason: 'source_correction',
      reportId: null,
    });
  });
});
