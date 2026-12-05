import { describe, expect, it } from 'vitest';

import { REPORT_SOURCE_MAX } from './constants';
import { checkSource, noteForRequest, toReportInput } from './record-report-flow.build';

const OFFICIAL = 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1234567/';

describe('checkSource', () => {
  it('accepts an https link on a named host', () => {
    expect(checkSource(OFFICIAL)).toBeNull();
  });

  it('refuses a link that is not https', () => {
    expect(checkSource('http://fec.gov/x')).toBe('link_invalid');
  });

  it('refuses an IP literal', () => {
    expect(checkSource('https://192.0.2.10/filing')).toBe('link_invalid');
    expect(checkSource('https://[2001:db8::1]/filing')).toBe('link_invalid');
  });

  it('refuses a link with credentials', () => {
    expect(checkSource('https://user:secret@docquery.fec.gov/x')).toBe('link_invalid');
  });

  it('refuses a link one character over the limit and accepts one at it', () => {
    const base = 'https://docquery.fec.gov/';
    const atLimit = base + 'a'.repeat(REPORT_SOURCE_MAX - base.length);
    expect(atLimit).toHaveLength(200);
    expect(checkSource(atLimit)).toBeNull();
    expect(checkSource(`${atLimit}a`)).toBe('link_invalid');
  });
});

describe('noteForRequest', () => {
  it('trims the note', () => {
    expect(noteForRequest('  The refund is on page 4.  ')).toBe('The refund is on page 4.');
  });

  it('gives null for an empty note or spaces only', () => {
    expect(noteForRequest('')).toBeNull();
    expect(noteForRequest('   \n ')).toBeNull();
  });
});

describe('toReportInput', () => {
  it('passes the target type and key unchanged and sends no measure key', () => {
    const input = toReportInput(
      {
        targetType: 'money_row',
        targetKey: 'fec:2026:C00000002:C00000001:direct',
        subject: 'Fixture Committee A PAC',
      },
      { reason: 'not_netted', sourceUrl: OFFICIAL, note: null },
    );
    expect(input).toEqual({
      targetType: 'money_row',
      targetKey: 'fec:2026:C00000002:C00000001:direct',
      sourceUrl: OFFICIAL,
      reason: 'not_netted',
      note: null,
    });
    expect(Object.keys(input)).not.toContain('measureKey');
    expect(Object.keys(input)).not.toContain('subject');
  });
});
