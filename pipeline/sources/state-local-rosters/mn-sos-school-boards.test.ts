import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_SCHOOL_DISTRICTS,
  MN_SEVEN_SEAT_SCHOOL_DISTRICTS,
  mnSchoolDistrictByCode,
} from './mn-school-districts.ts';
import {
  MN_SOS_SCHOOL_BOARDS,
  mnDistrictNamesFromUnits,
  mnFederalDistrictId,
  mnSchoolTermStart,
  mnSdraceUrl,
  parseMnSdraceFiles,
  readMnSosSchoolBoards,
} from './mn-sos-school-boards.ts';
import { rowCarriesContact } from './types.ts';

function sdraceLine(opts: {
  county?: string;
  officeId: string;
  title: string;
  candidate: string;
  suffix?: string;
  votes: number;
}): string {
  return [
    'MN',
    opts.county ?? '',
    '',
    opts.officeId,
    opts.title,
    '',
    '1',
    opts.candidate,
    opts.suffix ?? '',
    '',
    'NP',
    '',
    '',
    String(opts.votes),
    '50.00',
    '100',
  ].join(';');
}

describe('Minnesota Secretary of State sdrace.txt school boards reader', () => {
  it('derives ST_LEAID identifiers and statutory first-Monday-in-January term start dates', () => {
    expect(mnFederalDistrictId('ISD', 712)).toBe('MN-010712');
    expect(mnFederalDistrictId('SSD', 1)).toBe('MN-030001');
    expect(mnSchoolTermStart('2024-11-05')).toBe('2025-01-06');
    expect(mnSchoolTermStart('2026-11-03')).toBe('2027-01-04');
    expect(mnSdraceUrl('2026-11-03')).toBe(
      'https://electionresultsfiles.sos.mn.gov/20261103/sdrace.txt',
    );
  });

  it('merges last two regular cycles plus special elections, derives exact board size, sums multi-county votes, and holds future winners before January', () => {
    const cycle2022 = [
      // Multi-county contest split across two county rows for ISD #712 (Elect 4)
      sdraceLine({
        county: '69',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'ALICE MERCER',
        votes: 400,
      }),
      sdraceLine({
        county: '31',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'ALICE MERCER',
        votes: 250,
      }),
      sdraceLine({
        county: '69',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'BRIAN PATEL',
        votes: 520,
      }),
      sdraceLine({
        county: '69',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'CARLA GOMEZ',
        votes: 490,
      }),
      sdraceLine({
        county: '69',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'DAVID BROOKS',
        votes: 460,
      }),
      sdraceLine({
        county: '69',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'RUNNER UP',
        votes: 120,
      }),
      sdraceLine({
        county: '69',
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'WRITE-IN**',
        votes: 15,
      }),
    ].join('\n');

    const cycle2024 = [
      // Regular cycle Elect 3 -> total board size across 2022 + 2024 = 4 + 3 = 7
      sdraceLine({
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 3)',
        candidate: 'ELENA FOSTER',
        votes: 810,
      }),
      sdraceLine({
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 3)',
        candidate: 'FRANK NGUYEN',
        votes: 760,
      }),
      sdraceLine({
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 3)',
        candidate: 'GRACE OLSEN',
        votes: 710,
      }),
      // Special election should NOT inflate bodySize (still 7)
      sdraceLine({
        officeId: '0713',
        title: 'Special Election for School Board Member (ISD #712) (Elect 1)',
        candidate: 'HENRY VANCE',
        votes: 900,
      }),
    ].join('\n');

    const cycle2026 = [
      // Nov 2026 winners start 2027-01-04 -> held when readOn is 2026-12-24
      sdraceLine({
        officeId: '0712',
        title: 'School Board Member (ISD #712) (Elect 4)',
        candidate: 'INCOMING TRUSTEE',
        votes: 950,
      }),
    ].join('\n');

    const names = new Map([['MN-010712', 'Mountain Iron-Buhl Public Schools']]);
    const parsed = parseMnSdraceFiles(
      [
        { electionDate: '2022-11-08', text: cycle2022 },
        { electionDate: '2024-11-05', text: cycle2024 },
        { electionDate: '2026-11-03', text: cycle2026 },
      ],
      { readOn: '2026-12-24', districtNames: names },
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.boards).toHaveLength(1);
    expect(parsed?.boards[0]).toMatchObject({
      districtCode: 'ISD #712',
      stLeaid: 'MN-010712',
      bodySize: 7,
      sittingCount: 8, // 4 (2022) + 3 (2024) + 1 special
      specialWinnerCount: 1,
    });
    expect(parsed?.skippedFutureStart).toBe(1);
    expect(parsed?.rows.map((r) => r.holder?.full)).not.toContain('Incoming Trustee');
    expect(parsed?.rows.map((r) => r.holder?.full)).toContain('Alice Mercer');
    expect(parsed?.rows[0]).toMatchObject({
      directory: MN_SOS_SCHOOL_BOARDS.key,
      unit: { state: 'MN', name: 'Mountain Iron-Buhl Public Schools', kind: 'school_district' },
      bodySize: 7,
      selection: 'elected',
      electionMonth: 11,
    });
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('holds tied cutoff contests and skips ballot questions and aggregate write-in winners', () => {
    const text = [
      // Tie at cutoff for Elect 1
      sdraceLine({
        officeId: '0100',
        title: 'School Board Member (SSD #1) (Elect 1)',
        candidate: 'JORDAN ALPHA',
        votes: 300,
      }),
      sdraceLine({
        officeId: '0100',
        title: 'School Board Member (SSD #1) (Elect 1)',
        candidate: 'CASEY BETA',
        votes: 300,
      }),
      // Ballot question (YES/NO)
      sdraceLine({
        officeId: '0101',
        title: 'School District Question 1 (SSD #1)',
        candidate: 'YES',
        votes: 500,
      }),
      sdraceLine({
        officeId: '0101',
        title: 'School District Question 1 (SSD #1)',
        candidate: 'NO',
        votes: 400,
      }),
      // Write-in winner
      sdraceLine({
        officeId: '0102',
        title: 'School Board Member District 2 (SSD #1) (Elect 1)',
        candidate: 'WRITE-IN**',
        votes: 45,
      }),
    ].join('\n');

    const parsed = parseMnSdraceFiles([{ electionDate: '2024-11-05', text }], {
      readOn: '2026-12-24',
    });
    expect(parsed?.rows).toHaveLength(0);
    expect(parsed?.skippedTies).toBe(1);
    expect(parsed?.skippedWriteInWins).toBe(1);
  });

  it('reads sdrace.txt files through the fetcher', async () => {
    const body = sdraceLine({
      officeId: '0009',
      title: 'School Board Member (ISD #9) (Elect 1)',
      candidate: 'SAMUEL CHEN',
      votes: 412,
    });
    const bytesByKey = new Map<string, Uint8Array>();
    const ctx = {
      today: '2026-12-24',
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          const key = `k:${req.url}`;
          bytesByKey.set(key, new TextEncoder().encode(body));
          return Promise.resolve({
            kind: 'ok',
            finalUrl: req.url,
            cacheKey: key,
            contentType: 'text/plain',
          });
        },
      },
    } as unknown as RunContext;

    const read = await readMnSosSchoolBoards(ctx, { dates: ['2024-11-05'] });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.counts.holders).toBe(1);
      expect(read.rows[0]?.holder?.full).toBe('Samuel Chen');
    }

    const districtNames = mnDistrictNamesFromUnits([
      {
        state: 'MN',
        kind: 'school_district',
        name: 'Aitkin Independent School District No. 1',
      },
      {
        state: 'MN',
        kind: 'school_district',
        name: 'Minneapolis Special School District No. 1',
      },
      {
        state: 'MN',
        kind: 'school_district',
        name: 'Brainerd Independent School District No. 9',
      },
      {
        state: 'MN',
        kind: 'school_district',
        name: 'Anoka-Hennepin Public School District 11',
      },
      {
        state: 'WI',
        kind: 'school_district',
        name: 'Other State School District No. 9',
      },
    ]);
    expect(districtNames.get('ISD #1')).toBe('Aitkin Independent School District No. 1');
    expect(districtNames.get('MN-010001')).toBe('Aitkin Independent School District No. 1');
    expect(districtNames.get('SSD #1')).toBe('Minneapolis Special School District No. 1');
    expect(districtNames.get('MN-030001')).toBe('Minneapolis Special School District No. 1');
    expect(districtNames.get('ISD #9')).toBe('Brainerd Independent School District No. 9');
    expect(districtNames.get('ISD #11')).toBe('Anoka-Hennepin Public School District 11');

    const namedRead = await readMnSosSchoolBoards(ctx, {
      dates: ['2024-11-05'],
      districtNames,
    });
    expect(namedRead.kind).toBe('ok');
    if (namedRead.kind === 'ok') {
      expect(namedRead.rows[0]?.unit.name).toBe('Brainerd Independent School District No. 9');
    }
  });

  it('matches Census/NCES Minnesota school district names without embedded district numbers and separates ISD 1 from SSD 1', () => {
    expect(MN_SCHOOL_DISTRICTS).toHaveLength(329);
    expect(MN_SEVEN_SEAT_SCHOOL_DISTRICTS.size).toBe(162);
    expect(mnSchoolDistrictByCode('ISD', 1)).toMatchObject({
      ncesId: '2702760',
      unitName: 'Aitkin Public School District',
      verifiedSeats: 7,
    });
    expect(mnSchoolDistrictByCode('SSD', 1)).toMatchObject({
      ncesId: '2721240',
      unitName: 'Minneapolis Public School District',
    });
    expect(mnSchoolDistrictByCode('SSD', 6)).toMatchObject({
      ncesId: '2733270',
      unitName: 'South St. Paul Public School District',
      verifiedSeats: 7,
    });

    const mapped = mnDistrictNamesFromUnits([
      { state: 'MN', kind: 'school_district', name: 'Aitkin Public School District' },
      { state: 'MN', kind: 'school_district', name: 'Minneapolis Public School District' },
      { state: 'MN', kind: 'school_district', name: 'South St. Paul Public School District' },
      { state: 'MN', kind: 'school_district', name: 'Mountain Iron-Buhl School District' },
      { state: 'MN', kind: 'school_district', name: 'Franconia Public School District' },
    ]);
    expect(mapped.get('ISD #1')).toBe('Aitkin Public School District');
    expect(mapped.get('MN-010001')).toBe('Aitkin Public School District');
    expect(mapped.get('SSD #1')).toBe('Minneapolis Public School District');
    expect(mapped.get('MN-030001')).toBe('Minneapolis Public School District');
    expect(mapped.get('SSD #6')).toBe('South St. Paul Public School District');
    expect(mapped.get('MN-030006')).toBe('South St. Paul Public School District');
    expect(mapped.get('ISD #712')).toBe('Mountain Iron-Buhl School District');
    expect(mapped.get('MN-010712')).toBe('Mountain Iron-Buhl School District');

    const singleCycle = [
      sdraceLine({
        officeId: '0001',
        title: 'School Board Member (ISD #1) (Elect 3)',
        candidate: 'MARIA ALVAREZ',
        votes: 900,
      }),
      sdraceLine({
        officeId: '0006',
        title: 'School Board Member (SSD #6) (Elect 3)',
        candidate: 'DEVON PARK',
        votes: 850,
      }),
    ].join('\n');

    const parsed = parseMnSdraceFiles([{ electionDate: '2024-11-05', text: singleCycle }], {
      readOn: '2026-12-24',
      districtNames: mapped,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.bodySize, r.holder?.full])).toEqual([
      ['Aitkin Public School District', 7, 'Maria Alvarez'],
      ['South St. Paul Public School District', 7, 'Devon Park'],
    ]);
  });
});
