import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { kindFromLabel } from './contest.ts';
import { SOURCE, SOURCE_IDS, parseNyBanner, parseNyCandidateLabel, parseNyWorkbook } from './ny.ts';
import { expandJointGovernorTallies } from './ticket-split.ts';
import { ResultsFormatError } from './types.ts';

describe('ny-sboe-results', () => {
  it('stays offline as a robots source and makes no network requests', async () => {
    expect(SOURCE_IDS).toEqual(['ny-sboe-results']);
    expect(SOURCE).toMatchObject({
      id: 'ny-sboe-results',
      state: 'NY',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2026-11-03', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('parses NY SBOE candidate labels and worksheet banners', () => {
    expect(parseNyCandidateLabel('Alice C. Mercer/\nJordan E. Vance (DEM)')).toEqual({
      name: 'Alice C. Mercer / Jordan E. Vance',
      partyText: 'DEM',
    });
    expect(parseNyCandidateLabel('Morgan Reed \n(WOR)')).toEqual({
      name: 'Morgan Reed',
      partyText: 'WFP',
    });
    expect(parseNyCandidateLabel('Casey Quinn (CON)')).toEqual({
      name: 'Casey Quinn',
      partyText: 'Conservative',
    });
    expect(parseNyBanner('Governor/ Lt. Governor - General Election - November 3, 2026')).toEqual({
      contestName: 'Governor and Lieutenant Governor',
      districtText: null,
      electionLabel: 'General Election - November 3, 2026',
      electionDate: '2026-11-03',
      magnitude: 1,
    });
    expect(
      parseNyBanner(
        'Representative in Congress - District 1 - General Election  - November 3, 2026',
      ),
    ).toEqual({
      contestName: 'Representative in Congress - District 1',
      districtText: 'District 1',
      electionLabel: 'General Election - November 3, 2026',
      electionDate: '2026-11-03',
      magnitude: 1,
    });
    expect(
      parseNyBanner(
        'Supreme Court Justice - District 3 - General Election - November 3, 2026\nVote for 2',
      ),
    ).toEqual({
      contestName: 'Justice of the Supreme Court - District 3',
      districtText: 'District 3',
      electionLabel: 'General Election - November 3, 2026',
      electionDate: '2026-11-03',
      magnitude: 2,
    });
  });

  it('parses statewide sheets with fusion lines, skips Revision History, and splits joint Governor tickets cleanly', async () => {
    const raw = await writeXlsx([
      {
        name: 'Governor',
        rows: [
          ['Governor/ Lt. Governor - General Election - November 3, 2026'],
          [
            'County',
            'Alice C. Mercer/\nJordan E. Vance (DEM)',
            'Alice C. Mercer/\nJordan E. Vance (WOR)',
            'Morgan Reed/\nCasey Quinn (REP)',
            'Morgan Reed/\nCasey Quinn (CON)',
            'Blank',
            'Void',
            'Scattering',
            'Total Votes by County',
          ],
          ['Albany County', 60000, 5000, 40000, 4000, 1200, 50, 210, 110460],
          ['Kings County', 310000, 42000, 95000, 11000, 9500, 300, 890, 468690],
          ['Total Votes by Party', 370000, 47000, 135000, 15000, 10700, 350, 1100, 579150],
          ['Total Votes by Candidate', 417000, null, 150000, null, null, null, null, null],
        ],
      },
      {
        name: 'Attorney General',
        rows: [
          ['Attorney General - General Election - November 3, 2026'],
          [
            'County',
            'Taylor Brooks \n(DEM)',
            'Taylor Brooks \n(WOR)',
            'Riley Park \n(REP)',
            'Blank',
            'Void',
            'Scattering',
            'Total Votes by County',
          ],
          ['Albany County', 62000, 4000, 41000, 900, 20, 150, 108070],
          ['Total Votes by Party', 62000, 4000, 41000, 900, 20, 150, 108070],
          ['Total Votes by Candidate', 66000, null, 41000, null, null, null, null],
        ],
      },
      {
        name: 'Revision History',
        rows: [['Revision History'], [], ['Date', null, 'Description of changes']],
      },
    ]);

    const tallies = await SOURCE.parse(raw, '2026-11-03');
    expect(tallies).toHaveLength(2);
    expect(tallies[0]).toEqual({
      contestName: 'Attorney General',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: 'General Election - November 3, 2026',
      magnitude: 1,
      candidates: [
        { name: 'Riley Park', partyText: 'REP', votes: 41000, writeIn: false },
        { name: 'Taylor Brooks', partyText: 'DEM', votes: 66000, writeIn: false },
      ],
      writeInTotal: 150,
    });
    expect(tallies[1]).toEqual({
      contestName: 'Governor and Lieutenant Governor',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: 'General Election - November 3, 2026',
      magnitude: 1,
      candidates: [
        {
          name: 'Alice C. Mercer / Jordan E. Vance',
          partyText: 'DEM',
          votes: 417000,
          writeIn: false,
        },
        {
          name: 'Morgan Reed / Casey Quinn',
          partyText: 'REP',
          votes: 150000,
          writeIn: false,
        },
      ],
      writeInTotal: 1100,
    });
    expect(kindFromLabel(tallies[0]?.electionLabel ?? null)).toBe('general');

    const expanded = expandJointGovernorTallies(tallies);
    expect(expanded.refused).toBe(0);
    expect(expanded.tallies.map((t) => t.contestName)).toEqual([
      'Attorney General',
      'Governor and Lieutenant Governor',
      'Lieutenant Governor',
    ]);
    const lg = expanded.tallies.find((t) => t.contestName === 'Lieutenant Governor');
    expect(lg?.candidates).toEqual([
      { name: 'Jordan E. Vance', partyText: 'DEM', votes: 417000, writeIn: false },
      { name: 'Casey Quinn', partyText: 'REP', votes: 150000, writeIn: false },
    ]);
  });

  it('parses all 239 NY 2026 legislative and congressional district sheets plus multi-seat judicial districts', async () => {
    const sheets: { name: string; rows: (string | number | null)[][] }[] = [];

    const addDistrict = (sheetName: string, titlePrefix: string, num: number) => {
      const label = String(num);
      const d1 = 10000 + num * 10;
      const d2 = 1200 + num;
      const r1 = 8000 + num * 5;
      sheets.push({
        name: sheetName,
        rows: [
          [`${titlePrefix} - District ${label} - General Election - November 3, 2026`],
          [
            'Candidate Name (Party)',
            'County A \nVote Results',
            'County B \nVote Results',
            'Total Votes by Party',
            'Total Votes by Candidate',
          ],
          [`Alex Candidate ${label} (DEM)`, d1, 500, d1 + 500, d1 + 500 + d2],
          [`Alex Candidate ${label} (WOR)`, d2, 0, d2, null],
          [`Jordan Challenger ${label} (REP)`, r1, 300, r1 + 300, r1 + 300],
          ['Blank', 200, 10, 210, null],
          ['Void', 5, 0, 5, null],
          ['Scattering', 25, 5, 30, null],
          ['Total Votes by County', d1 + d2 + r1 + 230, 815, d1 + d2 + r1 + 1045, null],
          [null, null, null, null, null],
        ],
      });
    };

    for (let i = 1; i <= 26; i += 1)
      addDistrict(`CD ${String(i)}`, 'Representative in Congress', i);
    for (let i = 1; i <= 63; i += 1) addDistrict(`SD ${String(i)}`, 'State Senator', i);
    for (let i = 1; i <= 150; i += 1) addDistrict(`AD ${String(i)}`, 'Member of Assembly', i);

    sheets.push({
      name: 'JD 3',
      rows: [
        ['Supreme Court Justice - District 3 - General Election - November 3, 2026\nVote for 2'],
        [
          'Candidate Name (Party)',
          'Albany County \nVote Results',
          'Ulster County \nVote Results',
          'Total Votes by Party',
          'Total Votes by Candidate',
        ],
        ['Avery Chen (DEM)', 40000, 20000, 60000, 60000],
        ['Samira Patel (DEM)', 38000, 19000, 57000, 57000],
        ['Blank', 5000, 2000, 7000, null],
        ['Void', 100, 50, 150, null],
        ['Scattering', 300, 100, 400, null],
        ['Total Votes by County', 83400, 41150, 124550, null],
      ],
    });

    const raw = await writeXlsx(sheets);
    const tallies = await parseNyWorkbook(raw, '2026-11-03');

    const cd = tallies.filter((t) => t.contestName.startsWith('Representative in Congress'));
    const sd = tallies.filter((t) => t.contestName.startsWith('State Senator'));
    const ad = tallies.filter((t) => t.contestName.startsWith('Member of Assembly'));
    const jd = tallies.filter((t) => t.contestName.startsWith('Justice of the Supreme Court'));

    expect(cd).toHaveLength(26);
    expect(sd).toHaveLength(63);
    expect(ad).toHaveLength(150);
    expect(cd.length + sd.length + ad.length).toBe(239);
    expect(jd).toHaveLength(1);
    expect(jd[0]?.magnitude).toBe(2);
    expect(jd[0]?.districtText).toBe('District 3');

    const ad1 = ad.find((t) => t.districtText === 'District 1');
    expect(ad1?.candidates).toEqual([
      { name: 'Alex Candidate 1', partyText: 'DEM', votes: 11711, writeIn: false },
      { name: 'Jordan Challenger 1', partyText: 'REP', votes: 8305, writeIn: false },
    ]);
    expect(ad1?.writeInTotal).toBe(30);
  });

  it('rejects non-XLSX payloads, date mismatches, and vote-sum mismatches', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\n1,2\n', 'utf8')), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);

    const wrongDate = await writeXlsx([
      {
        name: 'AD 1',
        rows: [
          ['Member of Assembly - District 1 - General Election - November 5, 2024'],
          [
            'Candidate Name (Party)',
            'Suffolk County',
            'Total Votes by Party',
            'Total Votes by Candidate',
          ],
          ['Alex Mercer (DEM)', 100, 100, 100],
          ['Total Votes by County', 100, 100, null],
        ],
      },
    ]);
    await expect(parseNyWorkbook(wrongDate, '2026-11-03')).rejects.toThrow(ResultsFormatError);

    const badPartySum = await writeXlsx([
      {
        name: 'AD 1',
        rows: [
          ['Member of Assembly - District 1 - General Election - November 3, 2026'],
          [
            'Candidate Name (Party)',
            'Suffolk County',
            'Total Votes by Party',
            'Total Votes by Candidate',
          ],
          ['Alex Mercer (DEM)', 100, 999, 999],
          ['Total Votes by County', 100, 999, null],
        ],
      },
    ]);
    await expect(parseNyWorkbook(badPartySum, '2026-11-03')).rejects.toThrow(ResultsFormatError);

    const badFusionSum = await writeXlsx([
      {
        name: 'AD 1',
        rows: [
          ['Member of Assembly - District 1 - General Election - November 3, 2026'],
          [
            'Candidate Name (Party)',
            'Suffolk County',
            'Total Votes by Party',
            'Total Votes by Candidate',
          ],
          ['Alex Mercer (DEM)', 100, 100, 999],
          ['Alex Mercer (WOR)', 20, 20, null],
          ['Total Votes by County', 120, 120, null],
        ],
      },
    ]);
    await expect(parseNyWorkbook(badFusionSum, '2026-11-03')).rejects.toThrow(ResultsFormatError);
  });
});
