import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { ME_COUNTY_CODES, SOURCE, SOURCE_IDS, parseMeExport, parseMeRcvSummaryCsv } from './me.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StoredExport } from './types.ts';

const FIXTURES = join(import.meta.dirname, '../__fixtures__/state-results-me');

async function parseFixture(file: string, date = '2026-11-03'): Promise<readonly ContestTally[]> {
  const { bytes } = await readSavedSample(join(FIXTURES, file));
  return parseMeExport(bytes, date, file);
}

describe('me-sos-results', () => {
  it('stays offline (robots) and makes no network request', async () => {
    expect(SOURCE_IDS).toEqual(['me-sos-results']);
    expect(Object.keys(ME_COUNTY_CODES)).toHaveLength(16);
    expect(SOURCE).toMatchObject({
      id: 'me-sos-results',
      state: 'ME',
      status: 'robots',
      resolver: 'inventory',
      severalPerDate: true,
      certifiedLabel: null,
      parserVersion: 2,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2026-11-03', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('parses all 15 official November 3, 2026 Maine files with exact contest, candidate, and winner counts', async () => {
    const expected: readonly (readonly [string, number, number])[] = [
      ['us-senate-2026-11-03.xlsx', 1, 2],
      ['rep-to-congress-dist-1-2026-11-03.xlsx', 1, 2],
      ['cg2-rcv-summary-2026-11-03.csv', 1, 2],
      ['governor-2026-11-03.xlsx', 1, 3],
      ['state-senate-2026-11-03.xlsx', 35, 67],
      ['representative-to-legislature-2026-11-03.xlsx', 151, 276],
      ['county-commissioner-2026-11-03.xlsx', 28, 35],
      ['county-treasurer-2026-11-03.xlsx', 12, 15],
      ['district-attorney-2026-11-03.xlsx', 8, 10],
      ['judge-of-probate-2026-11-03.xlsx', 7, 8],
      ['register-of-deeds-2026-11-03.xlsx', 14, 15],
      ['register-of-probate-2026-11-03.xlsx', 4, 4],
      ['sheriff-2026-11-03.xlsx', 12, 17],
      ['knox-budget-committee-2026-11-03.xlsx', 2, 2],
      ['aroostook-charter-commission-2026-11-03.xlsx', 1, 1],
    ];

    let totalContests = 0;
    let totalCandidates = 0;
    for (const [file, contests, candidates] of expected) {
      const tallies = await parseFixture(file);
      expect(tallies, file).toHaveLength(contests);
      expect(
        tallies.reduce((sum, tally) => sum + tally.candidates.length, 0),
        file,
      ).toBe(candidates);
      for (const tally of tallies) {
        expect(tally.electionLabel).toBe('General');
        expect(tally.magnitude).toBe(1);
        const top = [...tally.candidates].sort((a, b) => b.votes - a.votes)[0];
        expect(top?.votes ?? 0, `${file} ${tally.contestName}`).toBeGreaterThan(0);
      }
      totalContests += tallies.length;
      totalCandidates += candidates;
    }

    expect(totalContests).toBe(278);
    expect(totalCandidates).toBe(459);
  });

  it('parses Governor, U.S. Senate, and Congressional District 1 & 2 RCV tallies accurately', async () => {
    const [gov] = await parseFixture('governor-2026-11-03.xlsx');
    expect(gov).toMatchObject({
      contestName: 'Governor',
      jurisdictionText: null,
      districtText: null,
      writeInTotal: 109,
    });
    expect(gov?.candidates).toEqual([
      { name: 'Bennett, Rick', partyText: 'Independent', votes: 58241, writeIn: false },
      { name: 'Charles, Robert B.', partyText: 'Republican', votes: 272710, writeIn: false },
      { name: 'Pingree, Hannah M.', partyText: 'Democratic', votes: 391364, writeIn: false },
    ]);

    const [usSen] = await parseFixture('us-senate-2026-11-03.xlsx');
    expect(usSen).toMatchObject({
      contestName: 'US Senate',
      jurisdictionText: null,
      districtText: null,
      writeInTotal: 527,
    });
    expect(usSen?.candidates).toEqual([
      { name: 'Collins, Susan M.', partyText: 'Republican', votes: 338596, writeIn: false },
      { name: 'Jackson, Troy D.', partyText: 'Democratic', votes: 379629, writeIn: false },
    ]);

    // Rep to Congress District 1 sits on Sheet1 and works even without a filename hint.
    const { bytes: cd1Bytes } = await readSavedSample(
      join(FIXTURES, 'rep-to-congress-dist-1-2026-11-03.xlsx'),
    );
    const [cd1] = await SOURCE.parse(cd1Bytes, '2026-11-03');
    expect(cd1).toMatchObject({
      contestName: 'Representative to Congress',
      jurisdictionText: null,
      districtText: 'District 1',
      writeInTotal: 0,
    });
    expect(cd1?.candidates).toEqual([
      { name: 'Pingree, Chellie', partyText: 'Democratic', votes: 252194, writeIn: false },
      { name: 'Russell, Ronald C.', partyText: 'Republican', votes: 130155, writeIn: false },
    ]);

    const [cd2] = await parseFixture('cg2-rcv-summary-2026-11-03.csv');
    expect(cd2).toMatchObject({
      contestName: 'Representative to Congress',
      jurisdictionText: null,
      districtText: 'District 2',
      certifiedWinners: ['LePage, Paul R.'],
      writeInTotal: 0,
    });
    expect(cd2?.candidates).toEqual([
      {
        name: 'LePage, Paul R.',
        partyText: null,
        votes: 170890,
        writeIn: false,
        isWinner: true,
      },
      { name: 'Dunlap, Matthew G.', partyText: null, votes: 165432, writeIn: false },
    ]);
  });

  it('handles County Commissioner edge blocks, declared write-ins, Register of Deeds divisions, and Knox Budget Committee', async () => {
    const commissioners = await parseFixture('county-commissioner-2026-11-03.xlsx');
    expect(commissioners).toHaveLength(28);

    // Title-case "Blank" header row (Piscataquis District 1)
    const pis1 = commissioners.find(
      (t) => t.jurisdictionText === 'Piscataquis County' && t.districtText === 'District 1',
    );
    expect(pis1?.candidates).toEqual([
      { name: 'Davis, Paul T. Sr', partyText: 'Republican', votes: 2447, writeIn: false },
    ]);

    // Missing "TBC" column + extra "Declared Write-in" metadata row (Somerset District 3)
    const som3 = commissioners.find(
      (t) => t.jurisdictionText === 'Somerset County' && t.districtText === 'District 3',
    );
    expect(som3).toMatchObject({
      contestName: 'County Commissioner',
      jurisdictionText: 'Somerset County',
      districtText: 'District 3',
      certifiedWinners: ['Seekins, Scott Allen'],
    });
    expect(som3?.candidates).toEqual([
      {
        name: 'Seekins, Scott Allen',
        partyText: 'Non-Partisan',
        votes: 184,
        writeIn: true,
        isWinner: true,
      },
      { name: 'Short, Stanley B. Jr.', partyText: 'Non-Partisan', votes: 176, writeIn: true },
    ]);

    // "Dist 4 Totals" plural label (Franklin District 4) & "Others" write-in column (Aroostook District 1)
    const fra4 = commissioners.find(
      (t) => t.jurisdictionText === 'Franklin County' && t.districtText === 'District 4',
    );
    expect(fra4?.candidates[0]).toMatchObject({ name: 'Ireland, Earl Lee', votes: 2590 });
    const aro1 = commissioners.find(
      (t) => t.jurisdictionText === 'Aroostook County' && t.districtText === 'District 1',
    );
    expect(aro1).toMatchObject({ writeInTotal: 75 });

    // Inline "(Declared Write-In)" suffix in County Treasurer
    const treasurers = await parseFixture('county-treasurer-2026-11-03.xlsx');
    const aroTreas = treasurers.find((t) => t.jurisdictionText === 'Aroostook County');
    expect(aroTreas).toMatchObject({
      contestName: 'County Treasurer',
      certifiedWinners: ['Smith, Leigh S.'],
    });
    expect(aroTreas?.candidates[0]).toMatchObject({
      name: 'Smith, Leigh S.',
      partyText: 'Republican',
      writeIn: true,
      isWinner: true,
    });

    // Register of Deeds Aroostook Northern/Southern divisions + [null, "CTY", "Municipality"] blocks
    const deeds = await parseFixture('register-of-deeds-2026-11-03.xlsx');
    expect(deeds).toHaveLength(14);
    expect(
      deeds
        .filter((t) => t.jurisdictionText === 'Aroostook County')
        .map((t) => [t.districtText, t.candidates[0]?.name]),
    ).toEqual([
      ['Northern District', 'Ouellette, Amy M.'],
      ['Southern District', 'Richardson, Melissa L.'],
    ]);
    expect(
      deeds.find((t) => t.jurisdictionText === 'Franklin County')?.candidates[0],
    ).toMatchObject({ name: 'Black, Susan A.', votes: 12471 });

    // Knox County Budget Committee spacer column + District 8 declared write-in
    const knox = await parseFixture('knox-budget-committee-2026-11-03.xlsx');
    expect(knox).toHaveLength(2);
    expect(knox[0]).toMatchObject({
      contestName: 'Knox County Budget Committee',
      jurisdictionText: 'Knox County',
      districtText: 'District 6',
    });
    expect(knox[1]).toMatchObject({
      contestName: 'Knox County Budget Committee',
      jurisdictionText: 'Knox County',
      districtText: 'District 8',
      certifiedWinners: ['Erickson, Douglas'],
    });
  });

  it('merges parties from first-choice workbook onto RCTab RCV summary and deduplicates in aggregateDateExports', async () => {
    const [rcv] = await parseFixture('cg2-rcv-summary-2026-11-03.csv');
    if (rcv === undefined) throw new Error('expected RCV tally');
    const firstChoice: ContestTally = {
      contestName: 'Representative to Congress',
      jurisdictionText: null,
      districtText: 'District 2',
      partyText: null,
      electionLabel: 'General',
      magnitude: 1,
      candidates: [
        { name: 'Dunlap, Matthew G.', partyText: 'Democratic', votes: 164889, writeIn: false },
        { name: 'LePage, Paul R.', partyText: 'Republican', votes: 170419, writeIn: false },
      ],
      writeInTotal: 125,
    };
    const stored = (name: string): StoredExport => ({
      date: '2026-11-03',
      objectKey: `results/me/${name}`,
      url: `https://www.maine.gov/sos/sites/maine.gov.sos/files/inline-files/${name}`,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-27T00:00:00.000Z',
    });
    const combined = SOURCE.aggregateDateExports?.([
      { stored: stored('first.xlsx'), tallies: [firstChoice], certifiedStated: true },
      { stored: stored('rcv.csv'), tallies: [rcv], certifiedStated: true },
    ]);
    expect(combined).toHaveLength(1);
    expect(combined?.[0]?.tallies).toHaveLength(1);
    expect(combined?.[0]?.tallies[0]).toMatchObject({
      contestName: 'Representative to Congress',
      districtText: 'District 2',
      certifiedWinners: ['LePage, Paul R.'],
      candidates: [
        {
          name: 'LePage, Paul R.',
          partyText: 'Republican',
          votes: 170890,
          writeIn: false,
          isWinner: true,
        },
        { name: 'Dunlap, Matthew G.', partyText: 'Democratic', votes: 165432, writeIn: false },
      ],
    });
  });

  it('refuses unrecognized CSV or non-workbook bytes with ResultsFormatError', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\n1,2\n', 'utf8')), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
    expect(() => parseMeRcvSummaryCsv('Contest Information\nNoRounds,1\n', '2026-11-03')).toThrow(
      ResultsFormatError,
    );
  });
});
