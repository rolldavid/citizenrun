import { describe, expect, it } from 'vitest';
import { RecordOverrideExportRowSchema } from './record-override-export.ts';
import { RecordReportExportRowSchema } from './record-report-export.ts';

const AT = '2026-11-16T12:00:00.000Z';
const MONEY_ROW = 'fec:2026:C99999903:C99999901:earmarked_through';

const REPORT_ROW = {
  report_id: '0190f5c2-0000-7000-8000-000000000001',
  target_type: 'money_row',
  target_key: MONEY_ROW,
  measure_key: null,
  reason: 'wrong_value',
  source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/',
  created_at: AT,
};

const OVERRIDE_ROW = {
  override_id: '0190f5c2-0000-7000-8000-000000000002',
  target_type: 'money_row',
  target_key: MONEY_ROW,
  value: { target_type: 'money_row', action: 'withdraw' },
  source_url: null,
  created_at: AT,
  report_id: null,
};

describe('RecordReportExportRowSchema', () => {
  it('a report export row parses', () => {
    expect(RecordReportExportRowSchema.safeParse(REPORT_ROW).success).toBe(true);
  });

  it('a row with a note fails', () => {
    expect(RecordReportExportRowSchema.safeParse({ ...REPORT_ROW, note: 'x' }).success).toBe(false);
  });
});

describe('RecordOverrideExportRowSchema', () => {
  it('an override export row with a withdraw value parses', () => {
    expect(RecordOverrideExportRowSchema.safeParse(OVERRIDE_ROW).success).toBe(true);
  });

  it('a value whose target type is not the row target type fails', () => {
    const result = RecordOverrideExportRowSchema.safeParse({
      ...OVERRIDE_ROW,
      target_type: 'entity_link',
    });
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'value.target_type must equal target_type',
    ]);
  });

  it('a value with an action outside the union fails', () => {
    const result = RecordOverrideExportRowSchema.safeParse({
      ...OVERRIDE_ROW,
      value: { target_type: 'money_row', action: 'hide' },
    });
    expect(result.error?.issues.map((i) => i.message)).toEqual(['value is not an override value']);
  });

  it('a row with an admin id fails', () => {
    expect(
      RecordOverrideExportRowSchema.safeParse({
        ...OVERRIDE_ROW,
        created_by: OVERRIDE_ROW.override_id,
      }).success,
    ).toBe(false);
  });
});
