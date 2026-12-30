import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';
import {
  WA_JURISDICTION_URL,
  WA_LEGACY_DATES,
  WA_RESULTS_COLUMNS,
  allCountiesCsvUrl,
  evaluateWaCountyTitleGuard,
  extractExplicitWaCounties,
  extractWaCommissionerNumbers,
  isAmbiguousWaCommissionerHeading,
  parseWaEnhancedData,
  parseWaJurisdiction,
  parseWaText,
  waElectionDataUrl,
  waExportPageUrl,
  waResults,
} from './wa.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/wa');

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function race(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no race ${name}`);
  return found;
}

describe('wa-results parse', () => {
  it('reads the saved file, skips ballot measures, and joins shared multi-county candidate races', async () => {
    const list = await waResults.parse(bytes('20250805_AllCounties.csv'), '2025-08-05');
    // Ballot measures (levies, propositions) are excluded from candidate tallies.
    expect(list.some((t) => t.contestName.includes('LAMONT SCHOOL DISTRICT - 264'))).toBe(false);
    expect(list.length).toBeGreaterThan(200);
    expect(list.length).toBeLessThan(303);
    // Hand-checked against the file.
    const sheriff = race(list, 'Wahkiakum County Sheriff');
    expect(sheriff).toMatchObject({
      jurisdictionText: 'Wahkiakum',
      magnitude: null,
      writeInTotal: 4,
    });
    expect(sheriff.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['John Mason', 1454, false],
      ['Josh Grasseth', 259, false],
    ]);
    // A multi-county candidate contest (King + Pierce) shares candidates and joins into one race.
    const milton = race(list, 'CITY OF MILTON Mayor');
    expect(milton.jurisdictionText).toBeNull();
    expect(milton.candidates.map((c) => c.name)).toEqual([
      'Bruce White',
      'Megan Sheridan',
      'Steve Whitaker',
    ]);
  });

  it('keeps distinct single-county races separate when they share a generic title', () => {
    const csv = [
      '"County","Race","Candidate","Party","Votes","PercentageOfTotalVotes","JurisdictionName"',
      '"Adams","Sheriff","Alpha Candidate","(Prefers Republican Party)","1200","60","County"',
      '"Adams","Sheriff","Beta Candidate","(Prefers Democratic Party)","800","40","County"',
      '"Benton","Sheriff","Gamma Candidate","(Prefers Republican Party)","5400","55","County"',
      '"Benton","Sheriff","Delta Candidate","(Prefers Democratic Party)","4400","45","County"',
      '"King","Multi-County School Director","Shared Candidate"," ","900","100","School"',
      '"Snohomish","Multi-County School Director","Shared Candidate"," ","400","100","School"',
      '"Clallam","Fire District 3 Levy","YES"," ","500","50","Fire"',
      '"Clallam","Fire District 3 Levy","NO"," ","500","50","Fire"',
    ].join('\n');
    const tallies = parseWaText(csv);
    const sheriffs = tallies.filter((t) => t.contestName === 'Sheriff');
    expect(sheriffs).toHaveLength(2);
    expect(sheriffs.map((t) => t.jurisdictionText)).toEqual(['Adams', 'Benton']);
    expect(sheriffs[0]?.candidates.map((c) => c.name)).toEqual([
      'Alpha Candidate',
      'Beta Candidate',
    ]);
    expect(sheriffs[1]?.candidates.map((c) => c.name)).toEqual([
      'Delta Candidate',
      'Gamma Candidate',
    ]);
    const school = race(tallies, 'Multi-County School Director');
    expect(school.jurisdictionText).toBeNull();
    expect(school.candidates).toEqual([
      { name: 'Shared Candidate', partyText: null, votes: 1300, writeIn: false },
    ]);
    expect(tallies.some((t) => t.contestName.includes('Levy'))).toBe(false);
  });

  it('an aggregated write-in line is no candidate', async () => {
    const list = await waResults.parse(bytes('20250805_AllCounties.csv'), '2025-08-05');
    expect(list.some((t) => t.candidates.some((c) => c.name === 'WRITE-IN'))).toBe(false);
  });

  it('a party preference is read without its parentheses', async () => {
    const list = await waResults.parse(bytes('20250805_AllCounties.csv'), '2025-08-05');
    const labels = new Set(list.flatMap((t) => t.candidates.map((c) => c.partyText)));
    expect(labels).toContain('Prefers Democratic Party');
    expect(labels).toContain('States No Party Preference');
  });

  it('an unknown header fails', () => {
    const text = decodeText(bytes('20250805_AllCounties.csv')).replace('"Race"', '"Contest"');
    expect(() => parseWaText(text)).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    await expect(
      waResults.parse(bytes('20250805_AllCounties-truncated.csv'), '2025-08-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('the header is the saved file’s', () => {
    const [header] = decodeText(bytes('20250805_AllCounties.csv')).split(/\r?\n/);
    expect(header?.replaceAll('"', '').split(',')).toEqual(WA_RESULTS_COLUMNS);
  });
});

describe('wa-results export page', () => {
  it('finds the All Counties CSV link', () => {
    const page = waExportPageUrl('2025-08-05');
    expect(page).toBe('https://results.vote.wa.gov/results/20250805/export.html');
    expect(allCountiesCsvUrl(decodeText(bytes('export-20250805.html')), page)).toBe(
      'https://results.vote.wa.gov/results/20250805/export/20250805_AllCounties.csv',
    );
  });

  it('a page without the link gives none', () => {
    expect(
      allCountiesCsvUrl(
        '<html><body><p>Not found</p></body></html>',
        waExportPageUrl('2026-11-03'),
      ),
    ).toBeNull();
  });
});

describe('wa-results Enhanced Voting (2026+)', () => {
  const jurisdictionJson = JSON.stringify({
    elections: [
      {
        publicElectionId: '20261103',
        electionDate: '2026-11-03T00:00:00Z',
        name: [{ languageId: 'en', text: '2026 General' }],
      },
      {
        publicElectionId: '20260804',
        electionDate: '2026-08-04T00:00:00Z',
        name: [{ languageId: 'en', text: '2026 Primary' }],
      },
    ],
  });

  const dataJson = (official: boolean) =>
    JSON.stringify({
      jurisdiction: { name: [{ languageId: 'en', text: 'Washington' }] },
      election: {
        name: [{ languageId: 'en', text: '2026 General' }],
        electionDate: '2026-11-03T00:00:00Z',
        isOfficialResults: official,
        isPrimary: false,
      },
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'Congressional District 1 - U.S. Representative' }],
          voteFor: [{ languageId: 'en', text: 'Vote For 1' }],
          contestType: 'Candidate',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Fixture Candidate A' }],
                voteCount: 1500,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Fixture Candidate B' }],
                voteCount: 1200,
                party: { abbreviation: 'REP' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    });

  it('lists 2026+ dates, downloads Enhanced Voting JSON, parses tallies, and verifies official flag', async () => {
    const enc = new TextEncoder();
    const { ctx, fetcher } = tableContext({
      [WA_JURISDICTION_URL]: enc.encode(jurisdictionJson),
      [waElectionDataUrl('20261103')]: enc.encode(dataJson(true)),
    });
    expect(parseWaJurisdiction(enc.encode(jurisdictionJson))).toHaveLength(2);
    expect(await waResults.listDates(ctx)).toEqual([
      ...WA_LEGACY_DATES,
      '2026-08-04',
      '2026-11-03',
    ]);
    const stored = await waResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(waElectionDataUrl('20261103'));
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      WA_JURISDICTION_URL,
      waElectionDataUrl('20261103'),
    ]);
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = parseWaEnhancedData(raw ?? new Uint8Array());
    expect(tallies).toHaveLength(1);
    expect(tallies[0]).toMatchObject({
      contestName: 'Congressional District 1 - U.S. Representative',
      electionLabel: '2026 General',
      magnitude: 1,
    });
    if (stored === null || raw === null) throw new Error('expected stored export');
    expect(await waResults.certifiedStored?.(stored, raw)).toBe(true);
    expect(await waResults.certifiedStored?.(stored, enc.encode(dataJson(false)))).toBe(false);
    expect(await waResults.certifiedStored?.(stored, bytes('20250805_AllCounties.csv'))).toBe(
      false,
    );
  });
});

describe('WA commissioner collision and cross-county title guards', () => {
  it('fails closed on generic authority-absent commissioner headings that collide with PUD races', () => {
    expect(isAmbiguousWaCommissionerHeading('Commissioner District 1')).toBe(true);
    expect(isAmbiguousWaCommissionerHeading('Commissioner #1')).toBe(true);
    expect(isAmbiguousWaCommissionerHeading('Commissioner Pos. 2')).toBe(true);
    expect(isAmbiguousWaCommissionerHeading('Comm. Dist. 3')).toBe(true);

    // Explicit county or utility authority is unambiguous.
    expect(isAmbiguousWaCommissionerHeading('Cowlitz County Commissioner District 3')).toBe(false);
    expect(
      isAmbiguousWaCommissionerHeading(
        'Cowlitz County Public Utility District 1 Commissioner District 1',
      ),
    ).toBe(false);
    expect(isAmbiguousWaCommissionerHeading('County Commissioner District 1')).toBe(false);

    expect(evaluateWaCountyTitleGuard('Commissioner District 1', 'Cowlitz County')).toEqual({
      ok: false,
      reason: 'ambiguous_commissioner_authority',
    });
    expect(evaluateWaCountyTitleGuard('Commissioner #1', 'Wahkiakum County')).toEqual({
      ok: false,
      reason: 'ambiguous_commissioner_authority',
    });
    expect(evaluateWaCountyTitleGuard('Commissioner Pos. 2', 'Benton County')).toEqual({
      ok: false,
      reason: 'ambiguous_commissioner_authority',
    });
  });

  it('rejects cross-county headings, conflicting commissioner district numbers, and unsupported prosecutor scopes', () => {
    expect(extractExplicitWaCounties('Cowlitz County Assessor Clark County')).toEqual([
      'cowlitz county',
      'clark county',
    ]);
    expect(evaluateWaCountyTitleGuard('Clark County Assessor', 'Cowlitz County')).toEqual({
      ok: false,
      reason: 'cross_county_conflict',
    });
    expect(evaluateWaCountyTitleGuard('Assessor Clark County', 'Cowlitz County')).toEqual({
      ok: false,
      reason: 'cross_county_conflict',
    });
    expect(
      evaluateWaCountyTitleGuard('Cowlitz County Assessor Clark County', 'Cowlitz County'),
    ).toEqual({
      ok: false,
      reason: 'cross_county_conflict',
    });

    expect(
      extractWaCommissionerNumbers('Kitsap County Commissioner District 3 Comm Dist 2'),
    ).toEqual([2, 3]);
    expect(
      evaluateWaCountyTitleGuard(
        'Kitsap County Commissioner District 3 Comm Dist 2',
        'Kitsap County',
      ),
    ).toEqual({
      ok: false,
      reason: 'conflicting_commissioner_district',
    });
    expect(
      evaluateWaCountyTitleGuard(
        'Kitsap County Commissioner District 3 Comm Dist 3',
        'Kitsap County',
      ),
    ).toEqual({
      ok: true,
      combinedTerm: false,
      commissionerDistrict: 3,
    });

    expect(
      evaluateWaCountyTitleGuard('Prosecuting Attorney (King County)', 'Pierce County'),
    ).toEqual({
      ok: false,
      reason: 'cross_county_conflict',
    });
    expect(
      evaluateWaCountyTitleGuard('Prosecuting Attorney (Non-County Scope)', 'Pierce County'),
    ).toEqual({
      ok: false,
      reason: 'unsupported_prosecutor_scope',
    });
    expect(
      evaluateWaCountyTitleGuard(
        'Klickitat County Prosecuting Attorney (Short & Full Term)',
        'Klickitat County',
      ),
    ).toEqual({
      ok: true,
      combinedTerm: true,
      commissionerDistrict: null,
    });
  });
});
