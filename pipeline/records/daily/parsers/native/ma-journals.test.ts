import { describe, expect, it } from 'vitest';
import {
  MA_HOUSE_JOURNAL_URL,
  MA_SENATE_JOURNAL_URL,
  parseMaHouseRollCallLinks,
  parseMaSenateJournalLinks,
  parseRollCalls,
} from './ma-journals.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [
  { id: 'sess-ma-194', identifier: '194th', start: '2025-01-01', end: '2026-07-31' },
];

const ROSTER = syntheticRoster('ma', {
  'ma-house': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell', familyName: 'Bramwell' },
    { id: '3', name: 'Hannah Corwin', familyName: 'Corwin' },
  ],
  'ma-senate': [
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
    { id: '5', name: 'Nora Ellery', familyName: 'Ellery' },
  ],
});

describe('Massachusetts journal roll-call PDF parser (ma-journals)', () => {
  it('extracts official House RollCalls and Senate Journal PDF links', () => {
    const houseHtml = `<html><body>
      <a href="/Journal/House/194/RollCalls/hj05212025_RollCalls.pdf">Roll Calls</a>
      <a href="/Journal/House/194/hj05212025.pdf">Journal</a>
      <a href="https://example.invalid/Journal/House/194/RollCalls/hj05222025_RollCalls.pdf">Off-host</a>
    </body></html>`;
    expect(parseMaHouseRollCallLinks(houseHtml, MA_HOUSE_JOURNAL_URL, '2025-05-01')).toEqual([
      {
        url: 'https://malegislature.gov/Journal/House/194/RollCalls/hj05212025_RollCalls.pdf',
        chamber: 'house',
        date: '2025-05-21',
      },
    ]);

    const senateHtml = `<html><body>
      <a href="/Journal/Senate/194/1175/sj05222025_1100AM.pdf">Senate Journal</a>
      <a href="/Journal/Senate/194/1100/sj01012025_1100AM.pdf">Older</a>
    </body></html>`;
    expect(parseMaSenateJournalLinks(senateHtml, MA_SENATE_JOURNAL_URL, '2025-05-01')).toEqual([
      {
        url: 'https://malegislature.gov/Journal/Senate/194/1175/sj05222025_1100AM.pdf',
        chamber: 'senate',
        date: '2025-05-22',
      },
    ]);
  });

  it('parses House RollCalls PDF and Senate Journal PDF with tally verification', () => {
    const housePdf = [
      'MASSACHUSETTS\tHOUSE\tOF\tREPRESENTATIVES',
      'S.\t3235\t,\tamended\tOn\tEnactment\tSynthetic\tLand\tAct',
      'Yea\tand\tNay\t05/21/2025\t01:46\tPM',
      'No.\t276\t1\tYEAS\t1\tNAYS\t1\tN/V',
      'Y\tAlden\t*\tN\t--Bramwell--\tX\tCorwin',
    ].join('\n');

    const senatePdf = [
      'May 22, 2025',
      'a "Bill to promote synthetic water standards." (Senate, No. 3315).',
      'After remarks, the question on acceptance of the report was determined by a call of the yeas and nays,',
      'as follows, to wit (yeas 2 – nays 0)\t[Yeas and Nays No. 242]:',
      'YEAS.',
      'Davenport, Eliot\tEllery, Nora',
      'NAYS.',
      'None.',
      'The yeas and nays having been completed, the report was accepted.',
    ].join('\n');

    const res = parseRollCalls(
      [
        {
          url: 'https://malegislature.gov/Journal/House/194/RollCalls/hj05212025_RollCalls.pdf',
          body: housePdf,
        },
        {
          url: 'https://malegislature.gov/Journal/Senate/194/1175/sj05222025_1100AM.pdf',
          body: senatePdf,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      start_date: '2025-05-21',
      result: 'fail',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      start_date: '2025-05-22',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(5);
  });

  it('holds back mismatched tallies and skips unofficial hosts', () => {
    const mismatchHouse = [
      'MASSACHUSETTS\tHOUSE\tOF\tREPRESENTATIVES',
      'H.\t100\tOn\tPassage',
      'Yea\tand\tNay\t05/21/2025\t02:00\tPM',
      'No.\t277\t3\tYEAS\t0\tNAYS\t0\tN/V',
      'Y\tAlden',
    ].join('\n');

    const res = parseRollCalls(
      [
        {
          url: 'https://example.invalid/Journal/House/194/RollCalls/hj05212025_RollCalls.pdf',
          body: mismatchHouse,
        },
        {
          url: 'https://malegislature.gov/Journal/House/194/RollCalls/hj05212025_RollCalls.pdf',
          body: mismatchHouse,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
