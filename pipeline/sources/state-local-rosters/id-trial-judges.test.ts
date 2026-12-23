import { describe, expect, it } from 'vitest';
import { ID_TRIAL_JUDGES_URL, parseIdTrialJudgesHtml } from './id-trial-judges.ts';

describe('id-trial-judges', () => {
  it('parses District Judges and Magistrate Judges from embedded Nuxt payload and skips Senior Judges', () => {
    const payload = [
      { name: 1, function: 2, courts: 3, districts: 4, phone: 5 },
      { value: 6 },
      { value: 7 },
      { value: 8 },
      { value: 9 },
      '208-555-0100',
      'Morgan Vance',
      'Administrative District Judge',
      '',
      'FIRST JUDICIAL DISTRICT',
      { name: 11, function: 12, courts: 13, districts: 14 },
      { value: 15 },
      { value: 16 },
      { value: 17 },
      { value: 18 },
      'Riley Mercer',
      'Magistrate Judge',
      'Ada County',
      'FOURTH JUDICIAL DISTRICT',
      { name: 20, function: 21, courts: 3, districts: 4 },
      { value: 22 },
      { value: 23 },
      'Casey Holden',
      'Senior Judge',
    ];
    const html = `<html><body><script id="__NUXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></body></html>`;

    const result = parseIdTrialJudgesHtml(html, {
      sourceUrl: ID_TRIAL_JUDGES_URL,
      readOn: '2026-12-22',
    });
    expect(result).not.toBeNull();
    expect(result?.rows).toHaveLength(2);
    expect(
      result?.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['county', 'Ada County', 'Ada County Magistrate Judge', 'Riley Mercer'],
      [null, 'Idaho', 'Idaho District Judge, First Judicial District', 'Morgan Vance'],
    ]);
  });

  it('returns null when payload script is missing', () => {
    expect(
      parseIdTrialJudgesHtml('<html><body>empty</body></html>', {
        sourceUrl: ID_TRIAL_JUDGES_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
