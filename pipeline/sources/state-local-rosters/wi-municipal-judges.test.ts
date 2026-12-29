import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import {
  WI_MUNICIPAL_JUDGES,
  WI_MUNICIPAL_JUDGES_URL,
  isWiMunicipalJudgesDailyRefreshDue,
  parseSeiDate,
  parseWiMunicipalJudgePost,
  parseWiMunicipalJudgesRows,
  parseWiMunicipalJudgesXlsx,
} from './wi-municipal-judges.ts';

describe('Wisconsin Ethics Commission municipal judge SEI reader', () => {
  it('enables daily refresh from January 2 through January 12 and defers to weekly cadence outside that window', () => {
    expect(isWiMunicipalJudgesDailyRefreshDue('2026-12-31T03:17:00.000Z', '2027-01-01')).toBe(
      false,
    );
    expect(isWiMunicipalJudgesDailyRefreshDue('2027-01-01T03:17:00.000Z', '2027-01-02')).toBe(true);
    expect(isWiMunicipalJudgesDailyRefreshDue('2027-01-02T03:17:00.000Z', '2027-01-02')).toBe(
      false,
    );
    expect(isWiMunicipalJudgesDailyRefreshDue('2027-01-04T03:17:00.000Z', '2027-01-05')).toBe(true);
    expect(isWiMunicipalJudgesDailyRefreshDue('2027-01-11T03:17:00.000Z', '2027-01-12')).toBe(true);
    expect(isWiMunicipalJudgesDailyRefreshDue('2027-01-12T03:17:00.000Z', '2027-01-13')).toBe(
      false,
    );
    expect(isWiMunicipalJudgesDailyRefreshDue(undefined, '2027-01-06')).toBe(true);
    expect(isWiMunicipalJudgesDailyRefreshDue(undefined, '2027-02-01')).toBe(false);
  });

  it('parses single-municipality, Milwaukee branch, disambiguated town, joint court, and reserve Post Descriptions', () => {
    expect(parseWiMunicipalJudgePost('Allouez, Village of')).toEqual({
      kind: 'single',
      unitName: 'Allouez village',
      unitKind: 'city',
      county: null,
      officeTitle: 'Allouez village Municipal Judge',
      seat: null,
    });
    expect(parseWiMunicipalJudgePost('Village of Hortonville')).toEqual({
      kind: 'single',
      unitName: 'Hortonville village',
      unitKind: 'city',
      county: null,
      officeTitle: 'Hortonville village Municipal Judge',
      seat: null,
    });
    expect(parseWiMunicipalJudgePost('Fontana, Village of')).toEqual({
      kind: 'single',
      unitName: 'Fontana-on-Geneva Lake village',
      unitKind: 'city',
      county: null,
      officeTitle: 'Fontana-on-Geneva Lake village Municipal Judge',
      seat: null,
    });
    expect(parseWiMunicipalJudgePost('Dunn, Town of')).toEqual({
      kind: 'single',
      unitName: 'Dunn town',
      unitKind: 'township',
      county: 'Dane County',
      officeTitle: 'Dunn town Municipal Judge',
      seat: null,
    });
    expect(parseWiMunicipalJudgePost('Milwaukee, City of--Branch 2')).toEqual({
      kind: 'single',
      unitName: 'Milwaukee city',
      unitKind: 'city',
      county: null,
      officeTitle: 'Milwaukee city Municipal Judge, Branch 2',
      seat: 'Branch 2',
    });
    expect(parseWiMunicipalJudgePost('Rock County (City of Evansville and Town of Union)')).toEqual(
      {
        kind: 'joint',
        officeTitle: 'Municipal Judge, Evansville and Union Joint Municipal Court',
      },
    );
    expect(parseWiMunicipalJudgePost('City of Portage/Village of Endeavor')).toEqual({
      kind: 'joint',
      officeTitle: 'Municipal Judge, Portage and Endeavor Joint Municipal Court',
    });
    expect(
      parseWiMunicipalJudgePost(
        'Columbia County and Marquette County (City of Portage and Village of Endeavor)',
      ),
    ).toEqual({
      kind: 'joint',
      officeTitle: 'Municipal Judge, Portage and Endeavor Joint Municipal Court',
    });
    expect(parseWiMunicipalJudgePost('Municipal Court Reserve Judge')).toEqual({
      kind: 'reserve',
    });
  });

  it('converts Excel serial dates and string dates into ISO dates', () => {
    expect(parseSeiDate(46358)).toBe('2026-12-02');
    expect(parseSeiDate('12/14/2026')).toBe('2026-12-14');
    expect(parseSeiDate('2027-01-05')).toBe('2027-01-05');
    expect(parseSeiDate(null)).toBeNull();
    expect(parseSeiDate('')).toBeNull();
  });

  it('seats unambiguous incumbents only, tracks challengers separately, holds two-incumbent courts, and parses xlsx', async () => {
    const sheetRows: (string | number | null)[][] = [
      ['Clerks: Below is a list of all known possible 2027 municipal judge candidates.'],
      ['Updated: 12/14/2026'],
      ['Filer Name', '2027 SEI Filing Date', 'Incumbent/Challenger', 'Post Description'],
      ['Alder, Morgan A.', 46358, 'I', 'Allouez, Village of'],
      ['Birch, Jordan', 46360, 'I', 'Milwaukee, City of--Branch 1'],
      ['Cedar, Avery l', null, 'I', 'Butler, Village of'],
      ['Delta, Casey M.', null, 'I', 'Dunn, Town of'],
      ['Elm, Riley K.', 46359, 'I', 'Rock County (City of Evansville and Town of Union)'],
      ['Firth, Taylor', 46361, 'I', 'Hortonville, Village of'],
      ['Grove, Quinn', 46362, 'C', 'Village of Hortonville'],
      ['Harbor, Rowan', null, 'C', 'Sun Prairie, City of'],
      ['Iris, Devon', null, 'I', 'Sun Prairie, City of'],
      // Two incumbents for the same court (merged across spelling variants) must be held.
      ['Juniper, Alex', null, 'I', 'Burlington, Town of'],
      ['Kestrel, Jamie', null, 'I', 'Town of Burlington'],
      ['Linden, Sam', null, 'I', 'City of Portage/Village of Endeavor'],
      [
        'Maple, Chris',
        null,
        'I',
        'Columbia County and Marquette County (City of Portage and Village of Endeavor)',
      ],
      // Non-elected reserve judge must be skipped.
      ['North, Pat', null, 'I', 'Municipal Court Reserve Judge'],
    ];

    const bytes = await writeXlsx([{ name: 'Sheet1', rows: sheetRows }]);
    const parsed = await parseWiMunicipalJudgesXlsx(bytes, {
      sourceUrl: WI_MUNICIPAL_JUDGES_URL,
      readOn: '2026-12-27',
    });

    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.asOf).toBe('2026-12-14');
    expect(parsed.filingDateCount).toBe(5);
    expect(parsed.totalDataRows).toBe(14);

    // 7 unambiguous incumbents seated (Allouez, Milwaukee Br 1, Butler, Dunn, Evansville/Union, Hortonville, Sun Prairie).
    expect(
      parsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.unit.kind, r.unit.county]),
    ).toEqual([
      ['Allouez village Municipal Judge', 'Morgan A. Alder', 'city', null],
      ['Butler village Municipal Judge', 'Avery L. Cedar', 'city', null],
      ['Dunn town Municipal Judge', 'Casey M. Delta', 'township', 'Dane County'],
      ['Hortonville village Municipal Judge', 'Taylor Firth', 'city', null],
      ['Milwaukee city Municipal Judge, Branch 1', 'Jordan Birch', 'city', null],
      ['Municipal Judge, Evansville and Union Joint Municipal Court', 'Riley K. Elm', null, null],
      ['Sun Prairie city Municipal Judge', 'Devon Iris', 'city', null],
    ]);

    // Challengers are tracked separately and never appear as seated officeholders.
    expect(parsed.challengers).toEqual([
      {
        officeTitle: 'Hortonville village Municipal Judge',
        name: 'Quinn Grove',
        filingDate: '2026-12-06',
      },
      {
        officeTitle: 'Sun Prairie city Municipal Judge',
        name: 'Rowan Harbor',
        filingDate: null,
      },
    ]);
    for (const row of parsed.rows) {
      expect(row.holder?.full).not.toBe('Quinn Grove');
      expect(row.holder?.full).not.toBe('Rowan Harbor');
      expect(row.directory).toBe(WI_MUNICIPAL_JUDGES.key);
      expect(row.asOf).toBe('2026-12-14');
    }

    // Both duplicate-incumbent courts are held as ambiguous.
    expect(parsed.ambiguousCourts).toEqual([
      'Burlington town Municipal Judge',
      'Municipal Judge, Portage and Endeavor Joint Municipal Court',
    ]);
  });

  it('returns null when the workbook lacks the expected header row', () => {
    const parsed = parseWiMunicipalJudgesRows([['Unexpected', 'Header']], {
      sourceUrl: WI_MUNICIPAL_JUDGES_URL,
      readOn: '2026-12-27',
    });
    expect(parsed).toBeNull();
  });
});
