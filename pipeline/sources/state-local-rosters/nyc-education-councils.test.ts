import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NYC_CCEC_2027_CALENDAR,
  NYC_CCEC_CSV_URL,
  NYC_CEC_RESTRICTED_ELECTORATE_OWNER_GATE,
  detectMissingOrShiftedCcecCouncils,
  expectedCcecCapacity,
  extractCcecCsvUrlFromScript,
  parseNycCcecCsv,
  readNycEducationCouncils,
} from './nyc-education-councils.ts';

describe('NYC Community and Citywide Education Councils CSV reader', () => {
  it('strips UTF-8 BOM, keeps only Type=MEMBER, drops students and appointees, and tracks explicit vacancies', () => {
    const csv = [
      '\uFEFFCEC,Seat,Type,Name,Title',
      'CEC 29,Parent Member,MEMBER,Elena Brooks,President',
      'CEC 29,Parent Member,MEMBER,Jordan Mercer,Member',
      'CEC 29,Parent Member,MEMBER,Vacant,Member',
      'CEC 29,High School Student,STUDENT,Taylor Student,Student',
      'CEC 29,Borough President Appointee,APPOINTEE,Casey Appointee,Appointee',
      'CCHS,Queens Representative,MEMBER,Morgan Diaz,Member',
      'CCHS,Queens Representative,MEMBER,Vacant Seat,Member',
      'CCSE,Parent Member,MEMBER,Avery Patel,Member',
      'CCELL,Parent Member,MEMBER,Riley Chen,Member',
      'CCD75,Parent Member,MEMBER,Devon Alvarez,Member',
    ].join('\n');

    const parsed = parseNycCcecCsv(csv, {
      sourceUrl: NYC_CCEC_CSV_URL,
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(parsed.droppedStudents).toBe(1);
    expect(parsed.droppedAppointees).toBe(1);
    expect(parsed.droppedOtherTypes).toBe(0);
    expect(parsed.observations).toHaveLength(8);
    expect(parsed.observations.filter((o) => o.observation === 'listed')).toHaveLength(6);
    expect(parsed.observations.filter((o) => o.observation === 'vacancy')).toHaveLength(2);
    expect(parsed.observations.map((o) => o.restrictedElectorate)).toEqual(
      Array.from({ length: 8 }, () => 'parent'),
    );

    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['New York City Community Education Council 29', null, 'Elena Brooks', '2027-06-30'],
      ['New York City Community Education Council 29', null, 'Jordan Mercer', '2027-06-30'],
      ['New York City CCHS', 'Queens Representative', 'Morgan Diaz', '2027-06-30'],
      ['New York City CCSE', null, 'Avery Patel', '2027-06-30'],
      ['New York City CCELL', null, 'Riley Chen', '2027-06-30'],
      ['New York City CCD75', null, 'Devon Alvarez', '2027-06-30'],
    ]);

    const cchsQueens = parsed.councils.find((c) => c.council === 'CCHS' && c.borough === 'Queens');
    expect(cchsQueens).toEqual({
      council: 'CCHS',
      borough: 'Queens',
      capacity: 2,
      named: 1,
      vacancies: 1,
      observedTotal: 2,
      capacityMismatch: false,
    });
  });

  it('rejects contact-bearing names and extracts data URL from ccec.js for drift detection', () => {
    const csv = [
      'CEC,Seat,Type,Name,Title',
      'CEC 1,Parent Member,MEMBER,parent@example.invalid,Member',
      'CEC 1,Parent Member,MEMBER,555-0142 Sam Rivera,Member',
      'CEC 1,Parent Member,MEMBER,Sam Rivera,Member',
    ].join('\n');
    const parsed = parseNycCcecCsv(csv, {
      sourceUrl: NYC_CCEC_CSV_URL,
      readOn: '2026-12-29',
    });
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual(['Sam Rivera']);
    expect(parsed?.unread).toHaveLength(2);

    const js = `const DATA_URL = "/docs/default-source/data/ccec/ccecmembers.csv";`;
    expect(extractCcecCsvUrlFromScript(js)).toBe(NYC_CCEC_CSV_URL);
  });

  it('computes statutory council capacities, 2027 calendar dates, and detects council disappearance', () => {
    expect(expectedCcecCapacity('CEC 1')).toBe(10);
    expect(expectedCcecCapacity('CEC 32')).toBe(10);
    expect(expectedCcecCapacity('CEC 33')).toBeNull();
    expect(expectedCcecCapacity('CCHS')).toBe(2);
    expect(expectedCcecCapacity('CCSE')).toBe(9);
    expect(expectedCcecCapacity('CCELL')).toBe(9);
    expect(expectedCcecCapacity('CCD75')).toBe(9);
    expect(NYC_CCEC_2027_CALENDAR.applicationOpens).toBe('2027-01-11');
    expect(NYC_CCEC_2027_CALENDAR.nextTermBegins).toBe('2027-07-01');
    expect(NYC_CCEC_2027_CALENDAR.nextTermEnds).toBe('2029-06-30');

    const alerts = detectMissingOrShiftedCcecCouncils(
      [
        {
          council: 'CEC 29',
          borough: null,
          capacity: 10,
          named: 8,
          vacancies: 2,
          observedTotal: 10,
          capacityMismatch: false,
        },
        {
          council: 'CCSE',
          borough: null,
          capacity: 9,
          named: 9,
          vacancies: 0,
          observedTotal: 9,
          capacityMismatch: false,
        },
      ],
      [
        {
          council: 'CCSE',
          borough: null,
          capacity: 9,
          named: 7,
          vacancies: 0,
          observedTotal: 7,
          capacityMismatch: true,
        },
      ],
    );
    expect(alerts).toEqual([
      { poolKey: 'CEC 29|', reason: 'missing_council' },
      { poolKey: 'CCSE|', reason: 'capacity_shift' },
    ]);
  });

  it('enforces the one-year term-end reader floor', () => {
    const csv = ['CEC,Seat,Type,Name,Title', 'CEC 1,Parent Member,MEMBER,Elena Brooks,Member'].join(
      '\n',
    );
    const recent = parseNycCcecCsv(csv, {
      sourceUrl: NYC_CCEC_CSV_URL,
      readOn: '2027-01-05',
      termEnd: '2026-06-30',
    });
    expect(recent?.rows).toHaveLength(1);

    const stale = parseNycCcecCsv(csv, {
      sourceUrl: NYC_CCEC_CSV_URL,
      readOn: '2027-01-05',
      termEnd: '2025-06-30',
    });
    expect(stale?.rows).toHaveLength(0);
  });

  it('keeps live production reading strictly dormant behind NYC_CEC_RESTRICTED_ELECTORATE_OWNER_GATE', async () => {
    expect(NYC_CEC_RESTRICTED_ELECTORATE_OWNER_GATE).toBe(true);
    const unusedCtx = {} as RunContext;
    const result = await readNycEducationCouncils(unusedCtx);
    expect(result.kind).toBe('terms_refused');
    expect(result.directory).toBe('nyc-education-councils');
  });
});
