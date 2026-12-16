import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { BUNDLE_SCHEMA_REVISION } from './common.ts';
import {
  BExecutiveActionLabelSchema,
  BExecutiveActionSchema,
  EXECUTIVE_ACTION_KINDS,
  EXECUTIVE_MEASURE_KINDS,
} from './records-executive-schemas.ts';
import {
  EXECUTIVE_LABELS_REVISION,
  RECORDS_FILES_R16,
  RECORDS_FILES_R18,
  RECORDS_FILES_R19,
  RECORDS_FILES_R25,
  RECORDS_FILE_PART,
  RECORDS_ROW_SCHEMAS,
} from './records-schemas.ts';

// Fixture rows of the fixture state ZZ and shape-only keys; no real person, office or act.
const BILL_KEY = 'congress:119:hr:2102';

const SIGNED = {
  key: `exec:US:bill_signed:${BILL_KEY}`,
  kind: 'bill_signed',
  scope: 'US',
  office_key: 'fixture-president',
  person_key: 'fixture:person-1',
  holder_basis: 'term_dates',
  holder_conflict: false,
  measure_key: BILL_KEY,
  identifier: 'H.R. 2102',
  title: 'Fixture Act',
  action_date: '2025-03-14',
  action_text: 'Signed by President.',
  number: 'Public Law 119-1',
  agreement_model: null,
  source_url: 'https://fixture.example.test/billstatus/hr2102.xml',
  document_url: 'https://fixture.example.test/text/hr2102.htm',
  checked_at: '2025-03-15T06:00:00.000Z',
};

const AGREEMENT = {
  ...SIGNED,
  key: 'exec:ZZ:agreement_287g:fixture-county-sheriff@2025-02-20',
  kind: 'agreement_287g',
  scope: 'ZZ',
  office_key: 'fixture-county-sheriff',
  measure_key: null,
  identifier: null,
  title: "Fixture County Sheriff's Office",
  action_date: '2025-02-20',
  action_text: 'Task Force Model',
  number: null,
  agreement_model: 'task_force',
};

function messages(schema: z.ZodType, value: unknown): string[] {
  const parsed = schema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}

describe('BExecutiveActionSchema', () => {
  it('a signed bill and a 287(g) agreement parse', () => {
    expect(messages(BExecutiveActionSchema, SIGNED)).toEqual([]);
    expect(messages(BExecutiveActionSchema, AGREEMENT)).toEqual([]);
  });

  it('an action with no resolved holder parses', () => {
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, person_key: null, holder_basis: null }),
    ).toEqual([]);
  });

  it.each(EXECUTIVE_MEASURE_KINDS.map((kind) => [kind]))(
    'a %s row without measure_key fails',
    (kind) => {
      expect(
        messages(BExecutiveActionSchema, {
          ...SIGNED,
          kind,
          key: `exec:US:${kind}:${BILL_KEY}`,
          measure_key: null,
        }),
      ).toContain('executive_actions_measure_check');
    },
  );

  it('an executive order with a measure key fails', () => {
    expect(
      messages(BExecutiveActionSchema, {
        ...SIGNED,
        kind: 'executive_order',
        key: 'exec:US:executive_order:14148',
      }),
    ).toContain('executive_actions_measure_check');
  });

  it('agreement_287g without a model fails, and a model on another kind fails', () => {
    expect(messages(BExecutiveActionSchema, { ...AGREEMENT, agreement_model: null })).toContain(
      'executive_actions_model_check',
    );
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, agreement_model: 'task_force' }),
    ).toContain('executive_actions_model_check');
    expect(
      messages(BExecutiveActionSchema, { ...AGREEMENT, agreement_model: 'patrol' }),
    ).not.toEqual([]);
  });

  it('person_key without holder_basis fails, and holder_basis without person_key fails', () => {
    expect(messages(BExecutiveActionSchema, { ...SIGNED, holder_basis: null })).toContain(
      'executive_actions_holder_check',
    );
    expect(messages(BExecutiveActionSchema, { ...SIGNED, person_key: null })).toContain(
      'executive_actions_holder_check',
    );
  });

  it('a holder conflict with a person set fails', () => {
    expect(messages(BExecutiveActionSchema, { ...SIGNED, holder_conflict: true })).toContain(
      'a holder conflict leaves the person unset',
    );
    expect(
      messages(BExecutiveActionSchema, {
        ...SIGNED,
        holder_conflict: true,
        person_key: null,
        holder_basis: null,
      }),
    ).toEqual([]);
  });

  it('a title over 2,000 characters fails; 2,000 parses', () => {
    expect(messages(BExecutiveActionSchema, { ...SIGNED, title: 'T'.repeat(2000) })).toEqual([]);
    expect(messages(BExecutiveActionSchema, { ...SIGNED, title: 'T'.repeat(2001) })).not.toEqual(
      [],
    );
    expect(messages(BExecutiveActionSchema, { ...SIGNED, title: '' })).not.toEqual([]);
  });

  it('the length limits of identifier, action_text and number', () => {
    expect(messages(BExecutiveActionSchema, { ...SIGNED, identifier: 'I'.repeat(81) })).not.toEqual(
      [],
    );
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, action_text: 'A'.repeat(501) }),
    ).not.toEqual([]);
    expect(messages(BExecutiveActionSchema, { ...SIGNED, number: 'N'.repeat(41) })).not.toEqual([]);
  });

  it('a key of another scope or kind, or over 300 characters, fails', () => {
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, key: `exec:ZZ:bill_signed:${BILL_KEY}` }),
    ).toContain('key must be the executive action key of its scope and kind');
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, key: `exec:US:bill_vetoed:${BILL_KEY}` }),
    ).toContain('key must be the executive action key of its scope and kind');
    expect(
      messages(BExecutiveActionSchema, {
        ...SIGNED,
        key: `exec:US:bill_signed:${'x'.repeat(290)}`,
      }),
    ).not.toEqual([]);
    expect(messages(BExecutiveActionSchema, { ...SIGNED, key: 'congress:119:hr:2102' })).toContain(
      'executive_actions_source_key_check',
    );
  });

  it('an http link, an unknown kind and an unknown field fail', () => {
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, source_url: 'http://fixture.example.test/' }),
    ).not.toEqual([]);
    expect(
      messages(BExecutiveActionSchema, { ...SIGNED, document_url: 'http://fixture.example.test/' }),
    ).not.toEqual([]);
    expect(messages(BExecutiveActionSchema, { ...SIGNED, kind: 'proclamation' })).not.toEqual([]);
    expect(messages(BExecutiveActionSchema, { ...SIGNED, direction: 'for' })).not.toEqual([]);
  });

  it('lists the ten kinds of T-executive_actions', () => {
    expect(EXECUTIVE_ACTION_KINDS).toHaveLength(10);
  });
});

describe('the revision 18 records files', () => {
  it('are revision 16 then executive_actions, cut by scope', () => {
    expect([...RECORDS_FILES_R18]).toEqual([...RECORDS_FILES_R16, 'executive_actions']);
    expect(RECORDS_FILE_PART.executive_actions).toBe('scope');
    expect(RECORDS_ROW_SCHEMAS.executive_actions).toBe(BExecutiveActionSchema);
  });
});

// Fixture labels: an order of the fixture state's executive, a 287(g) agreement and a shape-only
// family; the quote is fixture text.
const ORDER_KEY = 'exec:ZZ:executive_order:7';
const FAMILY = 'policing-justice.fixture-family-a';

const TWO_PASS = {
  source_key: `${ORDER_KEY}|policing-justice|${FAMILY}`,
  action_key: ORDER_KEY,
  issue_id: 'policing-justice',
  family_id: FAMILY,
  quote: 'Fixture order text quoted as the label.',
  quote_source: 'text',
  method: 'two_pass',
  rule_basis: null,
  rubric_version: '2026.1',
  model: 'fixture-model',
  checked_at: '2025-03-15T06:00:00.000Z',
};

const TAG_ONLY = {
  ...TWO_PASS,
  source_key: `${ORDER_KEY}|policing-justice|`,
  family_id: null,
  method: 'tag_only',
  rubric_version: null,
};

const RULE = {
  source_key: `${AGREEMENT.key}|policing-justice|`,
  action_key: AGREEMENT.key,
  issue_id: 'policing-justice',
  family_id: null,
  quote: null,
  quote_source: null,
  method: 'rule',
  rule_basis: '287g-policing',
  rubric_version: null,
  model: null,
  checked_at: '2025-03-15T06:00:00.000Z',
};

describe('BExecutiveActionLabelSchema', () => {
  const SHAPE = 'executive_action_labels_shape_check';

  it('a two-pass label, a one-pass label and a rule label parse', () => {
    expect(messages(BExecutiveActionLabelSchema, TWO_PASS)).toEqual([]);
    expect(messages(BExecutiveActionLabelSchema, TAG_ONLY)).toEqual([]);
    expect(messages(BExecutiveActionLabelSchema, RULE)).toEqual([]);
  });

  it('a rule label with a quote fails', () => {
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...RULE,
        quote: 'Fixture quote.',
        quote_source: 'text',
      }),
    ).toContain(SHAPE);
    expect(messages(BExecutiveActionLabelSchema, { ...RULE, quote: 'Fixture quote.' })).toContain(
      SHAPE,
    );
    expect(messages(BExecutiveActionLabelSchema, { ...RULE, model: 'fixture-model' })).toContain(
      SHAPE,
    );
    expect(messages(BExecutiveActionLabelSchema, { ...RULE, rule_basis: null })).toContain(SHAPE);
  });

  it('a two_pass label without a family fails', () => {
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...TWO_PASS,
        source_key: `${ORDER_KEY}|policing-justice|`,
        family_id: null,
      }),
    ).toContain(SHAPE);
  });

  it('a pass label needs its text quote, model and no rule; two_pass needs its rubric version', () => {
    expect(messages(BExecutiveActionLabelSchema, { ...TWO_PASS, quote_source: 'title' })).toContain(
      SHAPE,
    );
    expect(messages(BExecutiveActionLabelSchema, { ...TWO_PASS, quote: null })).toContain(SHAPE);
    expect(messages(BExecutiveActionLabelSchema, { ...TWO_PASS, rubric_version: null })).toContain(
      SHAPE,
    );
    expect(messages(BExecutiveActionLabelSchema, { ...TAG_ONLY, model: null })).toContain(SHAPE);
    expect(
      messages(BExecutiveActionLabelSchema, { ...TAG_ONLY, rule_basis: '287g-policing' }),
    ).toContain(SHAPE);
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...TAG_ONLY,
        source_key: TWO_PASS.source_key,
        family_id: FAMILY,
      }),
    ).toContain(SHAPE);
  });

  it('a key that is not the label key, or a family of another issue, fails', () => {
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...TWO_PASS,
        source_key: `${ORDER_KEY}|schools|${FAMILY}`,
      }),
    ).toContain('source_key must be the label key');
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...TWO_PASS,
        issue_id: 'schools',
        source_key: `${ORDER_KEY}|schools|${FAMILY}`,
      }),
    ).toContain('family_id must be a family of issue_id');
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...RULE,
        action_key: 'congress:119:hr:2102',
        source_key: 'congress:119:hr:2102|policing-justice|',
      }),
    ).toContain('executive_actions_source_key_check');
  });

  it('a rule label is on a 287(g) agreement and a pass label on an executive order', () => {
    const KIND = 'a rule label is on a rule kind, a pass label on an executive order';
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...RULE,
        action_key: ORDER_KEY,
        source_key: `${ORDER_KEY}|policing-justice|`,
      }),
    ).toContain(KIND);
    expect(
      messages(BExecutiveActionLabelSchema, {
        ...TAG_ONLY,
        action_key: SIGNED.key,
        source_key: `${SIGNED.key}|policing-justice|`,
      }),
    ).toContain(KIND);
  });

  it('no field holds a direction, and an unknown method fails', () => {
    expect(
      messages(BExecutiveActionLabelSchema, { ...TWO_PASS, yes_means: 'advances' }),
    ).not.toEqual([]);
    expect(
      messages(BExecutiveActionLabelSchema, { ...TWO_PASS, method: 'title_only' }),
    ).not.toEqual([]);
    expect(Object.keys(BExecutiveActionLabelSchema.shape)).not.toContain('yes_means');
  });
});

describe('the revision 25 records files', () => {
  it('are revision 19 then executive_action_labels, cut by scope', () => {
    expect([...RECORDS_FILES_R25]).toEqual([...RECORDS_FILES_R19, 'executive_action_labels']);
    expect(RECORDS_FILE_PART.executive_action_labels).toBe('scope');
    expect(RECORDS_ROW_SCHEMAS.executive_action_labels).toBe(BExecutiveActionLabelSchema);
    expect(EXECUTIVE_LABELS_REVISION).toBe(25);
    expect(EXECUTIVE_LABELS_REVISION).toBeLessThanOrEqual(BUNDLE_SCHEMA_REVISION);
  });
});
