import { describe, expect, it } from 'vitest';
import type { MoneyTargetType, RecordReportReason } from '../schemas/record.ts';
import { decideHold, reasonsFor } from './hold.ts';
import { FEC_HOSTS } from './source-hosts.ts';

const FEC_PAGE = 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/';

const KEYS: Readonly<Record<MoneyTargetType, string>> = {
  money_row: 'fec:2026:C99999801:C99999901:direct',
  entity_link: 'fec:C99999901|connected_org|fec:C99999902|',
  entity_platform: 'fec:C99999901',
  finance_link: 'bioguide:X000001|H9ZZ00001|2026',
  funding_none: 'bioguide:X000001|federal|2026|ie_none',
};

function decide(
  targetType: MoneyTargetType,
  overrides: { sourceUrl?: string; activeHoldId?: string | null; reason?: RecordReportReason } = {},
) {
  return decideHold({
    targetType,
    targetKey: KEYS[targetType],
    reason: overrides.reason ?? reasonsFor(targetType)[0] ?? 'wrong_value',
    sourceUrl: overrides.sourceUrl ?? FEC_PAGE,
    allowedHosts: FEC_HOSTS,
    activeHoldId: overrides.activeHoldId ?? null,
  });
}

describe('reasonsFor', () => {
  it("each target's reasons in the table's order", () => {
    expect(reasonsFor('member_vote')).toEqual(['wrong_value', 'wrong_person']);
    expect(reasonsFor('measure_label')).toEqual(['wrong_value', 'wrong_placement']);
    expect(reasonsFor('claim')).toEqual(['wrong_value']);
    expect(reasonsFor('person_quote')).toEqual(['not_theirs', 'newer_statement']);
    expect(reasonsFor('money_row')).toEqual(['wrong_value', 'wrong_person', 'not_netted']);
    expect(reasonsFor('topic_line')).toEqual(['missing', 'wrong_value']);
    expect(reasonsFor('entity_topic_link')).toEqual(['wrong_placement']);
    expect(reasonsFor('entity_link')).toEqual(['wrong_value']);
    expect(reasonsFor('entity_platform')).toEqual(['wrong_value']);
    expect(reasonsFor('finance_link')).toEqual(['wrong_person']);
    expect(reasonsFor('funding_none')).toEqual(['missing']);
  });
});

describe('decideHold', () => {
  it('holds a money row, a fact, a finance link and a none line on the target itself', () => {
    for (const targetType of [
      'money_row',
      'entity_link',
      'finance_link',
      'funding_none',
    ] as const) {
      expect(decide(targetType)).toEqual({
        kind: 'hold',
        holdTargetType: targetType,
        holdTargetKey: KEYS[targetType],
      });
    }
  });

  it('queues a platform report with no hold', () => {
    expect(decide('entity_platform')).toEqual({ kind: 'queue' });
  });

  it('holds a money row for each of its reasons', () => {
    for (const reason of reasonsFor('money_row')) {
      expect(decide('money_row', { reason }).kind).toBe('hold');
    }
  });

  it('a host not on the list is refused for every money target', () => {
    for (const targetType of Object.keys(KEYS) as MoneyTargetType[]) {
      for (const sourceUrl of [
        'https://voteview.com/x',
        'https://docquery.fec.gov.example.com/x',
        'http://docquery.fec.gov/x',
      ]) {
        expect(decide(targetType, { sourceUrl })).toEqual({
          kind: 'refuse',
          code: 'source_not_official',
        });
      }
    }
  });

  it('a second report on a held target joins', () => {
    const holdId = '01900000-0000-7000-8000-000000000001';
    expect(decide('money_row', { activeHoldId: holdId })).toEqual({ kind: 'join', holdId });
    expect(decide('funding_none', { activeHoldId: holdId })).toEqual({ kind: 'join', holdId });
  });

  it('a reason the target does not take throws', () => {
    expect(() => decide('finance_link', { reason: 'wrong_value' })).toThrow(RangeError);
    expect(() => decide('funding_none', { reason: 'not_netted' })).toThrow(RangeError);
  });

  it('a record target throws', () => {
    expect(() =>
      decideHold({
        targetType: 'member_vote' as MoneyTargetType,
        targetKey: 'x',
        reason: 'wrong_value',
        sourceUrl: FEC_PAGE,
        allowedHosts: FEC_HOSTS,
        activeHoldId: null,
      }),
    ).toThrow(RangeError);
  });
});
