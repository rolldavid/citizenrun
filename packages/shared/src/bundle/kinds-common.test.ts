import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  BLabelChangeSchema,
  BOverrideResolutionSchema,
  BRecordReportResolutionSchema,
  CycleSchema,
  EntityKeySchema,
  HostPatternSchema,
  OverrideValueRowSchema,
  hostMatchesPattern,
} from './kinds-common.ts';

const UUID_A = '0190f5c2-0000-7000-8000-000000000001';
const UUID_B = '0190f5c2-0000-7000-8000-000000000002';
const MONEY_ROW = 'fec:2026:C99999903:C99999901:earmarked_through';

function messages(schema: z.ZodType, row: unknown): string[] {
  const result = schema.safeParse(row);
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

describe('hostMatchesPattern', () => {
  it('matches a host exactly, and a *. pattern only on subdomains', () => {
    expect(hostMatchesPattern('www.fec.gov', 'www.fec.gov')).toBe(true);
    expect(hostMatchesPattern('fec.gov', 'www.fec.gov')).toBe(false);
    expect(hostMatchesPattern('*.leg.wa.gov', 'app.leg.wa.gov')).toBe(true);
    expect(hostMatchesPattern('*.leg.wa.gov', 'leg.wa.gov')).toBe(false);
    expect(hostMatchesPattern('*.leg.wa.gov', 'evilleg.wa.gov')).toBe(false);
  });
});

describe('key schemas', () => {
  it('EntityKeySchema takes the three forms and refuses a short id or an upper-case slug', () => {
    for (const key of ['fec:C99999901', 'org:fixture-org', 'state:ZZ:fixture-donor']) {
      expect(EntityKeySchema.safeParse(key).success).toBe(true);
    }
    expect(EntityKeySchema.safeParse('fec:C9999990').success).toBe(false);
    expect(EntityKeySchema.safeParse('org:Fixture').success).toBe(false);
  });

  it('CycleSchema refuses an odd year', () => {
    expect(CycleSchema.safeParse(2026).success).toBe(true);
    expect(CycleSchema.safeParse(2025).success).toBe(false);
  });

  it('HostPatternSchema takes a host or *.<domain>, never a URL or a bare *.', () => {
    expect(HostPatternSchema.safeParse('*.example.test').success).toBe(true);
    expect(HostPatternSchema.safeParse('www.example.test').success).toBe(true);
    expect(HostPatternSchema.safeParse('http://x.test').success).toBe(false);
    expect(HostPatternSchema.safeParse('*.').success).toBe(false);
  });
});

describe('label changes', () => {
  const NAME_CHANGE = {
    source_key: 'entity_display_name|fec:C99999901|2026-11-16|1',
    subject_type: 'entity_display_name',
    subject_key: 'fec:C99999901',
    measure_key: null,
    entity_key: 'fec:C99999901',
    issue_id: null,
    old_value: null,
    new_value: { display_name: 'Fixture PAC' },
    reason: 'owner_review',
    report_id: null,
    changed_on: '2026-11-16',
  };
  const LINK_KEY = 'fec:C99999902|funded_by|org:fixture-org|2026';
  const LINK_CHANGE = {
    ...NAME_CHANGE,
    source_key: `entity_link|${LINK_KEY}|2026-11-16|1`,
    subject_type: 'entity_link',
    subject_key: LINK_KEY,
    entity_key: 'fec:C99999902',
    old_value: { link_type: 'funded_by', to_key: 'org:fixture-org', shown: true },
    new_value: { link_type: 'funded_by', to_key: 'org:fixture-org', shown: false },
    reason: 'dispute_upheld',
    report_id: UUID_A,
  };

  it('an entity_display_name change with a new name parses, and an entity_link change', () => {
    expect(messages(BLabelChangeSchema, NAME_CHANGE)).toEqual([]);
    expect(messages(BLabelChangeSchema, LINK_CHANGE)).toEqual([]);
  });

  it('a change with both values null fails', () => {
    expect(messages(BLabelChangeSchema, { ...NAME_CHANGE, new_value: null })).toEqual([
      'label_changes_values_check',
    ]);
  });

  const LABEL_VALUE = {
    issue_id: 'rent-housing',
    family: 'rent-housing.limit-rent-increases',
    yes_means: 'reverses',
    clean: 'clean',
    status: 'audited',
  };
  const MEASURE_CHANGE = {
    source_key: 'measure_label|congress:119:hr:2102|2026-11-16|1',
    subject_type: 'measure_label',
    subject_key: 'congress:119:hr:2102',
    measure_key: 'congress:119:hr:2102',
    entity_key: null,
    issue_id: 'rent-housing',
    old_value: LABEL_VALUE,
    new_value: { ...LABEL_VALUE, family: null, yes_means: null, clean: null, status: 'tagged' },
    reason: 'new_text_version',
    report_id: null,
    changed_on: '2026-11-16',
  };
  const TOPIC_CHANGE = {
    source_key: 'entity_topic_link|fec:C99999901|defund-israel|2026-11-16|1',
    subject_type: 'entity_topic_link',
    subject_key: 'fec:C99999901|defund-israel',
    measure_key: null,
    entity_key: 'fec:C99999901',
    issue_id: 'defund-israel',
    old_value: null,
    new_value: { issue_id: 'defund-israel', status: 'listed', basis: 'name' },
    reason: 'owner_review',
    report_id: null,
    changed_on: '2026-11-16',
  };

  it('a measure_label change with both value shapes parses', () => {
    expect(messages(BLabelChangeSchema, MEASURE_CHANGE)).toEqual([]);
    expect(messages(BLabelChangeSchema, { ...MEASURE_CHANGE, new_value: null })).toEqual([]);
  });

  it('a measure_label change keyed by another subject, or with an entity_key, fails', () => {
    expect(
      messages(BLabelChangeSchema, { ...MEASURE_CHANGE, subject_key: 'congress:119:hr:2103' }),
    ).toEqual(['subject_key must be the measure key']);
    expect(
      messages(BLabelChangeSchema, { ...MEASURE_CHANGE, entity_key: 'fec:C99999901' }),
    ).toEqual(['label_changes_kind_subject_check']);
    expect(messages(BLabelChangeSchema, { ...MEASURE_CHANGE, issue_id: null })).toEqual([
      'label_changes_kind_subject_check',
    ]);
    expect(
      messages(BLabelChangeSchema, {
        ...MEASURE_CHANGE,
        new_value: { ...LABEL_VALUE, status: 'listed' },
      }),
    ).toEqual(['new_value is not the measure_label shape']);
  });

  it('an entity_topic_link change parses, and one with a measure_key fails', () => {
    expect(messages(BLabelChangeSchema, TOPIC_CHANGE)).toEqual([]);
    expect(
      messages(BLabelChangeSchema, { ...TOPIC_CHANGE, measure_key: 'congress:119:hr:2102' }),
    ).toEqual(['label_changes_kind_subject_check']);
    expect(messages(BLabelChangeSchema, { ...TOPIC_CHANGE, subject_key: 'fec:C99999901' })).toEqual(
      ['subject_key must be the topic link key'],
    );
    expect(
      messages(BLabelChangeSchema, {
        ...TOPIC_CHANGE,
        new_value: { issue_id: 'defund-israel', status: 'listed', basis: 'described_by' },
      }),
    ).toEqual(['new_value is not the entity_topic_link shape']);
  });

  it('an entity_link change with no entity_key, or with a measure_key, fails', () => {
    expect(messages(BLabelChangeSchema, { ...LINK_CHANGE, entity_key: null })).toEqual([
      'label_changes_kind_subject_check',
    ]);
    expect(
      messages(BLabelChangeSchema, { ...LINK_CHANGE, measure_key: 'congress:119:hr:2102' }),
    ).toEqual(['label_changes_kind_subject_check']);
  });

  it('a value that is not its subject type shape fails', () => {
    const platform = {
      ...NAME_CHANGE,
      subject_type: 'entity_platform',
      old_value: { is_platform: false },
      new_value: { is_platform: true, note: 'x' },
    };
    expect(messages(BLabelChangeSchema, { ...platform, new_value: { is_platform: true } })).toEqual(
      [],
    );
    expect(messages(BLabelChangeSchema, platform)).toEqual([
      'new_value is not the entity_platform shape',
    ]);
    expect(
      messages(BLabelChangeSchema, { ...NAME_CHANGE, new_value: { is_platform: true } }),
    ).toEqual(['new_value is not the entity_display_name shape']);
  });
});

describe('resolutions', () => {
  const OVERRIDE = {
    source_key: UUID_A,
    override_id: UUID_A,
    target_type: 'money_row',
    target_key: MONEY_ROW,
    source: 'repository',
  };
  const REPORT = {
    source_key: UUID_B,
    report_id: UUID_B,
    target_key: MONEY_ROW,
    source_check: 'source_differs',
    official_value: { amount_net_cents: 2_500_000, count: 41 },
    result: 'fixed',
    checked_at: '2026-11-16T12:00:00.000Z',
  };

  it('an override resolution keyed by another id fails', () => {
    expect(messages(BOverrideResolutionSchema, OVERRIDE)).toEqual([]);
    expect(messages(BOverrideResolutionSchema, { ...OVERRIDE, source_key: UUID_B })).toEqual([
      'source_key must be the override id',
    ]);
  });

  it('a report resolution with a member vote official value parses', () => {
    expect(
      messages(BRecordReportResolutionSchema, {
        ...REPORT,
        target_key: 'house:119:2:323|bioguide:X000001',
        official_value: { option: 'no' },
      }),
    ).toEqual([]);
    expect(
      messages(BRecordReportResolutionSchema, { ...REPORT, official_value: { option: 'maybe' } }),
    ).toEqual(['official_value is not a source official value']);
  });

  it('a report resolution parses with its official value and source_differs', () => {
    expect(messages(BRecordReportResolutionSchema, REPORT)).toEqual([]);
    expect(
      messages(BRecordReportResolutionSchema, {
        ...REPORT,
        official_value: null,
        result: 'not_supported',
        source_check: 'unreachable',
      }),
    ).toEqual([]);
  });

  it('fixed with a supported check fails', () => {
    expect(
      messages(BRecordReportResolutionSchema, { ...REPORT, source_check: 'supported' }),
    ).toEqual(['record_reports_check_shape_check']);
  });

  it('an official value with an unknown key fails, and a key other than the report id', () => {
    expect(
      messages(BRecordReportResolutionSchema, {
        ...REPORT,
        official_value: { amount_net_cents: 1, count: 1, note: 'x' },
      }),
    ).toEqual(['official_value is not a source official value']);
    expect(messages(BRecordReportResolutionSchema, { ...REPORT, source_key: UUID_A })).toEqual([
      'source_key must be the report id',
    ]);
  });
});

describe('override values', () => {
  it('each of the six members parses', () => {
    const members = [
      { target_type: 'money_row', action: 'withdraw' },
      { target_type: 'money_row', action: 'set', amount_net_cents: 2_500_000, count: 41 },
      { target_type: 'funding_none', action: 'under_review' },
      { target_type: 'entity_link', action: 'withdraw' },
      { target_type: 'entity_platform', action: 'set_platform' },
      { target_type: 'finance_link', action: 'withdraw' },
    ];
    for (const value of members) {
      expect(OverrideValueRowSchema.safeParse(value).success).toBe(true);
    }
  });

  it('each of the seven record members parses', () => {
    const members = [
      { target_type: 'measure_label', action: 'withdraw' },
      {
        target_type: 'measure_label',
        action: 'set',
        yes_means: 'reverses',
        family_id: 'rent-housing.limit-rent-increases',
        clean: 'clean',
      },
      { target_type: 'member_vote', action: 'set', option: 'no' },
      { target_type: 'member_vote', action: 'withdraw' },
      { target_type: 'person_quote', action: 'withdraw' },
      { target_type: 'topic_line', action: 'under_review' },
      { target_type: 'entity_topic_link', action: 'withdraw' },
    ];
    for (const value of members) {
      expect(OverrideValueRowSchema.safeParse(value).success, JSON.stringify(value)).toBe(true);
    }
  });

  it('a claim member, a vote set with no option, a set with no count and a mismatched action fail', () => {
    expect(
      OverrideValueRowSchema.safeParse({ target_type: 'claim', action: 'withdraw' }).success,
    ).toBe(false);
    expect(
      OverrideValueRowSchema.safeParse({ target_type: 'member_vote', action: 'set' }).success,
    ).toBe(false);
    expect(
      OverrideValueRowSchema.safeParse({
        target_type: 'money_row',
        action: 'set',
        amount_net_cents: 2_500_000,
      }).success,
    ).toBe(false);
    expect(
      OverrideValueRowSchema.safeParse({ target_type: 'funding_none', action: 'withdraw' }).success,
    ).toBe(false);
  });
});
