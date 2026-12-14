// PIPE-dispute-loop steps 4 and 5 for the record targets: override resolutions resolve
// `repository` only through the correction file the target type names, dated on or after the
// override's creation; a claim and a money target get no row here.
import { RecordOverrideExportRowSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { applyRecordCorrections } from './records-apply.ts';
import {
  FAMILIES,
  HR2102,
  LABEL_COVERAGE,
  QUOTE,
  QUOTE_KEY,
  ROLL_CALLS,
  VOTE_ZZ,
  correctionFiles,
  labels,
  publishedVotes,
  uid,
} from './records.fixtures.ts';
import { recordOverrideResolution } from './records-resolutions.ts';
import type { OverrideExportRow, RecordCorrectionFiles } from './records-types.ts';

const NONE: RecordCorrectionFiles = { labelOverrides: [], corrections: [] };

function override(
  n: number,
  targetType: OverrideExportRow['target_type'],
  targetKey: string,
  value: Record<string, unknown>,
  createdAt = '2026-11-16T09:00:00.000Z',
): OverrideExportRow {
  return {
    override_id: uid(n),
    target_type: targetType,
    target_key: targetKey,
    value: { target_type: targetType, ...value },
    source_url: null,
    created_at: createdAt,
    report_id: null,
  };
}

const labelWithdraw = override(202, 'measure_label', HR2102, { action: 'withdraw' });
const voteSet = override(201, 'member_vote', VOTE_ZZ, { action: 'set', option: 'no' });
const quoteWithdraw = override(203, 'person_quote', QUOTE_KEY, { action: 'withdraw' });

describe('recordOverrideResolution', () => {
  it('an override present only in the bucket export is applied and resolved bucket', () => {
    expect(recordOverrideResolution(voteSet, NONE)).toEqual({
      source_key: uid(201),
      override_id: uid(201),
      target_type: 'member_vote',
      target_key: VOTE_ZZ,
      source: 'bucket',
    });
    const applied = applyRecordCorrections(
      {
        labels: labels(),
        memberVotes: publishedVotes(),
        quotes: [QUOTE],
        rollCalls: ROLL_CALLS,
        families: FAMILIES,
      },
      [voteSet],
      NONE,
      [],
      new Set(),
    );
    expect(applied.memberVotes.find((v) => v.source_key === VOTE_ZZ)?.option).toBe('no');
  });

  it('the same label correction committed to label-overrides.yaml is resolved repository', () => {
    const files = correctionFiles();
    expect(recordOverrideResolution(labelWithdraw, files)?.source).toBe('repository');
    // Found by a label of the measure even without the override's id.
    const byLabel = {
      ...files,
      labelOverrides: files.labelOverrides.map((e) => ({ ...e, override_id: null })),
    };
    expect(recordOverrideResolution(labelWithdraw, byLabel)?.source).toBe('repository');
    expect(files.labelOverrides[0]?.label).toBe(LABEL_COVERAGE);
    // A label of another measure does not carry it.
    const other = override(205, 'measure_label', 'congress:119:hr:1', { action: 'withdraw' });
    expect(recordOverrideResolution(other, byLabel)?.source).toBe('bucket');
  });

  it("an entry dated before the override's creation is not", () => {
    const late = { ...labelWithdraw, created_at: '2026-11-21T00:30:00.000Z' };
    expect(recordOverrideResolution(late, correctionFiles())?.source).toBe('bucket');
    // The same UTC date is on or after.
    const sameDay = { ...labelWithdraw, created_at: '2026-11-20T23:59:59.000Z' };
    expect(recordOverrideResolution(sameDay, correctionFiles())?.source).toBe('repository');
  });

  it('a member-vote correction committed to corrections.yaml is resolved repository', () => {
    const files: RecordCorrectionFiles = {
      ...NONE,
      corrections: [
        {
          target: 'member_vote',
          key: VOTE_ZZ,
          action: 'set',
          option: 'no',
          report_id: uid(103),
          override_id: null,
          decided_on: '2026-11-20',
        },
      ],
    };
    expect(recordOverrideResolution(voteSet, files)?.source).toBe('repository');
    expect(recordOverrideResolution(voteSet, NONE)?.source).toBe('bucket');
  });

  it('a person-quote correction likewise', () => {
    expect(recordOverrideResolution(quoteWithdraw, correctionFiles())?.source).toBe('repository');
    // A quote entry does not carry a member-vote override of the same key text.
    const asVote = { ...quoteWithdraw, target_type: 'member_vote' as const, override_id: uid(299) };
    expect(recordOverrideResolution(asVote, correctionFiles())?.source).toBe('bucket');
  });

  it('a claim override does not exist and gets no row', () => {
    const claim = {
      override_id: uid(206),
      target_type: 'claim',
      target_key: 'bioguide:Z900001|us-house|healthcare.fixture-coverage|votes',
      value: { target_type: 'claim', action: 'withdraw' },
      source_url: null,
      created_at: '2026-11-16T09:00:00.000Z',
      report_id: null,
    };
    expect(RecordOverrideExportRowSchema.safeParse(claim).success).toBe(false);
    expect(recordOverrideResolution(claim as OverrideExportRow, correctionFiles())).toBeNull();
  });

  it('a money override gets no row here', () => {
    const money = override(204, 'money_row', 'fec:2026:C99999201:C99999101:direct', {
      action: 'withdraw',
    });
    expect(recordOverrideResolution(money, correctionFiles())).toBeNull();
    const topic = override(207, 'entity_topic_link', 'fec:C99999301|defund-israel', {
      action: 'withdraw',
    });
    expect(recordOverrideResolution(topic, correctionFiles())).toBeNull();
  });
});
