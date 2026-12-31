import { describe, expect, it } from 'vitest';
import {
  MI_COURTS_DIRECTORY_BASE_URL,
  buildMiCourtDirectoryRows,
  canonicalMiCourtOfficeTitle,
  parseMiCountyDirectoryJson,
} from './mi-courts-directory.ts';

describe('mi-courts-directory', () => {
  it('canonicalizes Michigan Circuit, District (incl. 95th-A), and Probate court labels', () => {
    expect(canonicalMiCourtOfficeTitle('6th Circuit Court', 'Oakland')).toBe(
      'Circuit Judge, 6th Judicial Circuit',
    );
    expect(canonicalMiCourtOfficeTitle('52nd District Court', 'Oakland')).toBe(
      'District Judge, 52nd District',
    );
    expect(canonicalMiCourtOfficeTitle('95th-A District Court', 'Menominee')).toBe(
      'District Judge, 95th-A District',
    );
    expect(canonicalMiCourtOfficeTitle('Probate Court', 'Alcona')).toBe(
      'Judge of Probate, Alcona County',
    );
    expect(canonicalMiCourtOfficeTitle('Magistrate Office', 'Wayne')).toBeNull();
  });

  it('settles bare Chief Judge rows from 2022/2024/2026 wins, holds unmatched ones, and applies Jan 1 2027 winners', () => {
    const payload = {
      countyName: 'Oakland',
      courts: [
        {
          courtName: '6th Circuit Court',
          judges: [{ fullName: 'Hon. Ada Example', title: 'Circuit Judge', phone: '248-555-0100' }],
        },
        {
          courtName: 'Chief Judges',
          judges: [
            { fullName: 'Hon. Bo Sample', title: 'Chief Judge' },
            { fullName: 'Hon. Casey Unmatched', title: 'Chief Judge' },
            { fullName: 'Dana Staff', title: 'Court Administrator' },
          ],
        },
      ],
    };

    const records = parseMiCountyDirectoryJson(payload);
    const built = buildMiCourtDirectoryRows({
      records,
      priorWins: [
        {
          judgeName: 'Bo Sample',
          officeTitle: 'District Judge, 52nd District',
          electionYear: 2022,
          electionDate: '2022-11-08',
        },
        {
          judgeName: 'Eli Incoming',
          officeTitle: 'Circuit Judge, 6th Judicial Circuit',
          electionYear: 2026,
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          termEnd: '2032-12-31',
        },
      ],
      sourceUrl: `${MI_COURTS_DIRECTORY_BASE_URL}63`,
      readOn: '2027-01-04',
    });

    expect(built.settledChiefJudges).toBe(1);
    expect(built.heldChiefJudges).toBe(1);
    expect(built.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Circuit Judge, 6th Judicial Circuit', 'Ada Example', null],
      ['Circuit Judge, 6th Judicial Circuit', 'Eli Incoming', null],
      ['District Judge, 52nd District', 'Bo Sample', 'Chief Judge'],
    ]);
    // Ensure unmatched Chief Judge and Court Administrator are never emitted.
    expect(built.rows.some((r) => r.holder?.full.includes('Unmatched'))).toBe(false);
    expect(built.rows.some((r) => r.holder?.full.includes('Staff'))).toBe(false);
  });
});
