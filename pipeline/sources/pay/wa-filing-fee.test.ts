import { describe, expect, it } from 'vitest';
import {
  WA_FILING_FEE_STATUTE,
  WA_SCHEDULED_RACES_URL,
  WaFilingFeeHeaderError,
  classifyWaFilingFeeOffice,
  parseFilingFeeCents,
  parseWaFilingFeeCsv,
  parseWaFilingFeeHtml,
  toWaRegisterRecords,
  waScheduledRacesUrl,
} from './wa-filing-fee.ts';

const SAMPLE_CSV = [
  '"District","Lead County","County","Office","Term","Incumbent","Filing Fee","Email","Phone"',
  '"3561","Benton","Benton","Precinct Committee Officer - Democratic","2-year Regular term, Partisan","Jane Incumbent","$0.00","jane@example.com","509-555-0100"',
  '"Town of Skykomish","King","King","Council Position 1","4-year Regular term, Nonpartisan","Bob Holder","$10.00","bob@example.com","206-555-0101"',
  '"Town of Bucoda","Thurston","Thurston","Mayor","4-year Regular term, Nonpartisan","Sue Holder","$5.00","",""',
  '"City of Seattle","King","King","Mayor","4-year Regular term, Nonpartisan","Bruce Example","$2,300.00","mayor@seattle.gov","206-555-0102"',
  '"Grant Superior Court","State","Grant","Judge Position #03","2-year Unexpired term, Nonpartisan","","$2,374.60","",""',
  '"City of Tacoma","Pierce","Pierce","Council Position No. 1","4-year Regular term, Nonpartisan","Alex Member","$652.18","",""',
  '"City of Spokane","Spokane","Spokane","Mayor — contact 509-555-0199","4-year Regular term, Nonpartisan","","$1,800.00","",""',
].join('\n');

describe('parseFilingFeeCents', () => {
  it('parses formatted currency strings accurately', () => {
    expect(parseFilingFeeCents('$2,374.60')).toBe(237_460);
    expect(parseFilingFeeCents('$10.00')).toBe(1_000);
    expect(parseFilingFeeCents('$10.01')).toBe(1_001);
    expect(parseFilingFeeCents('$0.00')).toBe(0);
    expect(parseFilingFeeCents('1250')).toBe(125_000);
    expect(parseFilingFeeCents('')).toBeNull();
    expect(parseFilingFeeCents('N/A')).toBeNull();
  });
});

describe('parseWaFilingFeeCsv', () => {
  it('derives annual salary = Math.round(fee * 100) for fees > $10, excludes $0 and flat $10 fees, and strips PII', () => {
    const result = parseWaFilingFeeCsv(SAMPLE_CSV);

    expect(result.skippedZeroFee).toBe(1);
    expect(result.skippedFlatFee).toBe(2);
    expect(result.droppedContact).toBe(1);
    expect(result.records).toHaveLength(3);

    const [seattleMayor, grantJudge, tacomaCouncil] = result.records;

    expect(seattleMayor).toMatchObject({
      state: 'WA',
      jurisdiction: 'City of Seattle',
      jurisdictionKind: 'city',
      county: 'King',
      office: 'Mayor',
      filingFeeDollars: 2300,
      filingFeeCents: 230_000,
      annualSalary: 230_000,
      annualSalaryCents: 23_000_000,
      statute: WA_FILING_FEE_STATUTE,
      sourceUrl: WA_SCHEDULED_RACES_URL,
    });
    expect(seattleMayor?.quote).toContain('RCW 29A.24.091');

    expect(grantJudge).toMatchObject({
      jurisdiction: 'Grant Superior Court',
      jurisdictionKind: 'county',
      county: 'Grant',
      office: 'Judge Position #03',
      filingFeeDollars: 2374.6,
      annualSalary: 237_460,
      annualSalaryCents: 23_746_000,
    });

    expect(tacomaCouncil).toMatchObject({
      jurisdiction: 'City of Tacoma',
      jurisdictionKind: 'city',
      county: 'Pierce',
      office: 'Council Position No. 1',
      filingFeeDollars: 652.18,
      annualSalary: 65_218,
      annualSalaryCents: 6_521_800,
    });

    // Zero-PII check: neither incumbent names nor email/phone values appear in serialized records.
    const serialized = JSON.stringify(result.records);
    expect(serialized).not.toContain('Bruce Example');
    expect(serialized).not.toContain('Alex Member');
    expect(serialized).not.toContain('mayor@seattle.gov');
    expect(serialized).not.toContain('206-555-0102');
    expect(serialized).not.toContain('509-555-0199');
  });

  it('includes a race just above the $10.00 statutory flat-fee threshold ($10.01 -> $1,001/yr)', () => {
    const csv = [
      '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
      '"Town of Wilbur","Lincoln","Lincoln","Mayor","4-year","Someone","$10.00"',
      '"Town of Odessa","Lincoln","Lincoln","Mayor","4-year","Someone","$10.01"',
    ].join('\n');

    const result = parseWaFilingFeeCsv(csv);
    expect(result.skippedFlatFee).toBe(1);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.jurisdiction).toBe('Town of Odessa');
    expect(result.records[0]?.annualSalary).toBe(1_001);
  });

  it('converts records into pipeline RegisterRecord entries', () => {
    const { records } = parseWaFilingFeeCsv(SAMPLE_CSV);
    const registerRecords = toWaRegisterRecords(records, 2026);
    expect(registerRecords).toHaveLength(3);
    expect(registerRecords[0]).toMatchObject({
      year: 2026,
      unit: { name: 'City of Seattle', county: 'King', kind: 'city' },
      position: 'Mayor',
      rate: { kind: 'salary', amount_cents: 23_000_000, period: 'year' },
      paid_cents: null,
    });
  });

  it('throws WaFilingFeeHeaderError when required columns are missing', () => {
    expect(() => parseWaFilingFeeCsv('"District","Office"\n"Seattle","Mayor"')).toThrow(
      WaFilingFeeHeaderError,
    );
  });
});

describe('parseWaFilingFeeHtml', () => {
  it('parses the ScheduledRaces.aspx HTML table and excludes flat $10 fees', () => {
    const html = `<!doctype html>
    <html><body>
      <table>
        <tr>
          <th>District</th><th>Lead County</th><th>County</th><th>Office</th><th>Incumbent</th><th>Filing Fee</th>
        </tr>
        <tr>
          <td>Snohomish County</td><td>Snohomish</td><td>Snohomish</td><td>County Sheriff</td><td>John Doe</td><td>$2,145.00</td>
        </tr>
        <tr>
          <td>Fire Protection District 4</td><td>Snohomish</td><td>Snohomish</td><td>Commissioner</td><td>Jane Roe</td><td>$10.00</td>
        </tr>
      </table>
    </body></html>`;

    const result = parseWaFilingFeeHtml(html);
    expect(result.skippedFlatFee).toBe(1);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      jurisdiction: 'Snohomish County',
      jurisdictionKind: 'county',
      office: 'County Sheriff',
      annualSalary: 214_500,
      statute: WA_FILING_FEE_STATUTE,
    });
    expect(JSON.stringify(result.records)).not.toContain('John Doe');
  });

  it('classifies county offices labeled COUNTY via Lead County, cleans city ward labels, and routes special districts', () => {
    expect(waScheduledRacesUrl(2027)).toBe('https://voter.votewa.gov/ScheduledRaces.aspx?y=2027');

    const countySheriff = classifyWaFilingFeeOffice({
      jurisdiction: 'COUNTY',
      jurisdictionKind: 'county',
      county: 'Spokane',
      leadCounty: 'Spokane',
      office: 'Sheriff',
    });
    expect(countySheriff).toEqual({
      canonicalPosition: 'Sheriff',
      unitName: 'Spokane',
      unitKind: 'county',
    });

    const countyCouncil = classifyWaFilingFeeOffice({
      jurisdiction: 'Council District 2 County',
      jurisdictionKind: 'county',
      county: 'King',
      leadCounty: 'King',
      office: 'Councilmember District 2',
    });
    expect(countyCouncil).toEqual({
      canonicalPosition: 'County Councilmember',
      unitName: 'King',
      unitKind: 'county',
    });

    const cityCouncil = classifyWaFilingFeeOffice({
      jurisdiction: 'City of Tacoma, Council Position 1',
      jurisdictionKind: 'city',
      county: 'Pierce',
      leadCounty: 'Pierce',
      office: 'Council Position No. 1',
    });
    expect(cityCouncil).toEqual({
      canonicalPosition: 'Councilmember',
      unitName: 'City of Tacoma',
      unitKind: 'city',
    });

    const pud = classifyWaFilingFeeOffice({
      jurisdiction: 'Public Utility District No. 1 of Chelan County',
      jurisdictionKind: 'special_district',
      county: 'Chelan',
      leadCounty: 'Chelan',
      office: 'Commissioner District 1',
    });
    expect(pud?.canonicalPosition).toBe('PUD Commissioner');

    const judicial = classifyWaFilingFeeOffice({
      jurisdiction: 'Grant Superior Court',
      jurisdictionKind: 'county',
      county: 'Grant',
      leadCounty: 'Grant',
      office: 'Judge Position #03',
    });
    expect(judicial).toBeNull();
  });
});
