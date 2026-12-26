import { describe, expect, it } from 'vitest';
import {
  ALLEGHENY_TITLE_MAP,
  WprdcAlleghenyHeaderError,
  parseAlleghenySalariesCsv,
  selectNewestAlleghenyCsvResource,
  toAlleghenyRegisterRecords,
} from './wprdc-allegheny.ts';

const MASKED_ALLEGHENY_CSV = [
  'FIRST_NAME,LAST_NAME,SEX,ETHNICITY,DEPARTMENT,JOB_TITLE,ELECTED_OFFICIAL,STATUS,ANNUAL_SALARY',
  'Jane,Executive,F,W,County Executive,County Executive,1,Active,159287.23',
  'John,Treasurer,M,W,Treasurer,County Treasurer,1,Active,127641.49',
  'Alex,Sheriff,M,B,Sheriff,Sheriff,1,Active,123923.70',
  'Pat,Controller,F,W,Controller,Controller,1,Terminated,123923.70',
  'Sam,Prosecutor,M,W,District Attorney,District Attorney,1,Active,233915.76',
  'Taylor,Deputy,F,W,Sheriff,Deputy Sheriff,1,Active,85000.00',
  'Chris,Staffer,M,W,Public Works,Engineer,0,Active,95000.00',
].join('\n');

describe('Allegheny County WPRDC salaries reader', () => {
  it('selects the newest CSV resource from CKAN package metadata', () => {
    const chosen = selectNewestAlleghenyCsvResource({
      result: {
        resources: [
          {
            name: 'March 2026',
            format: 'CSV',
            url: 'https://data.wprdc.org/datastore/dump/older.csv',
            last_modified: '2026-03-31T00:00:00',
          },
          {
            name: 'Data Dictionary',
            format: 'PDF',
            url: 'https://data.wprdc.org/dict.pdf',
            last_modified: '2026-10-01T00:00:00',
          },
          {
            name: 'September 2026',
            format: 'CSV',
            url: 'https://data.wprdc.org/datastore/dump/newest.csv',
            last_modified: '2026-09-30T00:00:00',
          },
        ],
      },
    });

    expect(chosen?.url).toBe('https://data.wprdc.org/datastore/dump/newest.csv');
  });

  it('keeps strictly ELECTED_OFFICIAL=1 row offices, excludes deputies/staff, and drops all PII/demographics', () => {
    const parsed = parseAlleghenySalariesCsv(MASKED_ALLEGHENY_CSV, { year: 2026 });

    expect(parsed.skippedNonElected).toBe(1);
    expect(parsed.skippedUnmatchedTitle).toBe(1);
    expect(parsed.records).toHaveLength(5);

    const byOffice = new Map(parsed.records.map((r) => [r.office, r.annualSalaryCents]));
    expect(byOffice.get('County Executive')).toBe(15_928_723);
    expect(byOffice.get('County Treasurer')).toBe(12_764_149);
    expect(byOffice.get('Sheriff')).toBe(12_392_370);
    // Terminated holder still reflects the office's official salary rate.
    expect(byOffice.get('County Controller')).toBe(12_392_370);
    expect(byOffice.get('District Attorney')).toBe(23_391_576);

    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('Executive,F');
    expect(serialized).not.toContain('Jane');
    expect(serialized).not.toContain('Prosecutor');

    const reg = toAlleghenyRegisterRecords(parsed.records);
    expect(reg).toHaveLength(5);
    expect(reg[0]?.unit).toEqual({
      name: 'Allegheny County',
      county: 'Allegheny',
      kind: 'county',
    });
    expect(ALLEGHENY_TITLE_MAP).toHaveLength(5);
  });

  it('throws WprdcAlleghenyHeaderError when required columns are missing', () => {
    expect(() =>
      parseAlleghenySalariesCsv('DEPARTMENT,ANNUAL_SALARY\nSheriff,100000', { year: 2026 }),
    ).toThrow(WprdcAlleghenyHeaderError);
  });
});
