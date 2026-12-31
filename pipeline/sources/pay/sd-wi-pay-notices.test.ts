import { describe, expect, it } from 'vitest';
import {
  deriveGeorgiaSalaryFromQualifyingFee,
  deriveMontanaCountyPayFromBase,
  isSdSalaryNoticeSeason,
  isWiSalaryNoticeSeason,
  parseSdSalaryNoticeText,
  parseWiEclippingSearchHtml,
  parseWiSalaryResolutionText,
  toRegisterRecords,
} from './sd-wi-pay-notices.ts';

describe('South Dakota SDCL 6-1-10 salary notice parser', () => {
  it('extracts elected county salaries, strips names/staff, and rejects biweekly/hourly/raise lines', () => {
    const notice = [
      'DAVISON COUNTY BOARD OF COMMISSIONERS — JANUARY 2026 MINUTES',
      'Pursuant to SDCL 6-1-10, the following fiscal year 2026 salaries are published:',
      'County Auditor, Jane Example, $72,000.00/yr',
      'County Treasurer, Robert Sample, $68,868.28 per year',
      'Register of Deeds, Pat Demo, $66,000.02 annually',
      "State's Attorney, Alex Placeholder, $117,345.00/year",
      'Sheriff, Chris Mock, $92,331.72/yr',
      'County Commissioner, Morgan Fake, $1,250.00 per month',
      'Chief Deputy Sheriff, Taylor Staff, $71,000.00/yr',
      'Highway Superintendent, Casey Staff, $78,500.00/yr',
      'Deputy Auditor, Jordan Staff, $24.50/hr',
      'County Coroner, $450.00 biweekly',
      'Dispatcher, $22.10 per hour',
    ].join('\n');

    const res = parseSdSalaryNoticeText({
      text: notice,
      publishedDate: '2026-01-14',
      sourceUrl: 'https://sdpublicnotices.com/?q=6-1-10',
      unitName: 'Davison County',
      unitKind: 'county',
      county: 'Davison',
    });

    expect(res.payStage).toBe('paid');
    expect(res.rejectedStaffLines).toBeGreaterThanOrEqual(4);
    expect(res.rejectedNonAnnualLines).toBeGreaterThanOrEqual(1);

    const byPosition = new Map(res.entries.map((e) => [e.position, e]));
    expect(byPosition.get('County Auditor')?.amountCents).toBe(7_200_000);
    expect(byPosition.get('County Treasurer')?.amountCents).toBe(6_886_828);
    expect(byPosition.get('Register of Deeds')?.amountCents).toBe(6_600_002);
    expect(byPosition.get("State's Attorney")?.amountCents).toBe(11_734_500);
    expect(byPosition.get('Sheriff')?.amountCents).toBe(9_233_172);
    expect(byPosition.get('County Commissioner')).toMatchObject({
      amountCents: 125_000,
      period: 'month',
      minutesDate: '2026-01-14',
    });
    // Biweekly coroner line must be rejected rather than misread as annual
    expect(byPosition.has('County Coroner')).toBe(false);

    // Zero person names in any RegisterRecord
    const registerRows = toRegisterRecords(
      res.entries.map((e) => ({
        year: e.year,
        unitName: e.unitName,
        unitKind: e.unitKind,
        county: e.county,
        position: e.position,
        amountCents: e.amountCents,
        period: e.period,
        sourceUrl: e.sourceUrl,
      })),
    );
    const json = JSON.stringify(registerRows);
    expect(json).not.toContain('Example');
    expect(json).not.toContain('Sample');
    expect(json).not.toContain('Placeholder');
  });

  it('rejects percentage-raise-only lines and checks seasonal window', () => {
    const raiseOnly = parseSdSalaryNoticeText({
      text: 'SDCL 6-1-10 minutes: Sheriff 5% raise; County Auditor 2.9% increase.',
      publishedDate: '2026-01-10',
      sourceUrl: 'https://sdpublicnotices.com/?q=salaries',
      unitName: 'Miner County',
      unitKind: 'county',
      county: 'Miner',
    });
    expect(raiseOnly.entries).toEqual([]);
    expect(raiseOnly.rejectedNonAnnualLines).toBe(2);

    expect(isSdSalaryNoticeSeason('2027-01-05')).toBe(true);
    expect(isSdSalaryNoticeSeason('2027-03-15')).toBe(true);
    expect(isSdSalaryNoticeSeason('2027-04-01')).toBe(false);
  });
});

describe('Wisconsin Wis. Stat. 59.22(1) salary resolution parser', () => {
  it('extracts multi-year 2027-2030 adopted county schedules with resolution numbers', () => {
    const burnett = [
      'BURNETT COUNTY BOARD OF SUPERVISORS',
      'Resolution 2026-14 adopted setting 2027-2030 elected officer salaries:',
      'Sheriff: $94,600 / $96,492 / $98,737 / $101,375',
      'Clerk of Circuit Court: $75,680 / $77,193 / $78,737 / $81,099',
      'Chief Deputy Sheriff: $82,000 / $84,000 / $86,000 / $88,000',
    ].join('\n');

    const res = parseWiSalaryResolutionText({
      text: burnett,
      publishedDate: '2026-03-20',
      sourceUrl: 'https://wna.eclipping.org/burnett-res-2026-14',
      county: 'Burnett',
    });

    expect(res.payStage).toBe('decided');
    expect(res.resolutionNumber).toBe('2026-14');
    expect(res.entries).toHaveLength(8);
    expect(res.entries.find((e) => e.position === 'Sheriff' && e.year === 2027)?.amountCents).toBe(
      9_460_000,
    );
    expect(res.entries.find((e) => e.position === 'Sheriff' && e.year === 2030)?.amountCents).toBe(
      10_137_500,
    );
    expect(
      res.entries.find((e) => e.position === 'Clerk of Circuit Court' && e.year === 2028)
        ?.amountCents,
    ).toBe(7_719_300);
    // Chief Deputy Sheriff must be excluded
    expect(res.entries.some((e) => e.position.toLowerCase().includes('deputy'))).toBe(false);
  });

  it('ignores failed amendment figures while keeping the adopted rate (Douglas County pattern)', () => {
    const douglas =
      'Resolution 2026-09 adopted: Sheriff $100,000 in 2027, then 2.5, 1 and 1 percent; an earlier motion for $110,000 failed.';
    const res = parseWiSalaryResolutionText({
      text: douglas,
      publishedDate: '2026-03-19',
      sourceUrl: 'https://wna.eclipping.org/douglas-res-2026-09',
      county: 'Douglas',
    });
    expect(res.payStage).toBe('decided');
    expect(res.entries).toHaveLength(1);
    expect(res.entries[0]?.amountCents).toBe(10_000_000);
    expect(res.entries[0]?.year).toBe(2027);
  });

  it('rejects committee proposals, unresolved votes, and percentage-only resolutions', () => {
    const proposed = parseWiSalaryResolutionText({
      text: 'Finance Committee proposes 2027-2030 Sheriff salary $120,000, referred to the County Board.',
      publishedDate: '2026-02-10',
      sourceUrl: 'https://wna.eclipping.org/committee-draft',
      county: 'Adams',
    });
    expect(proposed.payStage).toBe('proposed');
    expect(proposed.entries).toEqual([]);

    const unresolved = parseWiSalaryResolutionText({
      text: 'Resolution 25-64, divided and amended; vote not read to the end. Sheriff $105,000.',
      publishedDate: '2026-03-10',
      sourceUrl: 'https://wna.eclipping.org/dodge-res-25-64',
      county: 'Dodge',
    });
    expect(unresolved.payStage).toBe('proposed');
    expect(unresolved.entries).toEqual([]);

    const percentOnly = parseWiSalaryResolutionText({
      text: 'Resolution 2026-04 adopted: Sheriff 12, 6, 3, 3 percent; Clerk of Court 31, 6, 3, 3 percent.',
      publishedDate: '2026-03-12',
      sourceUrl: 'https://wna.eclipping.org/forest-res-2026-04',
      county: 'Forest',
    });
    expect(percentOnly.entries).toEqual([]);
  });

  it('parses WNA eClipping search snippets and validates seasonal window', () => {
    const html = `
      <div class="search-result">
        <a href="/notices/polk-2026">Polk County Resolution 2026-11</a>
        <p>2026-03-18 Polk County adopted Resolution 2026-11: Sheriff $133,000 / $136,990 / $141,100 / $145,333.</p>
      </div>
    `;
    const items = parseWiEclippingSearchHtml(html);
    expect(items).toHaveLength(1);
    expect(items[0]?.county).toBe('Polk');
    expect(items[0]?.publishedDate).toBe('2026-03-18');
    expect(items[0]?.sourceUrl).toBe('https://wna.eclipping.org/notices/polk-2026');

    expect(isWiSalaryNoticeSeason('2027-01-15')).toBe(true);
    expect(isWiSalaryNoticeSeason('2027-05-15')).toBe(true);
    expect(isWiSalaryNoticeSeason('2027-01-10')).toBe(false);
    expect(isWiSalaryNoticeSeason('2027-06-01')).toBe(false);
  });
});

describe('Montana and Georgia free statutory pay derivation helpers', () => {
  it('derives Montana county officer salaries from Clerk and Recorder base under MCA 7-4-2107/2503', () => {
    const derived = deriveMontanaCountyPayFromBase(7_500_000);
    expect(derived).toEqual({
      countyCommissionerCents: 7_700_000,
      sheriffBaseCents: 7_700_000,
      superintendentOfSchoolsCents: 7_540_000,
      clerkAndRecorderCents: 7_500_000,
      treasurerCents: 7_500_000,
      clerkOfDistrictCourtCents: 7_500_000,
      auditorCents: 7_500_000,
    });
    expect(deriveMontanaCountyPayFromBase(0)).toBeNull();
  });

  it('derives Georgia annual salary from 3% qualifying fee and rejects flat fees ($35 or less)', () => {
    // Americus Council member: $216 fee -> $7,200 salary (verified in pay-2/tests.csv)
    expect(deriveGeorgiaSalaryFromQualifyingFee(21_600)).toBe(720_000);
    // Hartwell Mayor: $360 fee -> $12,000 salary
    expect(deriveGeorgiaSalaryFromQualifyingFee(36_000)).toBe(1_200_000);
    // Flat fees $4 to $35 must be rejected
    expect(deriveGeorgiaSalaryFromQualifyingFee(3_500)).toBeNull();
    expect(deriveGeorgiaSalaryFromQualifyingFee(2_500)).toBeNull();
    expect(deriveGeorgiaSalaryFromQualifyingFee(0)).toBeNull();
  });
});
