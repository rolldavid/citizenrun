import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { ksParseContext } from '../../filings/adapters/ks-sos/__fixtures__/zz-parse-context.fixtures.ts';
import type { ParseContext } from '../../filings/types.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { contestRow, resolveResultContest } from './contest.ts';
import { ksListOfficeText, ksRace, resolveOffice } from './contest-maps/ks.ts';
import {
  KS_RESULTS_URL,
  SOURCE,
  SOURCE_IDS,
  ksPrimaryDay,
  ksTotalsFiles,
  sameJudge,
} from './ks.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-1/ks');
const GENERAL =
  'https://sos.ks.gov/elections/24elec/2024-General-Election-Official-Vote-Totals.pdf';
const PRIMARY = 'https://sos.ks.gov/elections/24elec/2024-Primary-Official-Vote-Totals.pdf';
const GENERAL_2026 =
  'https://sos.ks.gov/elections/26elec/2026-General-Election-Official-Vote-Totals.pdf';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contests(list: readonly ContestTally[], name: string): ContestTally[] {
  return list.filter((t) => t.contestName === name);
}

function votes(tally: ContestTally | undefined): [string, string | null, number][] {
  return (tally?.candidates ?? []).map((c) => [c.name, c.partyText, c.votes]);
}

/** A one-page PDF in the layout of the Official Vote Totals: a title, the header, then lines. */
async function layoutPdf(
  title: string,
  lines: readonly (readonly string[])[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const at = [110, 146, 399, 450];
  page.drawText(title, { x: 233, y: 721, size: 9, font });
  ['Race', 'Candidate', 'Votes', 'Percent'].forEach((text, i) => {
    page.drawText(text, { x: at[i] ?? 0, y: 674, size: 9, font });
  });
  lines.forEach((cells, row) => {
    const y = 656 - row * 16;
    if (cells.length === 1) {
      page.drawText(cells[0] ?? '', { x: 110, y, size: 9, font });
      return;
    }
    cells.forEach((text, i) => {
      page.drawText(text, { x: at[i + 1] ?? 0, y, size: 9, font });
    });
  });
  return doc.save();
}

describe('ks-sos-results source', () => {
  it('is an export resolved through the inventory, certified by its title', () => {
    expect(SOURCE_IDS).toEqual(['ks-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'ks-sos-results',
      state: 'KS',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official Vote Totals',
    });
  });
});

describe('ks-sos-results parse', () => {
  it('a general election’s totals, hand-checked against the PDF', async () => {
    const list = await SOURCE.parse(
      bytes('2024-General-Election-Official-Vote-Totals.pdf'),
      '2024-11-05',
    );
    expect(list).toHaveLength(355);
    const [president] = contests(list, 'President / Vice President');
    expect(president).toMatchObject({
      partyText: null,
      jurisdictionText: null,
      electionLabel: '2024 General Election',
      magnitude: null,
    });
    expect(votes(president)).toEqual([
      ['Chase Oliver / Mike ter Maat', 'L', 7_614],
      ['Donald J. Trump / JD Vance', 'R', 758_802],
      ['Kamala D. Harris / Tim Walz', 'D', 544_853],
      ['Robert F. Kennedy Jr./ Nicole Shanahan', 'i', 16_322],
    ]);
    // A retention race: its choices are YES and NO, and the judge's name is preserved.
    const retention82 = contests(list, 'District Court Judge 8-2')[0];
    expect(votes(retention82)).toEqual([
      ['NO', null, 5_050],
      ['YES', null, 17_688],
    ]);
    expect(retention82?.retentionCandidate).toBeTruthy();
    // The first page's last race, at the page's foot.
    expect(votes(contests(list, 'Kansas Senate 7')[0])).toEqual([
      ['Dave Dannov', 'R', 16_085],
      ['Ethan Corson', 'D', 29_014],
    ]);
  });

  it('a primary’s race is one contest per party', async () => {
    const list = await SOURCE.parse(bytes('2024-Primary-Official-Vote-Totals.pdf'), '2024-08-06');
    const house = contests(list, 'United States House of Representatives 2');
    expect(house.map((t) => t.partyText)).toEqual(['D', 'R']);
    expect(house[0]?.electionLabel).toBe('2024 Primary Election');
    expect(votes(house[0])).toEqual([
      ['Matt Kleinmann', 'D', 12_670],
      ['Nancy Boyda', 'D', 13_571],
    ]);
    expect(votes(house[1])).toEqual([
      ['Chad Young', 'R', 3_412],
      ['Derek Schmidt', 'R', 34_971],
      ['Jeff Kahrs', 'R', 11_634],
      ['Michael A. Ogle', 'R', 2_858],
      ['Shawn Tiffany', 'R', 13_013],
    ]);
  });

  it('a file whose title names another election is refused', async () => {
    await expect(
      SOURCE.parse(bytes('2024-General-Election-Official-Vote-Totals.pdf'), '2020-11-03'),
    ).rejects.toThrow(ResultsFormatError);
    await expect(
      SOURCE.parse(bytes('2024-Primary-Official-Vote-Totals.pdf'), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a date that is neither the primary nor the general is refused', async () => {
    await expect(
      SOURCE.parse(bytes('2024-General-Election-Official-Vote-Totals.pdf'), '2024-03-19'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('bytes that are not a PDF are refused', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('Race,Votes\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a percent the PDF draws in two fonts is one cell (the 2026 general)', async () => {
    // `47.61%` is three text items, `47.6`, `1` and `%`: the `1` is set in another font.
    const list = await SOURCE.parse(
      bytes('2026-General-Election-Official-Vote-Totals.pdf'),
      '2026-11-03',
    );
    expect(list).toHaveLength(248);
    expect(votes(contests(list, 'Secretary of State')[0])).toEqual([
      ['Jennifer Day', 'D', 526_060],
      ['Pat Proctor', 'R', 531_709],
      ['Scott E. Morgan', 'UK', 47_043],
    ]);
  });

  it('a retention race may name its judge with and without a middle name (the 2018 general)', async () => {
    // `Carl William Ossmann - "YES"`, then `Carl Ossmann - "NO"`.
    const list = await SOURCE.parse(
      bytes('2018_General_Election_Official_Votes_Cast.pdf'),
      '2018-11-06',
    );
    expect(list).toHaveLength(245);
    const retention0309 = contests(list, 'District Court Judge 003-09')[0];
    expect(votes(retention0309)).toEqual([
      ['NO', null, 17_344],
      ['YES', null, 44_560],
    ]);
    expect(retention0309?.retentionCandidate).toBe('Carl William Ossmann');
    expect(sameJudge('Carl William Ossmann', 'Carl Ossmann')).toBe(true);
    expect(sameJudge('Henry W. Green Jr', 'Henry W. Green Jr')).toBe(true);
    expect(sameJudge('Fixture One', 'Fixture Two')).toBe(false);
    expect(sameJudge('Ann Fixture', 'Bea Fixture')).toBe(false);
  });

  it('a line of another shape, or a retention race naming two judges, is refused', async () => {
    const title = '2024 General Election';
    const good = await layoutPdf(title, [['Fixture Race 1'], ['R-Fixture One', '10', '100.00%']]);
    expect(votes((await SOURCE.parse(good, '2024-11-05'))[0])).toEqual([['Fixture One', 'R', 10]]);
    const stray = await layoutPdf(title, [['Fixture Race 1'], ['Fixture One', 'ten']]);
    await expect(SOURCE.parse(stray, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    const twoJudges = await layoutPdf(title, [
      ['Fixture Judge 1'],
      ['Fixture One - "YES"', '10', '50.00%'],
      ['Fixture Two - "NO"', '10', '50.00%'],
    ]);
    await expect(SOURCE.parse(twoJudges, '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});

describe('ks-sos-results page', () => {
  it('lists each primary and general file by its date, never the presidential primary', () => {
    const files = ksTotalsFiles(decodeText(bytes('election-results.html')), KS_RESULTS_URL);
    expect(files.get('2024-11-05')).toBe(GENERAL);
    expect(files.get('2024-08-06')).toBe(PRIMARY);
    expect(files.get('2018-11-06')).toBe(
      'https://sos.ks.gov/elections/18elec/2018_General_Election_Official_Votes_Cast.pdf',
    );
    expect(files.has('2024-03-19')).toBe(false);
    expect([...files.values()].some((url) => /Presidential/u.test(url))).toBe(false);
  });

  it('the primary is the first Tuesday of August', () => {
    expect(ksPrimaryDay(2024)).toBe('2024-08-06');
    expect(ksPrimaryDay(2022)).toBe('2022-08-02');
    expect(ksPrimaryDay(2026)).toBe('2026-08-04');
  });
});

describe('ks-sos-results fetch', () => {
  const bodies = {
    [KS_RESULTS_URL]: bytes('election-results.html'),
    [GENERAL]: bytes('2024-General-Election-Official-Vote-Totals.pdf'),
  };

  it('downloads a date’s file found on the results page', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({ date: '2024-11-05', url: GENERAL });
    expect(fetcher.calls.map((c) => [c.url, c.class, c.state])).toEqual([
      [KS_RESULTS_URL, 'adapter', 'KS'],
      [GENERAL, 'adapter', 'KS'],
    ]);
  });

  it('lists the page’s dates, and a date it lacks fetches nothing more', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    expect(await SOURCE.listDates(ctx)).toContain('2022-08-02');
    expect(await SOURCE.fetchDate(ctx, '2025-11-04', null)).toBeNull();
    expect(fetcher.calls.map((c) => c.url)).toEqual([KS_RESULTS_URL, KS_RESULTS_URL]);
  });
});

/** A one-candidate tally of a race, as the parser gives it. */
function raceTally(contestName: string, partyText: string | null = null): ContestTally {
  return {
    contestName,
    jurisdictionText: null,
    districtText: null,
    partyText,
    electionLabel: '2026 General Election',
    magnitude: null,
    candidates: [{ name: 'Fixture Person', partyText, votes: 1, writeIn: false }],
    writeInTotal: 0,
  };
}

function placed(contestName: string, date = '2026-11-03', parse: ParseContext = ksParseContext) {
  return resolveOffice(contestRow('KS', raceTally(contestName), date, GENERAL_2026), parse);
}

describe('the Kansas results contest map', () => {
  it('reads a race’s office and numbers, padded or not', () => {
    expect(ksRace('Kansas House of Representatives 73')).toEqual({
      office: 'Kansas House of Representatives',
      district: 73,
      position: null,
      division: null,
    });
    expect(ksRace('Member, State Board of Education 005')).toMatchObject({ district: 5 });
    expect(ksRace('Court of Appeals Judge -05')).toMatchObject({ district: null, position: 5 });
    expect(ksRace('Supreme Court Justice 4')).toMatchObject({ district: null, position: 4 });
    expect(ksRace('District Court Judge 001-03')).toMatchObject({ district: 1, division: 3 });
    expect(ksRace('District Magistrate Judge 012-04')).toMatchObject({ district: 12, position: 4 });
    expect(ksRace('Governor / Lt. Governor')).toEqual({
      office: 'Governor / Lt. Governor',
      district: null,
      position: null,
      division: null,
    });
    expect(ksListOfficeText(ksRace('District Court Judge 18-8'))).toBe(
      'District Court Judge, District 18, Division 8',
    );
    expect(ksListOfficeText(ksRace('District Magistrate Judge 25-1'))).toBe(
      'District Magistrate Judge, District 25, Position 1',
    );
  });

  it('places each office family as the candidate list’s map does', () => {
    expect(placed('United States Senate')).toBe('ks-kansas-u-s-senator-class-2');
    expect(placed('United States House of Representatives 3')).toBe(
      'ks-kansas-u-s-representative-congressional-district-3',
    );
    expect(placed('Governor / Lt. Governor')).toBe('ks-governor-of-kansas');
    expect(placed('Secretary of State')).toBe('ks-secretary-of-state-of-kansas');
    expect(placed('Kansas Senate 25')).toBe('ks-kansas-state-senate-district-25');
    expect(placed('Kansas House of Representatives 73')).toBe('ks-kansas-state-house-district-73');
    expect(placed('Member, State Board of Education 005')).toBe(
      'ks-kansas-state-board-of-education-district-5',
    );
    expect(placed('Supreme Court Justice 4')).toBe('ks-justice-kansas-supreme-court');
    expect(placed('Court of Appeals Judge -13')).toBe('ks-judge-kansas-court-of-appeals');
    expect(placed('District Court Judge 18-8', '2026-08-04')).toBe(
      'ks-kansas-district-judge-18th-judicial-district',
    );
    expect(placed('District Magistrate Judge 025-01')).toBe(
      'ks-greeley-county-unified-government-greeley-county-district-magistrate-judge',
    );
    // Archived and primary U.S. Senate contests resolve by class year when no calendar entry exists.
    expect(placed('United States Senate', '2020-11-03')).toBe('ks-kansas-u-s-senator-class-2');
    expect(placed('United States Senate', '2022-11-08')).toBe('ks-kansas-u-s-senator-class-3');
    expect(placed('United States Senate', '2026-08-04')).toBe('ks-kansas-u-s-senator-class-2');
    expect(placed('United States Senate', '2024-11-05')).toBeNull();
    // Common Kansas export phrasing variants normalize to the canonical filing titles.
    expect(placed('U.S. Senator', '2022-08-02')).toBe('ks-kansas-u-s-senator-class-3');
    expect(placed('U.S. Representative 3')).toBe(
      'ks-kansas-u-s-representative-congressional-district-3',
    );
    expect(placed('Governor / Lieutenant Governor')).toBe('ks-governor-of-kansas');
    expect(placed('State Senator 25')).toBe('ks-kansas-state-senate-district-25');
    expect(placed('State Representative 73')).toBe('ks-kansas-state-house-district-73');
    expect(placed('State Board of Education 5')).toBe(
      'ks-kansas-state-board-of-education-district-5',
    );
    expect(placed('District Court Judge, District 18, Division 8', '2026-08-04')).toBe(
      'ks-kansas-district-judge-18th-judicial-district',
    );
    expect(placed('District Magistrate Judge, District 25, Position 1')).toBe(
      'ks-greeley-county-unified-government-greeley-county-district-magistrate-judge',
    );
  });

  it('places a district attorney by its judicial district’s title', () => {
    const office = {
      slug: 'ks-district-attorney-10th-judicial-district-fixture',
      title: 'District Attorney, 10th Judicial District',
      officeTypeId: 'district-attorney',
      jurisdictionKey: 'state:KS',
      districtKey: 'tiger:state:20',
      placeholder: false,
    };
    const base = ksParseContext.offices[0];
    if (base === undefined) throw new Error('the fixture context has no office');
    const parse: ParseContext = {
      ...ksParseContext,
      offices: [...ksParseContext.offices, { ...base, ...office }],
    };
    expect(placed('District Attorney 10', '2026-11-03', parse)).toBe(office.slug);
    expect(placed('District Attorney 010', '2026-11-03', parse)).toBe(office.slug);
    expect(placed('District Attorney, 10th Judicial District', '2026-11-03', parse)).toBe(
      office.slug,
    );
    expect(placed('District Attorney 18', '2026-11-03', parse)).toBeNull();
  });

  it('a measure or the presidential ticket places nothing', () => {
    expect(placed('Constitutional Amendment')).toBeNull();
    expect(placed('President / Vice President')).toBeNull();
  });

  it('the source’s tallies reach the map when the inventory places none', async () => {
    const list = await SOURCE.parse(
      bytes('2026-General-Election-Official-Vote-Totals.pdf'),
      '2026-11-03',
    );
    const inventory = { rules: [], units: [], offices: [] };
    const office = (name: string) => {
      const tally = contests(list, name)[0];
      if (tally === undefined) throw new Error(`no contest ${name}`);
      return resolveResultContest(
        'KS',
        tally,
        '2026-11-03',
        GENERAL_2026,
        ksParseContext,
        SOURCE,
        inventory,
      )?.officeSlug;
    };
    expect(office('Secretary of State')).toBe('ks-secretary-of-state-of-kansas');
    expect(office('Kansas House of Representatives 73')).toBe('ks-kansas-state-house-district-73');
    expect(office('Kansas Senate 25')).toBe('ks-kansas-state-senate-district-25');
  });
});
