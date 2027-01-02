import { describe, expect, it } from 'vitest';
import {
  laBillInfoUrl,
  laSessionCode,
  parseLaBillVotesTabUrl,
  parseLaVotePdfLinks,
  parseRollCalls,
} from './la-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [
  { id: 'sess-la-2026', identifier: '2026', start: '2026-03-09', end: '2026-06-01' },
];

const ROSTER = syntheticRoster('la', {
  'la-house': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell', familyName: 'Bramwell' },
    { id: '3', name: 'Hannah Corwin', familyName: 'Corwin' },
  ],
  'la-senate': [
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
    { id: '5', name: 'Nora Ellery', familyName: 'Ellery' },
  ],
});

describe('Louisiana roll-call PDF parser (la-votes)', () => {
  it('builds official URLs and parses BillInfo votes tab & PDF links', () => {
    expect(laSessionCode('2026')).toBe('26RS');
    expect(laSessionCode('2025s1')).toBe('25ES1');
    expect(laBillInfoUrl('26RS', 'HB 1')).toBe(
      'https://legis.la.gov/legis/BillInfo.aspx?s=26RS&b=HB1&sbi=y',
    );

    const billHtml = `<html><body><a href="BillDocs.aspx?i=249908&amp;t=votes">Votes</a></body></html>`;
    expect(
      parseLaBillVotesTabUrl(billHtml, 'https://legis.la.gov/legis/BillInfo.aspx?s=26RS&b=HB1'),
    ).toBe('https://legis.la.gov/legis/BillDocs.aspx?i=249908&t=votes');

    const docsHtml = `<html><body>
      <a href="ViewDocument.aspx?d=1478997">House Vote on HB 1, FINAL PASSAGE (#564)</a>
      <a href="ViewDocument.aspx?d=1477014">Senate Vote on HB 1, FINAL PASSAGE (#1381)</a>
      <a href="https://example.invalid/legis/ViewDocument.aspx?d=999">Off-host</a>
    </body></html>`;
    expect(
      parseLaVotePdfLinks(docsHtml, 'https://legis.la.gov/legis/BillDocs.aspx?i=249908&t=votes'),
    ).toEqual([
      {
        url: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1478997',
        chamber: 'house',
        label: 'House Vote on HB 1, FINAL PASSAGE (#564)',
      },
      {
        url: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1477014',
        chamber: 'senate',
        label: 'Senate Vote on HB 1, FINAL PASSAGE (#1381)',
      },
    ]);
  });

  it('parses House and Senate vote PDFs and verifies stated vs listed tallies', () => {
    const housePdf = [
      '2026 Regular Session',
      'Sequence: 564\tREGULAR ORDER\tDate: 5/29/2026',
      'HB 1 BY ALDEN\tTime: 4:16:29 PM',
      'FINAL PASSAGE',
      'ROLL CALL',
      'The roll was called with the following result:',
      'YEAS',
      'Alden\tBramwell',
      'Total -- 2',
      'NAYS',
      'Total -- 0',
      'ABSENT',
      'Corwin',
      'Total -- 1',
    ].join('\n');

    const senatePdf = [
      '2026 Regular Session',
      'Sequence: 1381\tSPECIAL ORDER\tDate: 5/26/2026',
      'HB 1 BY ALDEN\tTime: 5:57:34 PM',
      'FINAL PASSAGE',
      'ROLL CALL',
      'The roll was called with the following result:',
      'YEAS',
      'Davenport',
      'Total -- 1',
      'NAYS',
      'Ellery',
      'Total -- 1',
      'ABSENT',
      'Total -- 0',
    ].join('\n');

    const res = parseRollCalls(
      [
        { url: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1478997#house', body: housePdf },
        { url: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1477014#senate', body: senatePdf },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      start_date: '2026-05-29',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      start_date: '2026-05-26',
      result: 'fail',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(5);
  });

  it('holds back mismatched totals and skips non-official hosts', () => {
    const mismatchPdf = [
      '2026 Regular Session',
      'Sequence: 565\tREGULAR ORDER\tDate: 5/30/2026',
      'HB 2 BY ALDEN',
      'FINAL PASSAGE',
      'ROLL CALL',
      'YEAS',
      'Alden',
      'Total -- 3',
      'NAYS',
      'Total -- 0',
    ].join('\n');

    const res = parseRollCalls(
      [
        { url: 'https://example.invalid/legis/ViewDocument.aspx?d=1#house', body: mismatchPdf },
        { url: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1478998#house', body: mismatchPdf },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
