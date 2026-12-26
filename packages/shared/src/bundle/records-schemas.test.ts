import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BIssueFamilySchema,
  BMeasureLabelSchema,
  BMeasureSchema,
  BMeasureSponsorSchema,
  BMeasureVersionSchema,
  BMemberVoteSchema,
  BPersonDocumentSchema,
  BPersonQuoteSchema,
  BPositionClaimSchema,
  BPositionSummarySchema,
  BRecordBodyMemberSchema,
  BRecordBodySchema,
  BRollCallSchema,
  RECORDS_FILE_PART,
  RECORDS_FILES_R16,
  RECORDS_FILES_R18,
  RECORDS_FILES_R19,
  RECORDS_FILES_R25,
  RECORDS_FILES_R29,
  RECORDS_FILES_R7,
  RECORDS_ROW_SCHEMAS,
  ROLL_CALL_SOURCE_REVISION,
  rollCallSourceQuoteValid,
} from './records-schemas.ts';
import { BUNDLE_SCHEMA_REVISION, LOADER_SCHEMA_REVISION } from './common.ts';
import * as recordsSchemas from './records-schemas.ts';

// Fixture rows: state ZZ, person keys of the shape-only form; no real person or record.
const AT = '2026-11-16T12:00:00.000Z';
const DAY = '2026-11-01';
const SHA = 'a'.repeat(64);
const PERSON = 'bioguide:X000001';
const MEASURE = 'congress:119:hr:2102';
const VERSION = `${MEASURE}@eh`;
const FAMILY = 'rent-housing.limit-rent-increases';
const ROLL_CALL = 'house:119:2:323';
const QUOTE_KEY = `${PERSON}|rent-housing|0123456789abcdef`;

const BODY = {
  source_key: 'us-house',
  name: 'House',
  tier: 'congress',
  scope: 'US',
  state: null,
  office_type_ids: ['us-house'],
  jurisdiction_key: null,
  legistar_client: null,
  coverage: 'votes',
  coverage_reason: null,
  stage: 'directed',
  audit_status: 'passed',
  audited_on: DAY,
  listed_on: DAY,
  directed_on: DAY,
  window_from: '2023-01-03',
  as_of: DAY,
  composition: {
    since_year: 2023,
    measures_counted: 10,
    r_for_d_against: 4,
    d_for_r_against: 3,
    both_majorities: 3,
    procedural_only: 1,
    signed_on: null,
  },
  asymmetry: {
    as_of: DAY,
    by_yes_majority: [{ majority: 'democratic', labels: 5, audit_errors: 0, disputes_upheld: 0 }],
  },
  motion_rules: [
    {
      kind: 'passage',
      yes_relation: 'for_measure',
      counted: true,
      fast_track_statute: null,
      examples: ['On passage'],
    },
  ],
  motion_rules_version: '2026.1',
  minutes_url: null,
  source_url: 'https://clerk.house.gov/Votes',
  official_hosts: ['clerk.house.gov', '*.congress.gov'],
  sort: 1,
};
const STATE_BODY = {
  ...BODY,
  source_key: 'zz-house',
  name: 'Fixture House',
  tier: 'state',
  scope: 'ZZ',
  state: 'ZZ',
  office_type_ids: ['state-house'],
  stage: 'listed',
  audit_status: 'none',
  audited_on: null,
  directed_on: null,
};
const FAMILY_ROW = {
  source_key: FAMILY,
  issue_id: 'rent-housing',
  topic_name: 'Rent increases',
  issue_topic_name: 'Housing costs',
  effect_phrase: 'limit how much rent can rise each year',
  reverse_phrase: 'remove limits on how much rent can rise',
  outcome_name: 'limits on rent increases',
  exclusions: [],
  country: null,
  sort: 1,
  version: '2026.1',
  topic_name_es: null,
  issue_topic_name_es: null,
  effect_phrase_es: null,
  reverse_phrase_es: null,
  outcome_name_es: null,
};
const MEASURE_ROW = {
  source_key: MEASURE,
  slug: 'us-119-h-r-2102-084a3040',
  scope: 'US',
  body_key: 'us-house',
  session: '119',
  identifier: 'H.R. 2102',
  measure_type: 'bill',
  title: 'A fixture bill',
  source_url: 'https://www.congress.gov/bill/119th-congress/house-bill/2102',
  field_meta: {
    title: {
      source_url: 'https://www.congress.gov/bill/119th-congress/house-bill/2102',
      quote: 'A fixture bill',
      confidence: 'high',
      checked_at: AT,
    },
  },
};
const VERSION_ROW = {
  source_key: VERSION,
  measure_key: MEASURE,
  version_code: 'eh',
  version_date: DAY,
  text_basis: 'whole',
  text_sha256: SHA,
  text_chars: 1200,
  source_url: null,
};
const LABEL = {
  source_key: `${VERSION}|rent-housing|${FAMILY}`,
  version_key: VERSION,
  measure_key: MEASURE,
  issue_id: 'rent-housing',
  family_id: FAMILY,
  country: null,
  yes_means: 'advances',
  clean: 'clean',
  clean_quote: null,
  binding: true,
  quote: 'A fixture quote from the text.',
  quote_source: 'text',
  method: 'two_pass',
  status: 'audited',
  rubric_version: '2026.1',
  model: 'fixture-model',
  audited_on: DAY,
  checked_at: AT,
};
const SPONSOR = {
  source_key: `${MEASURE}|${PERSON}`,
  measure_key: MEASURE,
  person_key: PERSON,
  role: 'primary',
};
const ROLL = {
  source_key: ROLL_CALL,
  body_key: 'us-house',
  measure_key: MEASURE,
  version_key: VERSION,
  vote_date: DAY,
  session: '2',
  roll_number: '323',
  motion_text: 'On passage',
  kind: 'passage',
  yes_relation: 'for_measure',
  fast_track_statute: null,
  contest: 'contested',
  yes_count: 220,
  no_count: 210,
  present_count: 0,
  not_voting_count: 5,
  party_tallies: [
    { party: 'democratic', yes: 10, no: 200, other: 3 },
    { party: 'republican', yes: 210, no: 10, other: 2 },
  ],
  result: 'Passed',
  passed: true,
  not_counted_reason: null,
  source_url: 'https://clerk.house.gov/Votes/2026323',
  checked_at: AT,
};
const MEMBER_VOTE = {
  source_key: `${ROLL_CALL}|${PERSON}`,
  roll_call_key: ROLL_CALL,
  person_key: PERSON,
  option: 'yes',
};
const MEMBER = {
  source_key: `us-house|${PERSON}`,
  body_key: 'us-house',
  person_key: PERSON,
  office_key: null,
  first_day: '2023-01-03',
  last_day: null,
  is_current: true,
  roll_calls_in_service: 100,
  roll_calls_linked: 96,
  complete: true,
  votes_cast: 90,
};
const COUNTED = {
  type: 'roll_call',
  key: ROLL_CALL,
  label: LABEL.source_key,
  vote: 'yes',
  yes_means: 'advances',
  counted: true,
};
const CLAIM = {
  source_key: `${PERSON}|us-house|${FAMILY}|votes`,
  person_key: PERSON,
  body_key: 'us-house',
  office_key: null,
  issue_id: 'rent-housing',
  family_id: FAMILY,
  kind: 'votes',
  advances: { for: 5, of: 5, passed: 4 },
  reverses: { for: 0, of: 1, passed: 0 },
  k_side: 6,
  m_counted: 6,
  not_voting: 1,
  fast_track: 0,
  category: 'mostly_for',
  window: { from: '2023-03-01', to: '2026-10-01' },
  rule_version: 'r2',
  rubric_version: '2026.1',
  evidence: [
    COUNTED,
    { ...COUNTED, vote: 'absent', counted: false },
    { type: 'money', key: 'fec:2026:C99999903:C99999901:direct', counted: false },
  ],
};
const QUOTE = {
  source_key: QUOTE_KEY,
  person_key: PERSON,
  issue_id: 'rent-housing',
  roll_call_key: null,
  quote: 'A fixture quote on the topic.',
  source_kind: 'official_site',
  source_url: 'https://fixture.example.test/issues',
  page_date: DAY,
  checked_at: AT,
  replaced_by_key: null,
};
const LABEL_CHANGE = {
  source_key: `measure_label|${MEASURE}|2026-11-16|1`,
  subject_type: 'measure_label',
  subject_key: MEASURE,
  measure_key: MEASURE,
  entity_key: null,
  issue_id: 'rent-housing',
  old_value: null,
  new_value: {
    issue_id: 'rent-housing',
    family: FAMILY,
    yes_means: 'advances',
    clean: 'clean',
    status: 'tagged',
  },
  reason: 'new_text_version',
  report_id: null,
  changed_on: '2026-11-16',
};
const UUID = '0190f5c2-0000-7000-8000-000000000001';
const OVERRIDE_RESOLUTION = {
  source_key: UUID,
  override_id: UUID,
  target_type: 'member_vote',
  target_key: MEMBER_VOTE.source_key,
  source: 'repository',
};
const REPORT_RESOLUTION = {
  source_key: UUID,
  report_id: UUID,
  target_key: MEMBER_VOTE.source_key,
  source_check: 'source_differs',
  official_value: { option: 'no' },
  result: 'fixed',
  checked_at: AT,
};

const ETHICS_DOCUMENT = {
  source_key: 'doc:house-ethics:fixture-statement-1',
  person_key: PERSON,
  scope: 'US',
  family: 'ethics',
  kind: 'committee_statement',
  publisher: 'house-ethics',
  title: 'Statement of the Fixture Committee regarding Fixture Member One',
  quote: 'The Committee closed its review of Fixture Member One without further action.',
  report_year: null,
  filed_on: null,
  published_on: DAY,
  disposition: null,
  filing_type_code: null,
  document_url: 'https://ethics.example.test/statements/1.pdf',
  source_url: 'https://ethics.example.test/statements',
  match_basis: 'title_name',
  checked_at: AT,
  quote_text_sha256: SHA,
};
const DISCLOSURE_DOCUMENT = {
  ...ETHICS_DOCUMENT,
  source_key: 'doc:house-fd:10012345',
  family: 'financial_disclosure',
  kind: 'annual_report',
  publisher: 'house-fd',
  title: 'FD Original',
  quote: null,
  report_year: 2025,
  filed_on: '2026-05-15',
  published_on: null,
  filing_type_code: 'O',
  document_url: 'https://disclosures.example.test/2026/10012345.pdf',
  source_url: 'https://disclosures.example.test/2026FD.zip',
  match_basis: 'state_district_name',
  quote_text_sha256: null,
};

const VALID: Record<(typeof RECORDS_FILES_R16)[number], unknown> = {
  record_bodies: BODY,
  issue_families: FAMILY_ROW,
  measures: MEASURE_ROW,
  measure_versions: VERSION_ROW,
  measure_labels: LABEL,
  measure_sponsors: SPONSOR,
  roll_calls: ROLL,
  member_votes: MEMBER_VOTE,
  record_body_members: MEMBER,
  position_claims: CLAIM,
  person_quotes: QUOTE,
  label_changes: LABEL_CHANGE,
  override_resolutions: OVERRIDE_RESOLUTION,
  record_report_resolutions: REPORT_RESOLUTION,
  person_documents: ETHICS_DOCUMENT,
};

/** The issue messages of a failed parse; [] when it passes. */
function messages(schema: z.ZodType, row: unknown): string[] {
  const result = schema.safeParse(row);
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

describe('key sets equal the columns', () => {
  // Each table's columns minus id, created_at and retired_at, with uuid references named by key.
  const COLUMNS: [string, { shape: object }, string[]][] = [
    [
      'record_bodies',
      BRecordBodySchema,
      [
        'source_key',
        'name',
        'tier',
        'scope',
        'state',
        'office_type_ids',
        'jurisdiction_key',
        'legistar_client',
        'coverage',
        'coverage_reason',
        'stage',
        'audit_status',
        'audited_on',
        'listed_on',
        'directed_on',
        'window_from',
        'as_of',
        'composition',
        'asymmetry',
        'motion_rules',
        'motion_rules_version',
        'minutes_url',
        'source_url',
        'official_hosts',
        'sort',
      ],
    ],
    [
      'issue_families',
      BIssueFamilySchema,
      [
        'source_key',
        'issue_id',
        'topic_name',
        'issue_topic_name',
        'effect_phrase',
        'reverse_phrase',
        'outcome_name',
        'topic_name_es',
        'issue_topic_name_es',
        'effect_phrase_es',
        'reverse_phrase_es',
        'outcome_name_es',
        'exclusions',
        'country',
        'sort',
        'version',
      ],
    ],
    [
      'measures',
      BMeasureSchema,
      [
        'source_key',
        'slug',
        'scope',
        'body_key',
        'session',
        'identifier',
        'measure_type',
        'title',
        'source_url',
        'field_meta',
      ],
    ],
    [
      'measure_versions',
      BMeasureVersionSchema,
      [
        'source_key',
        'measure_key',
        'version_code',
        'version_date',
        'text_basis',
        'text_sha256',
        'text_chars',
        'source_url',
      ],
    ],
    [
      'measure_labels',
      BMeasureLabelSchema,
      [
        'source_key',
        'version_key',
        'measure_key',
        'issue_id',
        'family_id',
        'country',
        'yes_means',
        'clean',
        'clean_quote',
        'binding',
        'quote',
        'quote_source',
        'method',
        'status',
        'rubric_version',
        'model',
        'audited_on',
        'checked_at',
      ],
    ],
    [
      'measure_sponsors',
      BMeasureSponsorSchema,
      ['source_key', 'measure_key', 'person_key', 'role'],
    ],
    [
      'roll_calls',
      BRollCallSchema,
      [
        'source_key',
        'body_key',
        'measure_key',
        'version_key',
        'vote_date',
        'session',
        'roll_number',
        'motion_text',
        'kind',
        'yes_relation',
        'fast_track_statute',
        'contest',
        'yes_count',
        'no_count',
        'present_count',
        'not_voting_count',
        'party_tallies',
        'result',
        'passed',
        'not_counted_reason',
        'source_url',
        'checked_at',
        'read_from',
        'source_quote',
        'vote_basis',
      ],
    ],
    [
      'member_votes',
      BMemberVoteSchema,
      ['source_key', 'roll_call_key', 'person_key', 'option', 'vote_basis'],
    ],
    [
      'record_body_members',
      BRecordBodyMemberSchema,
      [
        'source_key',
        'body_key',
        'person_key',
        'office_key',
        'first_day',
        'last_day',
        'is_current',
        'roll_calls_in_service',
        'roll_calls_linked',
        'complete',
        'votes_cast',
      ],
    ],
    [
      'position_claims',
      BPositionClaimSchema,
      [
        'source_key',
        'person_key',
        'body_key',
        'office_key',
        'issue_id',
        'family_id',
        'kind',
        'advances',
        'reverses',
        'k_side',
        'm_counted',
        'not_voting',
        'fast_track',
        'category',
        'window',
        'rule_version',
        'rubric_version',
        'evidence',
      ],
    ],
    [
      'person_quotes',
      BPersonQuoteSchema,
      [
        'source_key',
        'person_key',
        'issue_id',
        'roll_call_key',
        'quote',
        'source_kind',
        'source_url',
        'page_date',
        'checked_at',
        'replaced_by_key',
      ],
    ],
    [
      'person_documents',
      BPersonDocumentSchema,
      [
        'source_key',
        'person_key',
        'scope',
        'family',
        'kind',
        'publisher',
        'title',
        'quote',
        'report_year',
        'filed_on',
        'published_on',
        'disposition',
        'filing_type_code',
        'document_url',
        'source_url',
        'match_basis',
        'checked_at',
        // bundle-only: the text the quote grounds in
        'quote_text_sha256',
      ],
    ],
  ];

  it('covers the twelve tables', () => {
    expect(COLUMNS).toHaveLength(12);
  });

  it.each(COLUMNS)('%s', (_table, schema, columns) => {
    expect(Object.keys(schema.shape).sort()).toEqual([...columns].sort());
  });
});

describe('no private field exists', () => {
  const PRIVATE = ['address', 'email', 'phone', 'street', 'contact', 'zip'];
  /** Every property name anywhere in the schema, nested objects, arrays and unions included. */
  function propertyNames(node: unknown, out: Set<string>): Set<string> {
    if (Array.isArray(node)) {
      node.forEach((child) => propertyNames(child, out));
    } else if (typeof node === 'object' && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties' && typeof value === 'object' && value !== null) {
          Object.keys(value).forEach((name) => out.add(name));
        }
        propertyNames(value, out);
      }
    }
    return out;
  }
  const exported: Record<string, unknown> = { ...recordsSchemas };
  const schemas = Object.entries(exported).filter(
    (entry): entry is [string, z.ZodType] => entry[1] instanceof z.ZodType,
  );

  it('the walk reaches every schema and nested keys', () => {
    expect(schemas.length).toBeGreaterThanOrEqual(14);
    const names = propertyNames(
      z.toJSONSchema(BPositionClaimSchema, { unrepresentable: 'any' }),
      new Set(),
    );
    expect(names.has('yes_means')).toBe(true);
  });

  it.each(schemas)('%s', (_name, schema) => {
    const names = [...propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any' }), new Set())];
    expect(names.filter((name) => PRIVATE.some((word) => name.includes(word)))).toEqual([]);
  });
});

describe('one valid row per schema parses', () => {
  it.each(RECORDS_FILES_R16.map((file) => [file]))('%s', (file) => {
    expect(messages(RECORDS_ROW_SCHEMAS[file], VALID[file])).toEqual([]);
  });

  it('the other valid forms parse', () => {
    expect(messages(BRecordBodySchema, STATE_BODY)).toEqual([]);
    expect(
      messages(BMeasureVersionSchema, {
        ...VERSION_ROW,
        source_key: `${MEASURE}@title`,
        version_code: 'title',
        text_basis: 'title',
        text_sha256: null,
        text_chars: null,
      }),
    ).toEqual([]);
    expect(
      messages(BMeasureLabelSchema, {
        ...LABEL,
        source_key: `${VERSION}|rent-housing|`,
        family_id: null,
        yes_means: null,
        clean: null,
        binding: null,
        rubric_version: null,
        quote_source: 'title',
        method: 'title_only',
        status: 'tagged',
        audited_on: null,
      }),
    ).toEqual([]);
    expect(
      messages(BPositionClaimSchema, {
        ...CLAIM,
        kind: 'sponsorship',
        source_key: `${PERSON}|us-house|${FAMILY}|sponsorship`,
        advances: { for: 2, of: 2, passed: 1 },
        reverses: { for: 0, of: 0, passed: 0 },
        k_side: 2,
        m_counted: 2,
        not_voting: 0,
        category: null,
        evidence: [
          {
            type: 'measure',
            key: MEASURE,
            label: LABEL.source_key,
            yes_means: 'advances',
            counted: true,
          },
        ],
      }),
    ).toEqual([]);
  });

  it('every schema is strict', () => {
    for (const file of RECORDS_FILES_R16) {
      const row = VALID[file] as Record<string, unknown>;
      expect(RECORDS_ROW_SCHEMAS[file].safeParse({ ...row, extra: 1 }).success, file).toBe(false);
    }
  });

  it('a measure whose slug is not a slug fails on its slug', () => {
    const result = BMeasureSchema.safeParse({ ...MEASURE_ROW, slug: 'US 119 H.R. 2102' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path)).toEqual([['slug']]);
  });

  it('a claim with no evidence fails', () => {
    expect(BPositionClaimSchema.safeParse({ ...CLAIM, evidence: [] }).success).toBe(false);
  });
});

type Case = [string, z.ZodType, unknown];
function failsWith(cases: Case[]): void {
  it.each(cases)('%s', (name, schema, row) => {
    expect(messages(schema, row)).toEqual([name]);
  });
}

describe('body refinements', () => {
  failsWith([
    ['record_bodies_scope_check', BRecordBodySchema, { ...BODY, scope: 'NC' }],
    [
      'record_bodies_scope_check',
      BRecordBodySchema,
      { ...STATE_BODY, source_key: 'nc-house', state: 'WA', scope: 'WA' },
    ],
    [
      'record_bodies_scope_check',
      BRecordBodySchema,
      { ...STATE_BODY, tier: 'local', jurisdiction_key: 'zz-fixture-city', legistar_client: null },
    ],
    [
      'record_bodies_stage_coverage_check',
      BRecordBodySchema,
      { ...STATE_BODY, coverage: 'no_vote_data', coverage_reason: 'A fixture gap' },
    ],
    ['record_bodies_directed_check', BRecordBodySchema, { ...BODY, audit_status: 'in_progress' }],
    [
      'record_bodies_local_check',
      BRecordBodySchema,
      {
        ...BODY,
        source_key: 'legistar:fixture',
        tier: 'local',
        scope: 'ZZ',
        state: 'ZZ',
        jurisdiction_key: 'zz-fixture-city',
        legistar_client: 'fixture',
      },
    ],
    ['record_bodies_dates_check', BRecordBodySchema, { ...BODY, directed_on: null }],
    ['record_bodies_dates_check', BRecordBodySchema, { ...STATE_BODY, listed_on: null }],
  ]);
});

describe('family, measure and version refinements', () => {
  failsWith([
    ['issue_families_source_key_check', BIssueFamilySchema, { ...FAMILY_ROW, issue_id: 'climate' }],
    [
      'measures_source_key_check',
      BMeasureSchema,
      { ...MEASURE_ROW, source_key: 'congress:119:HR:2102' },
    ],
    ['scope must be the measure key scope', BMeasureSchema, { ...MEASURE_ROW, scope: 'ZZ' }],
    [
      'scope must be the measure key scope',
      BMeasureSchema,
      {
        ...MEASURE_ROW,
        source_key: 'openstates:ocd-bill/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b',
        scope: 'US',
      },
    ],
    [
      'field_meta keys are title and identifier',
      BMeasureSchema,
      { ...MEASURE_ROW, field_meta: { session: MEASURE_ROW.field_meta.title } },
    ],
    [
      'source_key must be the measure key and version code',
      BMeasureVersionSchema,
      { ...VERSION_ROW, version_code: 'ih' },
    ],
    [
      'measure_versions_text_check',
      BMeasureVersionSchema,
      { ...VERSION_ROW, text_basis: 'title', source_key: VERSION },
    ],
    ['measure_versions_text_check', BMeasureVersionSchema, { ...VERSION_ROW, text_chars: null }],
  ]);
});

describe('label and sponsor refinements', () => {
  failsWith([
    [
      'measure_labels_method_shape_check',
      BMeasureLabelSchema,
      { ...LABEL, source_key: `${VERSION}|rent-housing|`, family_id: null },
    ],
    ['measure_labels_mixed_check', BMeasureLabelSchema, { ...LABEL, clean: 'mixed' }],
    ['measure_labels_audited_check', BMeasureLabelSchema, { ...LABEL, audited_on: null }],
    ['measure_labels_audited_check', BMeasureLabelSchema, { ...LABEL, status: 'tagged' }],
    [
      'source_key must be the label key',
      BMeasureLabelSchema,
      { ...LABEL, source_key: `${VERSION}|rent-housing|` },
    ],
    [
      'version_key must be a version of measure_key',
      BMeasureLabelSchema,
      { ...LABEL, measure_key: 'congress:119:hr:2103' },
    ],
    [
      'family_id must be a family of issue_id',
      BMeasureLabelSchema,
      {
        ...LABEL,
        source_key: `${VERSION}|rent-housing|climate.fixture-family`,
        family_id: 'climate.fixture-family',
      },
    ],
    [
      'source_key must be the sponsor key',
      BMeasureSponsorSchema,
      { ...SPONSOR, source_key: `${MEASURE}|bioguide:X000002` },
    ],
  ]);
});

describe('roll-call and member refinements', () => {
  failsWith([
    ['roll_calls_source_key_check', BRollCallSchema, { ...ROLL, source_key: 'assembly:119:2:323' }],
    ['roll_calls_kind_relation_check', BRollCallSchema, { ...ROLL, yes_relation: 'none' }],
    ['roll_calls_fast_track_check', BRollCallSchema, { ...ROLL, fast_track_statute: 'war_powers' }],
    ['roll_calls_contest_rule_check', BRollCallSchema, { ...ROLL, yes_count: 95, no_count: 5 }],
    [
      'roll_calls_reason_rule_check',
      BRollCallSchema,
      { ...ROLL, kind: 'procedure', yes_relation: 'none' },
    ],
    ['roll_calls_reason_rule_check', BRollCallSchema, { ...ROLL, version_key: null }],
    [
      'roll_calls_reason_rule_check',
      BRollCallSchema,
      { ...ROLL, not_counted_reason: 'no_version' },
    ],
    [
      'version_key must be a version of measure_key',
      BRollCallSchema,
      { ...ROLL, version_key: 'congress:119:hr:2103@eh' },
    ],
    [
      'party_tallies must be in party byte order with no party twice',
      BRollCallSchema,
      { ...ROLL, party_tallies: [...ROLL.party_tallies].reverse() },
    ],
    [
      'party_tallies must be in party byte order with no party twice',
      BRollCallSchema,
      { ...ROLL, party_tallies: [ROLL.party_tallies[0], ROLL.party_tallies[0]] },
    ],
    [
      'source_key must be the member vote key',
      BMemberVoteSchema,
      { ...MEMBER_VOTE, source_key: `house:119:2:324|${PERSON}` },
    ],
    [
      'record_body_members_complete_check',
      BRecordBodyMemberSchema,
      { ...MEMBER, roll_calls_linked: 94, votes_cast: 90 },
    ],
    [
      'record_body_members_days_check',
      BRecordBodyMemberSchema,
      { ...MEMBER, last_day: '2022-12-31', is_current: false },
    ],
    [
      'record_body_members_current_check',
      BRecordBodyMemberSchema,
      { ...MEMBER, is_current: false },
    ],
    ['record_body_members_counts_check', BRecordBodyMemberSchema, { ...MEMBER, votes_cast: 97 }],
    [
      'source_key must be the body member key',
      BRecordBodyMemberSchema,
      { ...MEMBER, source_key: `us-senate|${PERSON}` },
    ],
  ]);

  it('a lopsided and a unanimous roll call with their reasons parse', () => {
    expect(
      messages(BRollCallSchema, {
        ...ROLL,
        contest: 'lopsided',
        yes_count: 95,
        no_count: 5,
        not_counted_reason: 'not_contested',
      }),
    ).toEqual([]);
    expect(
      messages(BRollCallSchema, {
        ...ROLL,
        kind: 'procedure',
        yes_relation: 'none',
        contest: 'unanimous',
        yes_count: 100,
        no_count: 0,
        not_counted_reason: 'motion_kind',
      }),
    ).toEqual([]);
  });
});

// D-942 O-Q: a roll call read from a body's published minutes carries its vote sentence.
describe('the minutes source of a roll call', () => {
  const QUOTE =
    'On the motion to adopt the fixture ordinance, Fixture Member 1 and Fixture Member 2 voted aye.';
  const SOURCE_CHECK = 'roll_calls_source_quote_check';

  it('a structured row with a quote is refused', () => {
    expect(
      messages(BRollCallSchema, { ...ROLL, read_from: 'structured', source_quote: QUOTE }),
    ).toEqual([SOURCE_CHECK]);
    expect(messages(BRollCallSchema, { ...ROLL, source_quote: QUOTE })).toEqual([SOURCE_CHECK]);
  });

  it('a minutes row without a quote is refused', () => {
    expect(
      messages(BRollCallSchema, { ...ROLL, read_from: 'minutes', source_quote: null }),
    ).toEqual([SOURCE_CHECK]);
    expect(messages(BRollCallSchema, { ...ROLL, read_from: 'minutes' })).toEqual([SOURCE_CHECK]);
  });

  it('a minutes quote of 19 or 1,201 characters is refused', () => {
    for (const quote of ['x'.repeat(19), 'x'.repeat(1201)]) {
      expect(
        BRollCallSchema.safeParse({ ...ROLL, read_from: 'minutes', source_quote: quote }).success,
        String(quote.length),
      ).toBe(false);
    }
  });

  it('a quote counts characters as the database does', () => {
    // Ten characters outside the basic plane are twenty UTF-16 units but ten characters.
    const short = '\u{1F5F3}'.repeat(10);
    expect(short).toHaveLength(20);
    expect(rollCallSourceQuoteValid({ read_from: 'minutes', source_quote: short })).toBe(false);
    expect(
      BRollCallSchema.safeParse({ ...ROLL, read_from: 'minutes', source_quote: short }).success,
    ).toBe(false);
    expect(rollCallSourceQuoteValid({ read_from: 'minutes', source_quote: 'x'.repeat(20) })).toBe(
      true,
    );
    expect(rollCallSourceQuoteValid({ read_from: 'minutes', source_quote: 'x'.repeat(1200) })).toBe(
      true,
    );
  });

  it('a quote holding a NUL character or another source is refused', () => {
    expect(
      BRollCallSchema.safeParse({
        ...ROLL,
        read_from: 'minutes',
        source_quote: `${QUOTE}\u0000`,
      }).success,
    ).toBe(false);
    expect(
      BRollCallSchema.safeParse({ ...ROLL, read_from: 'agenda', source_quote: QUOTE }).success,
    ).toBe(false);
  });

  it('both valid forms parse, and a row of an earlier revision reads as structured', () => {
    expect(
      messages(BRollCallSchema, { ...ROLL, read_from: 'structured', source_quote: null }),
    ).toEqual([]);
    expect(
      messages(BRollCallSchema, { ...ROLL, read_from: 'minutes', source_quote: QUOTE }),
    ).toEqual([]);
    for (const quote of ['x'.repeat(20), 'x'.repeat(1200)]) {
      expect(
        messages(BRollCallSchema, { ...ROLL, read_from: 'minutes', source_quote: quote }),
      ).toEqual([]);
    }
    expect('read_from' in ROLL || 'source_quote' in ROLL).toBe(false);
    expect(messages(BRollCallSchema, ROLL)).toEqual([]);
    expect(rollCallSourceQuoteValid({})).toBe(true);
  });

  it('the fields arrive at the current revision, which the loader accepts', () => {
    expect(ROLL_CALL_SOURCE_REVISION).toBe(27);
    expect(ROLL_CALL_SOURCE_REVISION).toBeLessThanOrEqual(BUNDLE_SCHEMA_REVISION);
    expect(BUNDLE_SCHEMA_REVISION).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
  });

  it('distinguishes named roll-call votes from tally-derived votes on strict schemas', () => {
    for (const basis of ['named', 'tally_derived'] as const) {
      expect(messages(BRollCallSchema, { ...ROLL, vote_basis: basis })).toEqual([]);
      expect(messages(BMemberVoteSchema, { ...MEMBER_VOTE, vote_basis: basis })).toEqual([]);
    }
    expect(BRollCallSchema.safeParse({ ...ROLL, vote_basis: 'inferred' }).success).toBe(false);
    expect(BMemberVoteSchema.safeParse({ ...MEMBER_VOTE, vote_basis: 'voice' }).success).toBe(
      false,
    );
  });
});

describe('claim refinements', () => {
  failsWith([
    ['position_claims_k_check', BPositionClaimSchema, { ...CLAIM, k_side: 5 }],
    ['position_claims_m_check', BPositionClaimSchema, { ...CLAIM, m_counted: 7, k_side: 6 }],
    [
      'position_claims_counts_check',
      BPositionClaimSchema,
      { ...CLAIM, advances: { for: 5, of: 5, passed: 6 } },
    ],
    [
      'position_claims_evidence_floor_check',
      BPositionClaimSchema,
      {
        ...CLAIM,
        advances: { for: 0, of: 0, passed: 0 },
        reverses: { for: 0, of: 0, passed: 0 },
        k_side: 0,
        m_counted: 0,
        not_voting: 0,
        category: null,
      },
    ],
    [
      'position_claims_category_rule_check',
      BPositionClaimSchema,
      {
        ...CLAIM,
        advances: { for: 4, of: 4, passed: 3 },
        reverses: { for: 0, of: 0, passed: 0 },
        k_side: 4,
        m_counted: 4,
      },
    ],
    [
      'position_claims_category_rule_check',
      BPositionClaimSchema,
      { ...CLAIM, category: 'mostly_against' },
    ],
    [
      'position_claims_sponsorship_check',
      BPositionClaimSchema,
      {
        ...CLAIM,
        kind: 'sponsorship',
        source_key: `${PERSON}|us-house|${FAMILY}|sponsorship`,
        advances: { for: 6, of: 6, passed: 4 },
        reverses: { for: 0, of: 0, passed: 0 },
        not_voting: 1,
        category: null,
      },
    ],
    [
      'position_claims_window_check',
      BPositionClaimSchema,
      { ...CLAIM, window: { from: '2026-10-01', to: '2023-03-01' } },
    ],
    [
      'position_claim_evidence_absence_check',
      BPositionClaimSchema,
      { ...CLAIM, evidence: [{ ...COUNTED, vote: 'yes', counted: false }] },
    ],
    [
      'position_claim_evidence_counted_check',
      BPositionClaimSchema,
      { ...CLAIM, evidence: [{ ...COUNTED, vote: 'present' }] },
    ],
    [
      'position_claim_evidence_counted_check',
      BPositionClaimSchema,
      { ...CLAIM, evidence: [{ ...COUNTED, yes_means: null }] },
    ],
    [
      'source_key must be the claim key',
      BPositionClaimSchema,
      { ...CLAIM, source_key: `${PERSON}|us-house|${FAMILY}|sponsorship` },
    ],
    [
      'family_id must be a family of issue_id',
      BPositionClaimSchema,
      { ...CLAIM, issue_id: 'climate' },
    ],
  ]);
});

describe('a sponsorship claim with a category', () => {
  it('fails the sponsorship and the category rule', () => {
    expect(
      messages(BPositionClaimSchema, {
        ...CLAIM,
        kind: 'sponsorship',
        source_key: `${PERSON}|us-house|${FAMILY}|sponsorship`,
        advances: { for: 6, of: 6, passed: 4 },
        reverses: { for: 0, of: 0, passed: 0 },
        not_voting: 0,
      }),
    ).toEqual(['position_claims_category_rule_check', 'position_claims_sponsorship_check']);
  });
});

describe('quote refinements', () => {
  failsWith([
    ['person_quotes_replaced_check', BPersonQuoteSchema, { ...QUOTE, replaced_by_key: QUOTE_KEY }],
    [
      'source_key must be the quote key',
      BPersonQuoteSchema,
      { ...QUOTE, source_key: `${PERSON}|climate|0123456789abcdef` },
    ],
    [
      'source_key must be the quote key',
      BPersonQuoteSchema,
      { ...QUOTE, source_key: `${PERSON}|rent-housing|0123456789ABCDEF` },
    ],
    [
      'source_key must be the quote key',
      BPersonQuoteSchema,
      { ...QUOTE, source_key: `${PERSON}|rent-housing|x|0123456789abcdef` },
    ],
  ]);

  it('a quote replaced by a newer one parses', () => {
    expect(
      messages(BPersonQuoteSchema, {
        ...QUOTE,
        replaced_by_key: `${PERSON}|rent-housing|fedcba9876543210`,
      }),
    ).toEqual([]);
  });
});

describe('person document refinements', () => {
  it('a financial disclosure row and a state final order parse', () => {
    expect(messages(BPersonDocumentSchema, DISCLOSURE_DOCUMENT)).toEqual([]);
    expect(
      messages(BPersonDocumentSchema, {
        ...ETHICS_DOCUMENT,
        source_key: 'doc:wa-pdc-enforcement:12345',
        publisher: 'wa-pdc-enforcement',
        scope: 'WA',
        kind: 'state_final_order',
        disposition: 'Stipulation and order entered',
        match_basis: 'reviewed_alias',
      }),
    ).toEqual([]);
  });

  failsWith([
    [
      'person_documents_quote_check',
      BPersonDocumentSchema,
      { ...ETHICS_DOCUMENT, quote: null, quote_text_sha256: null },
    ],
    [
      'person_documents_quote_check',
      BPersonDocumentSchema,
      { ...ETHICS_DOCUMENT, quote: 'Too short a quote.' },
    ],
    [
      'person_documents_quote_check',
      BPersonDocumentSchema,
      {
        ...DISCLOSURE_DOCUMENT,
        quote: 'A disclosure never carries a sentence of the filing.',
        quote_text_sha256: SHA,
      },
    ],
    [
      'person_documents_kind_check',
      BPersonDocumentSchema,
      { ...DISCLOSURE_DOCUMENT, kind: 'committee_report' },
    ],
    [
      'person_documents_disposition_check',
      BPersonDocumentSchema,
      { ...ETHICS_DOCUMENT, disposition: 'Dismissed' },
    ],
    [
      'source_key must be the document key of its publisher',
      BPersonDocumentSchema,
      { ...ETHICS_DOCUMENT, source_key: 'doc:senate-ethics:fixture-statement-1' },
    ],
    [
      'person_documents_source_key_check',
      BPersonDocumentSchema,
      { ...ETHICS_DOCUMENT, source_key: 'doc:house-ethics:a/b' },
    ],
    [
      'quote_text_sha256 must name the text of a quote, and only then',
      BPersonDocumentSchema,
      { ...ETHICS_DOCUMENT, quote_text_sha256: null },
    ],
  ]);

  it('an ethics row without a quote is refused', () => {
    expect(BPersonDocumentSchema.safeParse({ ...ETHICS_DOCUMENT, quote: null }).success).toBe(
      false,
    );
  });

  it('a disclosure row with a quote is refused', () => {
    expect(
      BPersonDocumentSchema.safeParse({
        ...DISCLOSURE_DOCUMENT,
        quote: 'A disclosure never carries a sentence of the filing.',
      }).success,
    ).toBe(false);
  });

  it('an http URL is refused', () => {
    for (const field of ['document_url', 'source_url'] as const) {
      const row = { ...DISCLOSURE_DOCUMENT, [field]: 'http://disclosures.example.test/a.pdf' };
      expect(BPersonDocumentSchema.safeParse(row).success, field).toBe(false);
    }
  });

  it('an unknown kind is refused', () => {
    for (const kind of ['gift_travel_report', 'score', '']) {
      expect(BPersonDocumentSchema.safeParse({ ...ETHICS_DOCUMENT, kind }).success, kind).toBe(
        false,
      );
    }
  });

  it('no field holds an amount, an asset or a transaction', () => {
    const names = Object.keys(BPersonDocumentSchema.shape);
    for (const word of ['amount', 'cents', 'asset', 'transaction', 'value', 'spouse']) {
      expect(
        names.filter((name) => name.includes(word)),
        word,
      ).toEqual([]);
    }
  });
});

describe('files and parts', () => {
  it('RECORDS_FILES_R7 has 14 names in load order', () => {
    expect([...RECORDS_FILES_R7]).toEqual([
      'record_bodies',
      'issue_families',
      'measures',
      'measure_versions',
      'measure_labels',
      'measure_sponsors',
      'roll_calls',
      'member_votes',
      'record_body_members',
      'position_claims',
      'person_quotes',
      'label_changes',
      'override_resolutions',
      'record_report_resolutions',
    ]);
  });

  it('each file is cut by its part', () => {
    const byPart = (part: string) =>
      RECORDS_FILES_R7.filter((file) => RECORDS_FILE_PART[file] === part);
    expect(byPart('measure')).toEqual([
      'measures',
      'measure_versions',
      'measure_labels',
      'measure_sponsors',
    ]);
    expect(byPart('body')).toEqual([
      'roll_calls',
      'member_votes',
      'record_body_members',
      'position_claims',
    ]);
    expect(byPart('none')).toHaveLength(6);
  });

  it('RECORDS_FILES_R16 is revision 7 then person_documents, unparted', () => {
    expect([...RECORDS_FILES_R16]).toEqual([...RECORDS_FILES_R7, 'person_documents']);
    expect(RECORDS_FILE_PART.person_documents).toBe('none');
  });

  it('RECORDS_FILES_R19 is revision 18 then the committees, their seats and attendance', () => {
    expect([...RECORDS_FILES_R19]).toEqual([
      ...RECORDS_FILES_R18,
      'record_committees',
      'committee_seats',
      'member_attendance',
    ]);
    expect(RECORDS_FILE_PART.record_committees).toBe('scope');
    expect(RECORDS_FILE_PART.committee_seats).toBe('scope');
    expect(RECORDS_FILE_PART.member_attendance).toBe('body');
  });

  it('every name has a schema', () => {
    expect(Object.keys(RECORDS_ROW_SCHEMAS)).toEqual([...RECORDS_FILES_R29]);
    expect(Object.keys(RECORDS_FILE_PART)).toEqual([...RECORDS_FILES_R29]);
  });

  it('RECORDS_FILES_R29 is revision 25 then the unparted position summaries', () => {
    expect([...RECORDS_FILES_R29]).toEqual([...RECORDS_FILES_R25, 'position_summaries']);
    expect(RECORDS_FILE_PART.position_summaries).toBe('none');
  });
});

describe('BPositionSummarySchema', () => {
  const row = {
    source_key: 'fixture-person|rent-housing',
    person_key: 'fixture-person',
    issue_id: 'rent-housing',
    input_hash: 'a'.repeat(64),
    tier: 1,
    model: 'fixture-model',
    prompt_version: 'summary-v1',
    generated_at: '2026-12-01T05:00:00.000Z',
    sentences: [{ text: 'A fixture sentence.', cites: ['fixture-cite-key'] }],
  };

  it('a summary row parses', () => {
    expect(BPositionSummarySchema.parse(row)).toEqual(row);
  });

  it('refuses a source key that is not the person and the issue', () => {
    expect(
      BPositionSummarySchema.safeParse({ ...row, source_key: 'other|rent-housing' }).success,
    ).toBe(false);
  });

  it('refuses a tier outside 1 to 4, a hash that is not SHA-256 and an id', () => {
    expect(BPositionSummarySchema.safeParse({ ...row, tier: 5 }).success).toBe(false);
    expect(BPositionSummarySchema.safeParse({ ...row, tier: 0 }).success).toBe(false);
    expect(BPositionSummarySchema.safeParse({ ...row, input_hash: 'A'.repeat(64) }).success).toBe(
      false,
    );
    expect(BPositionSummarySchema.safeParse({ ...row, id: 'x' }).success).toBe(false);
  });

  it('refuses no sentence, five sentences, a sentence with no cite and an extra key', () => {
    const sentence = row.sentences[0];
    expect(BPositionSummarySchema.safeParse({ ...row, sentences: [] }).success).toBe(false);
    expect(
      BPositionSummarySchema.safeParse({ ...row, sentences: Array(5).fill(sentence) }).success,
    ).toBe(false);
    expect(
      BPositionSummarySchema.safeParse({ ...row, sentences: [{ text: 'No cite.', cites: [] }] })
        .success,
    ).toBe(false);
    expect(
      BPositionSummarySchema.safeParse({
        ...row,
        sentences: [{ ...sentence, note: 'extra' }],
      }).success,
    ).toBe(false);
  });
});
