import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  BExecutiveActionSchema,
  EXECUTIVE_ACTION_KINDS,
  EXECUTIVE_MEASURE_KINDS,
} from './records-executive-schemas.ts';
import {
  RECORDS_FILES_R16,
  RECORDS_FILES_R18,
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
