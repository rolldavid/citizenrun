import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  AR_COUNTY_NOTICE_URLS,
  AR_COUNTY_UNOPPOSED_NOTICES,
  arCountyUnopposedTitle,
  parseCarrollUnopposedText,
  parseCraighead2024DrawText,
  parseGarlandUnopposedText,
  parseSebastianUnopposedTsv,
  parseStoneUnopposedHtml,
  readArCountyUnopposedNotices,
  stripArCandidateTitles,
} from './ar-county-unopposed-notices.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ar-county-unopposed');

async function loadFixture(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES_DIR, name));
  return Buffer.from(bytes).toString('utf8');
}

describe('ar-county-unopposed-notices', () => {
  it('strips embedded Arkansas office titles while preserving suffixes and nicknames', () => {
    expect(stripArCandidateTitles('Sarah Smith Garland County Clerk')).toBe('Sarah Smith');
    expect(stripArCandidateTitles('Assessor Shannon Sharp')).toBe('Shannon Sharp');
    expect(stripArCandidateTitles('Constable Jim Kerr')).toBe('Jim Kerr');
    expect(stripArCandidateTitles('Charlie Carpenter Constable')).toBe('Charlie Carpenter');
    expect(stripArCandidateTitles('Brian A. Peters - Justice of the Peace')).toBe(
      'Brian A. Peters',
    );
    expect(stripArCandidateTitles('Justice of the Peace Debbie McGrew')).toBe('Debbie McGrew');
    expect(stripArCandidateTitles('Ralph Edds Justice of the Peace')).toBe('Ralph Edds');
    expect(stripArCandidateTitles('JP Jackie C. Davis')).toBe('Jackie C. Davis');
    expect(stripArCandidateTitles('Lora Lea Rice, SC Treasurer/Collector')).toBe('Lora Lea Rice');
    expect(stripArCandidateTitles('JP I Johnny Hobbs')).toBe('Johnny Hobbs');
    expect(stripArCandidateTitles('James Butler JP IV')).toBe('James Butler');
    expect(stripArCandidateTitles('J.P. Danny W. Aldridge')).toBe('Danny W. Aldridge');
    expect(stripArCandidateTitles('Valeria Jean Robinson JP8')).toBe('Valeria Jean Robinson');
    expect(stripArCandidateTitles('Rhonda Royal JP9')).toBe('Rhonda Royal');
    expect(stripArCandidateTitles('Tommy Camp JP#12')).toBe('Tommy Camp');
    expect(stripArCandidateTitles('JP 13 Lorrie Runion')).toBe('Lorrie Runion');
    expect(stripArCandidateTitles('A.C. Brown JR')).toBe('A. C. Brown Jr.');
    expect(stripArCandidateTitles('Gary R. Gray Jr.')).toBe('Gary R. Gray Jr.');
    expect(stripArCandidateTitles('Gerald M Schaffer II')).toBe('Gerald M Schaffer II');
    expect(stripArCandidateTitles('Councilman Brian Emison')).toBe('Brian Emison');
    expect(stripArCandidateTitles('Alderwoman Linda Riddlesperger')).toBe('Linda Riddlesperger');
  });

  it('parses all 31 Garland County unopposed winners from the saved official notice', async () => {
    const text = await loadFixture('garland-2026-unopposed.txt');
    const parsed = parseGarlandUnopposedText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.garland,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(31);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    const byTitle = (office: string) => parsed.rows.filter((r) => r.officeTitle === office);
    expect(byTitle('City Council')).toHaveLength(14);
    expect(byTitle('Recorder-Treasurer')).toHaveLength(1);
    expect(byTitle('Constable')).toHaveLength(4);
    expect(byTitle('Justice of the Peace')).toHaveLength(5);
    expect(byTitle('Board of Directors')).toHaveLength(1);

    // Embedded titles stripped cleanly and Mt Pine normalized to Mountain Pine
    expect(parsed.rows.find((r) => r.officeTitle === 'County Clerk')?.holder?.full).toBe(
      'Sarah Smith',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'Tax Collector')?.holder?.full).toBe(
      'Nikki Griffith-Radley',
    );
    expect(
      parsed.rows.find((r) => r.unit.name === 'Mountain Pine' && r.seat === 'Ward 1 Position 1')
        ?.holder?.full,
    ).toBe('Vera Nevels');
    expect(
      parsed.rows.find((r) => r.unit.name === 'North Garland County Water')?.holder?.full,
    ).toBe('Joe Turner');
  });

  it('parses 23 named Stone County unopposed winners and preserves 5 unnamed filled council seats', async () => {
    const html = await loadFixture('stone-2026-unopposed.html');
    const parsed = parseStoneUnopposedHtml(html, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.stone,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(23);
    expect(parsed.vacancies).toEqual([]);
    expect(parsed.unnamedFilledSeats).toHaveLength(5);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    expect(parsed.rows.filter((r) => r.officeTitle === 'Justice of the Peace')).toHaveLength(9);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Constable')).toHaveLength(7);
    expect(parsed.rows.find((r) => r.officeTitle === 'Sheriff')?.holder?.full).toBe('Brandon Long');
    expect(parsed.rows.find((r) => r.officeTitle === 'Assessor')?.holder?.full).toBe(
      'Heather Stevens',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'Tax Collector')?.holder?.full).toBe(
      'Karen Hodges',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'Treasurer')?.holder?.full).toBe(
      'Kayla Meeker',
    );

    expect(parsed.unnamedFilledSeats.map((s) => [s.unitName, s.officeTitle, s.seat])).toEqual([
      ['Mountain View', 'City Council', 'Ward 2 Position 2'],
      ['Mountain View', 'City Council', 'Ward 3 Position 2'],
      ['Fifty Six', 'City Council', 'Position 2'],
      ['Fifty Six', 'City Council', 'Position 3'],
      ['Fifty Six', 'City Council', 'Position 4'],
    ]);
  });

  it('parses all 47 Carroll County unopposed winners from the verified notice transcription', async () => {
    const text = await loadFixture('carroll-2026-unopposed.txt');
    const parsed = parseCarrollUnopposedText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.carroll,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(47);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    expect(parsed.rows.filter((r) => r.officeTitle === 'City Council')).toHaveLength(24);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Justice of the Peace')).toHaveLength(9);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Constable')).toHaveLength(2);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Board of Directors')).toHaveLength(1);
    expect(
      parsed.rows.filter((r) =>
        ['Recorder-Treasurer', 'City Clerk', 'City Attorney'].includes(r.officeTitle ?? ''),
      ),
    ).toHaveLength(5);

    expect(parsed.rows.find((r) => r.officeTitle === 'Tax Collector')?.holder?.full).toBe(
      'Krista Burnett',
    );
    expect(
      parsed.rows.find((r) => r.unit.name === 'Berryville' && r.officeTitle === 'City Attorney')
        ?.holder?.full,
    ).toBe('Clint D. Scheel');
    expect(
      parsed.rows.find((r) => r.unit.name === 'Oak Grove' && r.seat === 'Position 1')?.holder?.full,
    ).toBe('Gary R. Gray Jr.');
  });

  it('parses 51 off-ballot Sebastian County unopposed winners, rejects 3 sole mayors + circuit clerk, and preserves dual-seat Charlie Carpenter', async () => {
    const tsv = await loadFixture('sebastian-2026-unopposed.tsv');
    const parsed = parseSebastianUnopposedTsv(tsv, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.sebastian,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    // 29 council/director + 4 city officers + 4 constables + 8 JPs + 6 off-ballot county officers = 51
    expect(parsed.rows).toHaveLength(51);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    // 3 sole mayors (Barling, Hackett, Midland) + 1 Circuit Clerk rejected as on-ballot
    expect(parsed.rejected).toHaveLength(4);
    expect(parsed.rejected.map((r) => r.officeTitle)).toEqual([
      'County Circuit Clerk',
      'Barling Mayor',
      'Hackett Mayor',
      'Midland Mayor',
    ]);
    expect(parsed.rejected.every((r) => r.reason === 'policy_blocked_on_ballot')).toBe(true);

    // Midland council: 5 unopposed aldermen + 1 recorder/treasurer (mayor rejected)
    const midland = parsed.rows.filter((r) => r.unit.name === 'Midland');
    expect(midland).toHaveLength(6);
    expect(midland.filter((r) => r.officeTitle === 'City Council')).toHaveLength(5);

    // Sebastian Treasurer/Collector maps to Treasurer (not a separate Tax Collector)
    expect(parsed.rows.find((r) => r.officeTitle === 'Treasurer')?.holder?.full).toBe(
      'Lora Lea Rice',
    );
    expect(parsed.rows.filter((r) => r.officeTitle === 'Tax Collector')).toEqual([]);

    // Embedded JP / Constable titles stripped cleanly (including `James Butler JP IV` -> `James Butler`)
    expect(
      parsed.rows.find((r) => r.officeTitle === 'Justice of the Peace' && r.seat === 'District 4')
        ?.holder?.full,
    ).toBe('James Butler');
    expect(parsed.rows.find((r) => r.officeTitle === 'Coroner')?.holder?.full).toBe(
      'Jackie C. Davis',
    );

    // Charlie Carpenter preserved cleanly for BOTH Sebastian Constable District 1 AND Central City Council
    const carpenter = parsed.rows.filter((r) => r.holder?.full === 'Charlie Carpenter');
    expect(carpenter.map((r) => [r.unit.name, r.officeTitle, r.seat])).toEqual([
      ['Sebastian County', 'Constable', 'District 1'],
      ['Central City', 'City Council', 'Ward 2 Position 1'],
    ]);
  });

  it('extracts ONLY the 5 Jonesboro 4-year council seats from Craighead 2024 and emits 13 NO FILINGS vacancies', async () => {
    const text = await loadFixture('craighead-2024-ballot-draw.txt');
    const parsed = parseCraighead2024DrawText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.craighead,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Jonesboro', 'Ward 1 Position 2', 'Brian Emison', '2028-12-31'],
      ['Jonesboro', 'Ward 3 Position 2', 'Chris Gibson', '2028-12-31'],
      ['Jonesboro', 'Ward 4 Position 2', 'Kevin Miller', '2028-12-31'],
      ['Jonesboro', 'Ward 5 Position 2', 'Joe Hafner', '2028-12-31'],
      ['Jonesboro', 'Ward 6 Position 2', 'David McClain', '2028-12-31'],
    ]);

    // 7 council NO FILINGS + 6 constable NO FILINGS = 13 explicit vacancy signals
    expect(parsed.vacancies).toHaveLength(13);
    expect(parsed.vacancies.filter((v) => v.officeTitle === 'City Council')).toHaveLength(7);
    expect(parsed.vacancies.filter((v) => v.officeTitle === 'Constable')).toHaveLength(6);

    // All 7 smaller towns' 2024 seats held out for 2026 verification (not emitted as active rows)
    expect(parsed.rejected.length).toBeGreaterThanOrEqual(30);
    expect(parsed.rows.every((r) => r.unit.name === 'Jonesboro')).toBe(true);
  });

  it('enforces the 2027-01-01 term start gate and falls back cleanly when live county files vanish', async () => {
    const makeCtx = (today: string): RunContext =>
      ({
        today,
        fetcher: {
          fetch: () => Promise.resolve({ kind: 'http_error', status: 410 }),
        },
      }) as unknown as RunContext;

    // Before 2027-01-01: only Craighead's 5 Jonesboro 2025-2028 seats are active; 2026 winners wait!
    const preJan = await readArCountyUnopposedNotices(makeCtx('2026-12-27'));
    expect(preJan.kind).toBe('ok');
    if (preJan.kind !== 'ok') return;
    expect(preJan.directory).toBe(AR_COUNTY_UNOPPOSED_NOTICES.key);
    expect(preJan.rows).toHaveLength(5);
    expect(preJan.rows.every((r) => r.unit.name === 'Jonesboro')).toBe(true);

    // On 2027-01-01: all 152 November 2026 winners (31+23+47+51) + 5 Jonesboro seats = 157 active rows!
    const jan1 = await readArCountyUnopposedNotices(makeCtx('2027-01-01'));
    expect(jan1.kind).toBe('ok');
    if (jan1.kind !== 'ok') return;
    expect(jan1.rows).toHaveLength(157);
    expect(jan1.counts.droppedContact).toBe(0);
    expect(jan1.unreadLines).toEqual([]);

    // Exact title resolver check
    expect(arCountyUnopposedTitle('Garland County', 'Tax Collector', null)).toBe(
      'Garland County Tax Collector',
    );
    expect(arCountyUnopposedTitle('Stone County', 'Justice of the Peace', 'District 3')).toBe(
      'Stone County Justice of the Peace, District 3',
    );
  });
});
