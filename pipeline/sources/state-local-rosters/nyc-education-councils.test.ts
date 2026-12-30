import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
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
  it('strips UTF-8 BOM, keeps only Type=MEMBER, drops students and appointees, tracks explicit vacancies, and attaches restricted-electorate metadata', () => {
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
      readOn: '2026-12-30',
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
      Array.from({ length: 8 }, () => 'parent_elected'),
    );

    expect(
      parsed.rows.map((r) => [
        r.unit.name,
        r.seat,
        r.holder?.full,
        r.termEnd,
        r.selection,
        r.electionMethod,
        r.electedFrom,
        r.restrictedElectorate,
      ]),
    ).toEqual([
      [
        'New York City Community Education Council 29',
        null,
        'Elena Brooks',
        '2027-06-30',
        'elected',
        'parent_elected',
        'NYC public-school parent electorate',
        'parent_elected',
      ],
      [
        'New York City Community Education Council 29',
        null,
        'Jordan Mercer',
        '2027-06-30',
        'elected',
        'parent_elected',
        'NYC public-school parent electorate',
        'parent_elected',
      ],
      [
        'New York City CCHS',
        'Queens Representative',
        'Morgan Diaz',
        '2027-06-30',
        'elected',
        'parent_elected',
        'NYC public-school parent electorate',
        'parent_elected',
      ],
      [
        'New York City CCSE',
        null,
        'Avery Patel',
        '2027-06-30',
        'elected',
        'parent_elected',
        'NYC public-school parent electorate',
        'parent_elected',
      ],
      [
        'New York City CCELL',
        null,
        'Riley Chen',
        '2027-06-30',
        'elected',
        'parent_elected',
        'NYC public-school parent electorate',
        'parent_elected',
      ],
      [
        'New York City CCD75',
        null,
        'Devon Alvarez',
        '2027-06-30',
        'elected',
        'parent_elected',
        'NYC public-school parent electorate',
        'parent_elected',
      ],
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
      readOn: '2026-12-30',
    });
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual(['Sam Rivera']);
    expect(parsed?.unread).toHaveLength(2);

    const js = `const DATA_URL = "/docs/default-source/data/ccec/ccecmembers.csv";`;
    expect(extractCcecCsvUrlFromScript(js)).toBe(NYC_CCEC_CSV_URL);
  });

  it('computes statutory council capacities (357 total seats across 36 councils), 2027 calendar dates, and detects council disappearance', () => {
    let totalSeats = 0;
    for (let i = 1; i <= 32; i += 1) {
      totalSeats += expectedCcecCapacity(`CEC ${String(i)}`) ?? 0;
    }
    totalSeats += (expectedCcecCapacity('CCHS') ?? 0) * 5;
    totalSeats += expectedCcecCapacity('CCSE') ?? 0;
    totalSeats += expectedCcecCapacity('CCELL') ?? 0;
    totalSeats += expectedCcecCapacity('CCD75') ?? 0;
    expect(totalSeats).toBe(357);

    expect(expectedCcecCapacity('CEC 33')).toBeNull();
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

  it('reads live CSV rows with owner gate lifted (false) and preserves parent_elected metadata', async () => {
    expect(NYC_CEC_RESTRICTED_ELECTORATE_OWNER_GATE).toBe(false);
    const csv = [
      '\uFEFFCEC,Seat,Type,Name,Title',
      'CEC 15,Parent Member,MEMBER,Elena Brooks,President',
      'CCHS,Brooklyn Representative,MEMBER,Morgan Diaz,Member',
      'CEC 15,High School Student,STUDENT,Taylor Student,Student',
    ].join('\n');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NYC_CCEC_CSV_URL]: { body: csv, contentType: 'text/csv; charset=utf-8' },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });
    const result = await readNycEducationCouncils(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(2);
    expect(result.rows.every((r) => r.restrictedElectorate === 'parent_elected')).toBe(true);
    expect(result.rows.every((r) => r.electionMethod === 'parent_elected')).toBe(true);
    expect(result.rows.every((r) => r.electedFrom === 'NYC public-school parent electorate')).toBe(
      true,
    );
  });
});
