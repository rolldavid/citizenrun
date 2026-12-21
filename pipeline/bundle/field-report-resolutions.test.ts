import { BFieldReportResolutionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CLERK_CONTEST,
  CLERK_GENERAL,
  CLERK_TRACK,
  OFFICE_BOARD,
  OFFICE_CLERK,
  reportId,
} from '../extract/__fixtures__/field-reports/zz-world.ts';
import type {
  FieldReportEvidence,
  FieldReportRecord,
  FieldReportState,
  FieldReportStatus,
} from '../extract/field-reports.ts';
import { FieldReportStateSchema } from '../extract/field-reports.ts';
import { NoticeRowSchema } from '../extract/stage6-files.ts';
import { resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import {
  fieldReportFacts,
  fieldReportNotices,
  resolutionRows,
} from './field-report-resolutions.ts';
import type { MergedValue } from './field-report-resolutions.ts';

const UNIT = 'a'.repeat(64);
const URL = 'https://www.fixturecounty.example/fees';
const NOW = new Date('2027-02-02T12:00:00.000Z');

function evidence(overrides: Partial<FieldReportEvidence> = {}): FieldReportEvidence {
  return {
    table: 'offices',
    key: OFFICE_CLERK,
    ref_key: OFFICE_CLERK,
    unit_sha256: UNIT,
    column: 'filing_fee_cents',
    kind: 'field_report',
    value: 5000,
    source_url: URL,
    quote: 'Filing fee: $50.00',
    checked_at: '2027-02-01T12:00:00.000Z',
    ...overrides,
  };
}

function record(
  n: number,
  status: FieldReportStatus,
  entries: readonly FieldReportEvidence[] = [evidence()],
  overrides: Partial<FieldReportRecord> = {},
): FieldReportRecord {
  return {
    report_id: reportId(n),
    office_slug: OFFICE_CLERK,
    state: 'ZZ',
    field: 'filing_fee_cents',
    export_key: 'field-reports/2027-01-31/fixture-export-1.ndjson.gz',
    reported_at: '2027-01-31T12:00:00.000Z',
    status,
    reason: null,
    host: 'www.fixturecounty.example',
    url: URL,
    final_url: URL,
    attempts: 0,
    texts: [UNIT],
    refs: [
      {
        ref: 'o1',
        kind: 'office',
        key: OFFICE_CLERK,
        label: 'County Clerk, Fixture County, 1 seat',
      },
    ],
    fields: ['filing_fee'],
    evidence: [...entries],
    updated_at: '2027-02-01T12:00:00.000Z',
    supported_at: '2027-02-01T12:00:00.000Z',
    ...overrides,
  };
}

function stateOf(...records: FieldReportRecord[]): FieldReportState {
  return FieldReportStateSchema.parse({
    version: 1,
    exports_read: [],
    reports: Object.fromEntries(records.map((r) => [r.report_id, r])),
    texts: {},
  });
}

/** Merged values from a table of `<table>|<key>|<column>` to value; a row exists for each key named. */
function merged(values: Readonly<Record<string, unknown>>): MergedValue {
  const rows = new Set(Object.keys(values).map((k) => k.split('|').slice(0, -1).join('|')));
  return (table, key, column) => {
    if (!rows.has(`${table}|${key}`)) return undefined;
    return values[`${table}|${key}|${column}`] ?? null;
  };
}

const OFFICES = new Set([OFFICE_CLERK, OFFICE_BOARD]);

describe('field-report facts and notices', () => {
  it('facts come from supported, resolved and not_supported reports', () => {
    const state = stateOf(
      record(1, 'supported'),
      record(2, 'resolved', [evidence({ value: 6000 })]),
      record(3, 'not_supported', [evidence({ value: 7000 })]),
      record(4, 'queued', [], { supported_at: null }),
      record(5, 'no_value', [evidence({ value: 8000 })], { supported_at: null }),
      record(6, 'host_not_allowed', [evidence({ value: 9000 })], { url: null, supported_at: null }),
    );
    const facts = fieldReportFacts(state);
    expect(facts.map((f) => f.value)).toEqual([5000, 6000, 7000]);
    expect(facts[0]).toEqual({
      table: 'offices',
      key: OFFICE_CLERK,
      field: 'filing_fee_cents',
      value: 5000,
      evidence: {
        kind: 'field_report',
        value: 5000,
        source_url: URL,
        quote: 'Filing fee: $50.00',
        rule_citation: null,
        checked_at: '2027-02-01T12:00:00.000Z',
      },
      origin: 's06-extract',
    });
  });

  it('dates become scraped notices', () => {
    const dates = [
      evidence({
        table: 'filing_tracks',
        key: CLERK_TRACK,
        ref_key: CLERK_CONTEST,
        column: 'closes_on',
        kind: 'notice',
        value: '2027-03-04',
        quote: 'Declarations must be filed by March 4, 2027.',
      }),
      evidence({
        table: 'elections',
        key: CLERK_GENERAL,
        ref_key: CLERK_CONTEST,
        column: 'election_date',
        kind: 'notice',
        value: '2027-11-02',
        quote: 'The general election is November 2, 2027.',
      }),
      // A second track of the same contest key gives the same notice row: given once.
      evidence({
        table: 'filing_tracks',
        key: `${CLERK_GENERAL}|write_in`,
        ref_key: CLERK_CONTEST,
        column: 'closes_on',
        kind: 'notice',
        value: '2027-03-04',
        quote: 'Declarations must be filed by March 4, 2027.',
      }),
    ];
    const state = stateOf(record(1, 'supported', dates, { field: 'filing_deadline' }));
    expect(fieldReportFacts(state)).toEqual([]);
    const notices = fieldReportNotices(state);
    expect(notices).toEqual([
      {
        ref_kind: 'contest',
        ref_key: CLERK_CONTEST,
        unit_sha256: UNIT,
        url: URL,
        field: 'filing_closes',
        value: '2027-03-04',
        election_date: null,
        evidence_kind: 'notice',
        quote: 'Declarations must be filed by March 4, 2027.',
        checked_at: '2027-02-01T12:00:00.000Z',
      },
      expect.objectContaining({ field: 'election_date', value: '2027-11-02' }),
    ]);
    for (const notice of notices) expect(NoticeRowSchema.parse(notice)).toEqual(notice);
  });
});

describe('resolution rows', () => {
  it('a row when the merged value equals', () => {
    const state = stateOf(record(1, 'supported'));
    expect(
      resolutionRows(
        state,
        merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 5000 }),
        OFFICES,
      ),
    ).toEqual([
      {
        source_key: reportId(1),
        report_id: reportId(1),
        office_key: OFFICE_CLERK,
        field: 'filing_fee_cents',
      },
    ]);
  });

  it('a row for a resolved report while its value holds, none for a not-supported one', () => {
    const state = stateOf(record(1, 'resolved'), record(2, 'not_supported'));
    const rows = resolutionRows(
      state,
      merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 5000 }),
      OFFICES,
    );
    expect(rows.map((r) => r.report_id)).toEqual([reportId(1)]);
  });

  it('no row when the merged value differs', () => {
    const state = stateOf(record(1, 'supported'));
    expect(
      resolutionRows(
        state,
        merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 7500 }),
        OFFICES,
      ),
    ).toEqual([]);
    expect(
      resolutionRows(state, merged({ [`offices|${OFFICE_CLERK}|seats`]: 1 }), OFFICES),
    ).toEqual([]);
  });

  it('a whole-office report needs every value to hold', () => {
    const state = stateOf(
      record(
        1,
        'supported',
        [
          evidence(),
          evidence({ column: 'signatures_required', value: 25, quote: '25 signatures' }),
        ],
        { field: null },
      ),
    );
    const differing = merged({
      [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 5000,
      [`offices|${OFFICE_CLERK}|signatures_required`]: 50,
    });
    expect(resolutionRows(state, differing, OFFICES)).toEqual([]);
    const holding = merged({
      [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 5000,
      [`offices|${OFFICE_CLERK}|signatures_required`]: 25,
    });
    expect(resolutionRows(state, holding, OFFICES).map((r) => r.field)).toEqual([null]);
  });

  it('list values compare as sets', () => {
    const state = stateOf(
      record(1, 'supported', [
        evidence({ column: 'benefits', value: ['retirement', 'health'], quote: 'Benefits' }),
      ]),
    );
    expect(
      resolutionRows(
        state,
        merged({ [`offices|${OFFICE_CLERK}|benefits`]: ['health', 'retirement'] }),
        OFFICES,
      ),
    ).toHaveLength(1);
  });

  it('no row for an office the bundle lacks', () => {
    const state = stateOf(record(1, 'supported'));
    expect(
      resolutionRows(
        state,
        merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 5000 }),
        new Set([OFFICE_BOARD]),
      ),
    ).toEqual([]);
  });

  it('rows parse and sort', () => {
    const ids = [7, 3, 11, 1];
    const state = stateOf(...ids.map((n) => record(n, 'supported')));
    const rows = resolutionRows(
      state,
      merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: 5000 }),
      OFFICES,
    );
    for (const row of rows) expect(BFieldReportResolutionSchema.parse(row)).toEqual(row);
    const keys = rows.map((r) => r.source_key);
    expect(keys).toEqual([...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    expect(keys).toHaveLength(4);
  });
});

describe('the report against other evidence (PIPE-confidence)', () => {
  it('a statute value beats the report', () => {
    const state = stateOf(record(1, 'supported', [evidence({ value: 7500 })]));
    const statute: Evidence = {
      kind: 'statute',
      value: 5000,
      source_url: 'https://law.fixture.example.gov/24.050',
      quote: 'The filing fee is fifty dollars.',
      rule_citation: 'ZZ Fixture Code 24.050',
      checked_at: '2026-06-01T12:00:00.000Z',
    };
    const facts = fieldReportFacts(state);
    const result = resolve('filing_fee_cents', [statute, ...facts.map((f) => f.evidence)], NOW);
    expect(result.value).toBe(5000);
    expect(result.conflict?.map((e) => [e.kind, e.value])).toEqual([['field_report', 7500]]);
    expect(
      resolutionRows(
        state,
        merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: result.value }),
        OFFICES,
      ),
    ).toEqual([]);
  });

  it('a newer report beats an older page', () => {
    const state = stateOf(
      record(1, 'supported', [evidence({ value: 7500, checked_at: '2027-02-01T12:00:00.000Z' })]),
    );
    const page: Evidence = {
      kind: 'page',
      value: 5000,
      source_url: 'https://www.fixturecounty.example/old-fees',
      quote: 'Filing fee: $50.00',
      rule_citation: null,
      checked_at: '2026-12-01T12:00:00.000Z',
    };
    const result = resolve(
      'filing_fee_cents',
      [page, ...fieldReportFacts(state).map((f) => f.evidence)],
      NOW,
    );
    expect(result.value).toBe(7500);
    expect(
      resolutionRows(
        state,
        merged({ [`offices|${OFFICE_CLERK}|filing_fee_cents`]: result.value }),
        OFFICES,
      ).map((r) => r.report_id),
    ).toEqual([reportId(1)]);
  });
});
