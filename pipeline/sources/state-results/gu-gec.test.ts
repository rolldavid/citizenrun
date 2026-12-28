import { describe, expect, it } from 'vitest';
import { parseGuGecResultsCsv } from './gu-gec.ts';

const SAMPLE_CSV = [
  [
    'COUNTY NUMBER',
    'PRECINCT NAME',
    'REGISTERED VOTERS TOTAL',
    'BALLOTS CAST TOTAL',
    'BALLOTS CAST BLANK',
    'Governor & Lieutenant Governor of Guam',
    'Governor & Lieutenant Governor of Guam',
    'Governor & Lieutenant Governor of Guam',
    'Governor & Lieutenant Governor of Guam',
    'Governor & Lieutenant Governor of Guam',
    'Delegate to Congress',
    'Delegate to Congress',
    'Delegate to Congress',
    'Delegate to Congress',
    'Delegate to Congress',
    'Consolidated Commission on Utilities',
    'Consolidated Commission on Utilities',
    'Consolidated Commission on Utilities',
    'Consolidated Commission on Utilities',
    'Consolidated Commission on Utilities',
    'Consolidated Commission on Utilities',
    'Guam Education Board',
    'Guam Education Board',
    'Guam Education Board',
    'Guam Education Board',
    'Guam Education Board',
  ].join(','),
  [
    '',
    '',
    '',
    '',
    '',
    'REP ALPHA/BETA',
    'DEM GAMMA/DELTA',
    'Write-in',
    'OVER VOTES',
    'UNDER VOTES',
    '"REP ONE, Alex"',
    '"DEM TWO, Jordan"',
    'Write-in',
    'OVER VOTES',
    'UNDER VOTES',
    '"UTIL, First"',
    '"UTIL, Second"',
    '"UTIL, Third"',
    '"UTIL, Fourth"',
    'OVER VOTES',
    'UNDER VOTES',
    '"BOARD, One II"',
    '"BOARD, Two"',
    '"BOARD, Three"',
    'OVER VOTES',
    'UNDER VOTES',
  ].join(','),
  ',PRECINCT 1,1000,500,1,260,230,5,1,4,210,280,2,1,7,300,250,200,150,2,50,220,180,140,0,900',
  ',PRECINCT 2,1000,450,0,240,205,2,1,2,200,240,1,2,7,280,240,210,160,1,40,210,170,130,0,850',
  ',COUNTY TOTALS,2000,950,1,500,435,7,2,6,410,520,3,3,14,580,490,410,310,3,90,430,350,270,0,1750',
].join('\n');

describe('gu-gec', () => {
  it('drops Write-in, OVER VOTES, and UNDER VOTES before ranking and applies Guam statutory seat counts', async () => {
    const parsed = await parseGuGecResultsCsv(SAMPLE_CSV);
    expect(parsed).not.toBeNull();
    expect(parsed).toHaveLength(4);

    const gov = parsed?.[0];
    expect(gov?.contestName).toBe('Governor & Lieutenant Governor of Guam');
    expect(gov?.statutorySeats).toBe(1);
    expect(gov?.writeInVotes).toBe(7);
    expect(gov?.overVotes).toBe(2);
    expect(gov?.underVotes).toBe(6);
    expect(gov?.candidates.map((c) => [c.name, c.party, c.votes, c.winner])).toEqual([
      ['ALPHA/BETA', 'republican', 500, true],
      ['GAMMA/DELTA', 'democratic', 435, false],
    ]);

    const delegate = parsed?.[1];
    expect(delegate?.candidates.map((c) => [c.name, c.party, c.votes, c.winner])).toEqual([
      ['Jordan TWO', 'democratic', 520, true],
      ['Alex ONE', 'republican', 410, false],
    ]);

    const ccu = parsed?.[2];
    expect(ccu?.statutorySeats).toBe(3);
    expect(ccu?.unfilledSeats).toBe(0);
    expect(ccu?.candidates.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'First UTIL',
      'Second UTIL',
      'Third UTIL',
    ]);

    // Guam Education Board has 6 statutory seats; with only 3 candidates, all 3 win and 3 seats remain unfilled.
    const geb = parsed?.[3];
    expect(geb?.statutorySeats).toBe(6);
    expect(geb?.unfilledSeats).toBe(3);
    expect(geb?.candidates.map((c) => [c.name, c.winner])).toEqual([
      ['One BOARD II', true],
      ['Two BOARD', true],
      ['Three BOARD', true],
    ]);
  });

  it('fails closed when precinct sums disagree with COUNTY TOTALS', async () => {
    const corrupted = SAMPLE_CSV.replace(',500,435,', ',501,435,');
    expect(await parseGuGecResultsCsv(corrupted)).toBeNull();
  });
});
