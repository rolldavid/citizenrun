import { describe, expect, it } from 'vitest';
import {
  ID_MULTI_SEAT_MAGISTRATE_COUNTIES,
  ID_TRIAL_JUDGES_URL,
  idMagistrateSeatCount,
  parseIdTrialJudgesHtml,
  primaryIdahoCounty,
} from './id-trial-judges.ts';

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

  it('counts a two-county magistrate in the home county only and never exceeds verified seat counts', () => {
    expect(primaryIdahoCounty('Payette County, Washington County')).toBe('Payette County');
    expect(primaryIdahoCounty('Payette County / Washington County')).toBe('Payette County');
    expect(primaryIdahoCounty('Payette & Washington County')).toBe('Payette County');
    expect(primaryIdahoCounty('Third Judicial District')).toBeNull();

    // Verified seat counts across 44 Idaho counties total 101 seats (13 multi-seat + 31 single-seat).
    const multiTotal = Object.values(ID_MULTI_SEAT_MAGISTRATE_COUNTIES).reduce((a, b) => a + b, 0);
    expect(Object.keys(ID_MULTI_SEAT_MAGISTRATE_COUNTIES)).toHaveLength(13);
    expect(multiTotal).toBe(70);
    expect(multiTotal + (44 - 13) * 1).toBe(101);
    expect(idMagistrateSeatCount('Ada County')).toBe(21);
    expect(idMagistrateSeatCount('Canyon County')).toBe(11);
    expect(idMagistrateSeatCount('Kootenai County')).toBe(9);
    expect(idMagistrateSeatCount('Clark County')).toBe(1);

    const payload = [
      // Two-county magistrate listed with combined courts string -> home county Payette County only.
      {
        name: 'Avery Rowan',
        function: 'Magistrate Judge',
        courts: 'Payette County, Washington County',
        districts: 'THIRD JUDICIAL DISTRICT',
      },
      // Same magistrate appearing a second time under Washington County -> deduplicated.
      {
        name: 'Avery Rowan',
        function: 'Magistrate Judge',
        courts: 'Washington County',
        districts: 'THIRD JUDICIAL DISTRICT',
      },
      // Second magistrate in Payette County (fits 2-seat limit).
      {
        name: 'Jordan Lee',
        function: 'Magistrate Judge',
        courts: 'Payette County',
        districts: 'THIRD JUDICIAL DISTRICT',
      },
      // Third magistrate in Payette County -> held in unread because Payette has 2 seats.
      {
        name: 'Extra Judge',
        function: 'Magistrate Judge',
        courts: 'Payette County',
        districts: 'THIRD JUDICIAL DISTRICT',
      },
      // Slipped row naming only a judicial district -> held in unread.
      {
        name: 'Slipped Judge',
        function: 'Magistrate Judge',
        courts: 'Third Judicial District',
        districts: 'THIRD JUDICIAL DISTRICT',
      },
    ];
    const html = `<html><body><script id="__NUXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></body></html>`;
    const result = parseIdTrialJudgesHtml(html, {
      sourceUrl: ID_TRIAL_JUDGES_URL,
      readOn: '2026-12-26',
    });
    expect(result?.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Payette County', 'Avery Rowan'],
      ['Payette County', 'Jordan Lee'],
    ]);
    expect(result?.unread).toEqual([
      'Magistrate Judge | Extra Judge | Payette County | over_seat_count',
      'Magistrate Judge | Slipped Judge | Third Judicial District',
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
