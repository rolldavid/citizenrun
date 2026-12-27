import { describe, expect, it } from 'vitest';
import {
  NV_2026_DEFAULT_TERM_START,
  NV_2026_EDUCATION_TERM_START,
  NV_2026_NOVEMBER_TERM_START,
  NV_CLARK_ELECTED_2026_URL,
  NV_CLARK_SITTING_OFFICIALS_URL,
  clarkRemovalRatioAlarm,
  isClarkContactLine,
  isNvWinnerSeatedOn,
  mergeClarkElectedAndSitting,
  nvWinnerTermStart,
  parseClarkElected2026Pages,
  parseClarkSittingOfficialsPages,
} from './nv-clark-elected.ts';
import type { PdfItem } from './va.ts';

function rowItems(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, width: 0, str }));
}

describe('nv-clark-elected', () => {
  it('enforces Nevada statutory term-start handover dates across office classes', () => {
    // Legislators and Reno/Sparks winners sit since November 4, 2026.
    expect(nvWinnerTermStart('State Assembly, District 12')).toBe(NV_2026_NOVEMBER_TERM_START);
    expect(nvWinnerTermStart('State Senator, District 6')).toBe(NV_2026_NOVEMBER_TERM_START);
    expect(nvWinnerTermStart('City Council, Ward 1', 'Reno')).toBe(NV_2026_NOVEMBER_TERM_START);
    expect(nvWinnerTermStart('Mayor', 'City of Sparks')).toBe(NV_2026_NOVEMBER_TERM_START);

    // Regents and State Board of Education sit on January 5, 2027.
    expect(nvWinnerTermStart('Board of Regents, District 2')).toBe(NV_2026_EDUCATION_TERM_START);
    expect(nvWinnerTermStart('State Board of Education, District 1')).toBe(
      NV_2026_EDUCATION_TERM_START,
    );

    // County and state executive winners do not sit before January 4, 2027.
    expect(nvWinnerTermStart('County Commissioner, District E')).toBe(NV_2026_DEFAULT_TERM_START);
    expect(nvWinnerTermStart('Clark County Sheriff')).toBe(NV_2026_DEFAULT_TERM_START);
    expect(nvWinnerTermStart('Secretary of State')).toBe(NV_2026_DEFAULT_TERM_START);

    expect(isNvWinnerSeatedOn('State Assembly, District 12', '2026-12-28')).toBe(true);
    expect(isNvWinnerSeatedOn('City Council, Ward 2', '2026-12-28', 'Reno')).toBe(true);
    expect(isNvWinnerSeatedOn('County Commissioner, District E', '2027-01-03')).toBe(false);
    expect(isNvWinnerSeatedOn('County Commissioner, District E', '2027-01-04')).toBe(true);
    expect(isNvWinnerSeatedOn('Secretary of State', '2027-01-03')).toBe(false);
    expect(isNvWinnerSeatedOn('Secretary of State', '2027-01-04')).toBe(true);
    expect(isNvWinnerSeatedOn('Board of Regents, District 3', '2027-01-04')).toBe(false);
    expect(isNvWinnerSeatedOn('Board of Regents, District 3', '2027-01-05')).toBe(true);
  });

  it('strips home addresses, phone numbers, and emails at parse time and holds pre-Jan-4 winners', () => {
    const page: PdfItem[] = [
      ...rowItems(760, [[40, '2026 Elected Candidates - Updated December 21, 2026']]),
      ...rowItems(730, [
        [40, 'OFFICE'],
        [250, 'NAME'],
        [425, 'PARTY'],
        [490, 'TERM'],
      ]),
      // June primary unopposed winner (county commissioner) with residential address and phone lines below
      ...rowItems(700, [
        [40, 'County Commissioner, District E'],
        [250, 'Jordan Alvarez (Unopposed)'],
        [425, 'DEM'],
        [490, '4'],
      ]),
      ...rowItems(688, [[250, '1420 Desert Sage Ave']]),
      ...rowItems(676, [[250, 'Las Vegas, NV 89101']]),
      ...rowItems(664, [[250, '(702) 555-0199']]),
      ...rowItems(652, [[250, 'jordan.home@example.net']]),
      // State Assembly winner (already seated since November 4, 2026)
      ...rowItems(630, [
        [40, 'State Assembly, District 14'],
        [250, 'Morgan Patel'],
        [425, 'DEM'],
        [490, '2'],
      ]),
      // Appointed legislator post-election (kept with appointed mark)
      ...rowItems(610, [
        [40, 'State Assembly, District 3'],
        [250, 'Casey Brooks (Appointed)'],
        [425, 'DEM'],
        [490, '2'],
      ]),
      // Vacant judicial department (skipped)
      ...rowItems(590, [
        [40, 'District Court Judge, 8th Judicial District, Dept. 6'],
        [250, 'Vacant - To Be Appointed'],
        [425, 'NP'],
        [490, '6'],
      ]),
      // Board of Regents 2-year transition term
      ...rowItems(570, [
        [40, 'Board of Regents, District 2'],
        [250, 'Taylor Kim'],
        [425, 'NP'],
        [490, '2'],
      ]),
    ];

    const beforeJan4 = parseClarkElected2026Pages([page], {
      sourceUrl: NV_CLARK_ELECTED_2026_URL,
      readOn: '2026-12-28',
    });
    expect(beforeJan4).not.toBeNull();
    expect(beforeJan4?.asOf).toBe('2026-12-21');
    expect(beforeJan4?.vacantCount).toBe(1);
    expect(beforeJan4?.droppedContactLines).toBe(4);
    // Only the two legislators sit before January 4; county commissioner and regent are held.
    expect(beforeJan4?.rows.map((r) => [r.officeTitle, r.holder?.full, r.selection])).toEqual([
      ['State Assembly, District 14', 'Morgan Patel', 'elected'],
      ['State Assembly, District 3', 'Casey Brooks', 'appointed'],
    ]);
    expect(beforeJan4?.heldIncoming.map((h) => [h.row.officeTitle, h.termStartsOn])).toEqual([
      ['County Commissioner', '2027-01-04'],
      ['Board of Regents, District 2', '2027-01-05'],
    ]);

    // Zero PII anywhere in rows, quotes, or unread lines.
    const serialized = JSON.stringify(beforeJan4);
    expect(serialized).not.toMatch(/1420 Desert Sage|89101|555-0199|example\.net/i);

    // On January 4, 2027: county commissioner sits, regent still held until January 5.
    const onJan4 = parseClarkElected2026Pages([page], {
      sourceUrl: NV_CLARK_ELECTED_2026_URL,
      readOn: '2027-01-04',
    });
    expect(onJan4?.rows.map((r) => r.holder?.full)).toEqual([
      'Jordan Alvarez',
      'Morgan Patel',
      'Casey Brooks',
    ]);
    expect(onJan4?.heldIncoming.map((h) => h.row.holder?.full)).toEqual(['Taylor Kim']);

    // On January 5, 2027: regent is seated with 2-year term ending 2029-01-05.
    const onJan5 = parseClarkElected2026Pages([page], {
      sourceUrl: NV_CLARK_ELECTED_2026_URL,
      readOn: '2027-01-05',
    });
    const regent = onJan5?.rows.find((r) => r.officeTitle === 'Board of Regents, District 2');
    expect(regent?.termYears).toBe(2);
    expect(regent?.termEnd).toBe('2029-01-05');
  });

  it('parses Clark sitting officials PDF preserving appointees, dropping PII, and skipping vacant/stale constables', () => {
    const page: PdfItem[] = [
      ...rowItems(760, [[40, 'Clark County Elected Officials - December 21, 2026']]),
      ...rowItems(730, [
        [40, 'OFFICE'],
        [215, 'PARTY'],
        [260, 'TERM'],
        [300, 'ELECYEAR'],
        [350, 'DISTRICT'],
        [410, 'NAME'],
      ]),
      ...rowItems(700, [
        [40, 'County Commissioner'],
        [215, 'DEM'],
        [260, '4'],
        [300, '2022'],
        [350, 'E'],
        [410, 'Outgoing Commissioner'],
      ]),
      ...rowItems(688, [[410, '8800 Flamingo Rd, Las Vegas, NV 89147']]),
      ...rowItems(676, [[410, '702-555-0144']]),
      ...rowItems(650, [
        [40, 'Clark County School Board Trustee'],
        [215, 'NP'],
        [260, '4'],
        [300, '2024'],
        [350, 'A'],
        [410, 'Avery Santos (Appointed)'],
      ]),
      ...rowItems(630, [
        [40, 'Moapa Valley Town Advisory Board'],
        [215, 'NP'],
        [260, '2'],
        [300, '2024'],
        [350, ''],
        [410, 'Vacant'],
      ]),
      // Stale pre-2022 constable entries must be skipped.
      ...rowItems(610, [
        [40, 'Las Vegas Township Constable'],
        [215, 'DEM'],
        [260, '4'],
        [300, '2020'],
        [350, ''],
        [410, 'Former Constable'],
      ]),
      ...rowItems(590, [
        [40, 'Searchlight Township Constable'],
        [215, 'REP'],
        [260, '4'],
        [300, '2021'],
        [350, ''],
        [410, 'Old Searchlight Constable'],
      ]),
    ];

    const sitting = parseClarkSittingOfficialsPages([page], {
      sourceUrl: NV_CLARK_SITTING_OFFICIALS_URL,
      readOn: '2026-12-28',
    });
    expect(sitting).not.toBeNull();
    expect(sitting?.asOf).toBe('2026-12-21');
    expect(sitting?.appointedCount).toBe(1);
    expect(sitting?.vacantCount).toBe(1);
    expect(sitting?.droppedContactLines).toBe(2);
    expect(
      sitting?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.selection]),
    ).toEqual([
      ['Clark County', 'County Commissioner', 'District E', 'Outgoing Commissioner', 'elected'],
      [
        'Clark County School District',
        'Board of School Trustees',
        'District A',
        'Avery Santos',
        'appointed',
      ],
    ]);
    expect(JSON.stringify(sitting)).not.toMatch(/Flamingo|89147|555-0144/i);

    // Merging with a 2026 winner replaces Outgoing Commissioner ONLY from 2027-01-04 onward.
    const winnerPage: PdfItem[] = [
      ...rowItems(730, [
        [40, 'OFFICE'],
        [250, 'NAME'],
        [425, 'PARTY'],
        [490, 'TERM'],
      ]),
      ...rowItems(700, [
        [40, 'County Commissioner, District E'],
        [250, 'Jordan Alvarez'],
        [425, 'DEM'],
        [490, '4'],
      ]),
    ];
    const winnersJan4 = parseClarkElected2026Pages([winnerPage], {
      sourceUrl: NV_CLARK_ELECTED_2026_URL,
      readOn: '2027-01-04',
    });

    const mergedDec28 = mergeClarkElectedAndSitting(
      sitting?.rows ?? [],
      winnersJan4?.rows ?? [],
      '2026-12-28',
    );
    expect(mergedDec28.find((r) => r.officeTitle === 'County Commissioner')?.holder?.full).toBe(
      'Outgoing Commissioner',
    );

    const mergedJan4 = mergeClarkElectedAndSitting(
      sitting?.rows ?? [],
      winnersJan4?.rows ?? [],
      '2027-01-04',
    );
    expect(mergedJan4.find((r) => r.officeTitle === 'County Commissioner')?.holder?.full).toBe(
      'Jordan Alvarez',
    );
  });

  it('detects contact lines and raises an alarm when more than 5% of sitting rows disappear', () => {
    expect(isClarkContactLine('1234 Oak St, Las Vegas, NV 89102')).toBe(true);
    expect(isClarkContactLine('(702) 555-0100')).toBe(true);
    expect(isClarkContactLine('PO Box 12345')).toBe(true);
    expect(isClarkContactLine('County Commissioner, District A')).toBe(false);

    expect(clarkRemovalRatioAlarm(304, 295)).toEqual({
      alarm: false,
      dropRatio: (304 - 295) / 304,
    });
    expect(clarkRemovalRatioAlarm(304, 285).alarm).toBe(true);
  });
});
