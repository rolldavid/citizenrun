import { describe, expect, it } from 'vitest';
import {
  ME_ROLLCALL_PDF_INDEX_URL,
  meRollCallPdfIndexUrl,
  parseMeRollCallPdfLinks,
  parseRollCalls,
} from './me-rollcalls.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [{ id: 'sess-me-133', identifier: '133', start: '2026-12-02', end: '2028-04-30' }];

const ROSTER = syntheticRoster('me', {
  'me-house': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell', familyName: 'Bramwell' },
    { id: '3', name: 'Hannah Corwin-Pike', familyName: 'Corwin-Pike' },
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
  ],
});

describe('Maine roll-call PDF parser (me-rollcalls)', () => {
  it('extracts official House roll-call PDF links and rejects non-official hosts', () => {
    const html = `<html><body>
      <a href="/house/Repository/Documents/133/RollCalls/001.001.133R1.pdf">PDF 1</a>
      <a href="/house/Repository/Documents/133/RollCalls/002.001.133R1.pdf">PDF 2</a>
      <a href="https://example.invalid/house/Repository/Documents/133/RollCalls/999.pdf">Off-host</a>
      <a href="/LawMakerWeb/rollcall.asp?ID=1">Legacy</a>
    </body></html>`;
    expect(parseMeRollCallPdfLinks(html, ME_ROLLCALL_PDF_INDEX_URL)).toEqual([
      'https://legislature.maine.gov/house/Repository/Documents/133/RollCalls/001.001.133R1.pdf',
      'https://legislature.maine.gov/house/Repository/Documents/133/RollCalls/002.001.133R1.pdf',
    ]);
    expect(meRollCallPdfIndexUrl('133')).toBe(
      'https://legislature.maine.gov/house/Documents/RollCallPDF?Legislature=133',
    );
  });

  it('parses a House roll-call PDF with wrapped names and verifies tallies', () => {
    const pdfLines = [
      'First Regular Session\t133rd LEGISLATURE\tROLL CALL NO. 14',
      'MAINE HOUSE OF REPRESENTATIVES',
      'LD 204\tAN ACT CONCERNING SYNTHETIC WATER STANDARDS',
      'DATE: 12/10/2026',
      'MOTION: Passage\tVOTES REQUIRED: 75',
      'YES: 2\tNO: 1\tNV: 1\tEXC DAY: 0\tEXC VOTE: 0\tRES: 0\tVACANT: 0\tMOTION: PREVAILS',
      'Y\tAlden, C.\tN\tBramwell, D.\tY\tCorwin-Pike,',
      'H.',
      'X\tDavenport, E.',
    ].join('\n');

    const res = parseRollCalls(
      [
        {
          url: 'https://legislature.maine.gov/house/Repository/Documents/133/RollCalls/014.001.133R1.pdf',
          body: pdfLines,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(1);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      motion_text: 'Passage',
      start_date: '2026-12-10',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(4);
    expect(res.rows.opencivicdata_personvote.map((v) => v['option'])).toEqual([
      'yes',
      'no',
      'yes',
      'not voting',
    ]);
  });

  it('holds back a roll call when stated and listed tallies diverge and skips unofficial hosts', () => {
    const mismatchPdf = [
      'First Regular Session\t133rd LEGISLATURE\tROLL CALL NO. 15',
      'MAINE HOUSE OF REPRESENTATIVES',
      'LD 205\tSYNTHETIC MEASURE',
      'DATE: 12/11/2026',
      'MOTION: Passage\tVOTES REQUIRED: 75',
      'YES: 3\tNO: 1\tNV: 0\tEXC DAY: 0\tEXC VOTE: 0\tRES: 0\tVACANT: 0\tMOTION: PREVAILS',
      'Y\tAlden, C.\tN\tBramwell, D.',
    ].join('\n');

    const res = parseRollCalls(
      [
        {
          url: 'https://example.invalid/house/Repository/Documents/133/RollCalls/001.pdf',
          body: mismatchPdf,
        },
        {
          url: 'https://legislature.maine.gov/house/Repository/Documents/133/RollCalls/015.001.133R1.pdf',
          body: mismatchPdf,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
