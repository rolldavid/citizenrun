import { describe, expect, it } from 'vitest';
import { miJournalHtmUrl, parseMiJournalLinks, parseRollCalls } from './mi-journals.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [
  { id: 'sess-mi-2025', identifier: '2025-2026', start: '2025-01-08', end: '2026-12-31' },
];

const ROSTER = syntheticRoster('mi', {
  'mi-house': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell', familyName: 'Bramwell' },
    { id: '3', name: 'Hannah Corwin', familyName: 'Corwin' },
  ],
  'mi-senate': [
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
    { id: '5', name: 'Nora Ellery', familyName: 'Ellery' },
    { id: '6', name: 'Owen Fairfax', familyName: 'Fairfax' },
  ],
});

describe('Michigan daily journals parser (mi-journals)', () => {
  it('converts objectName journal references into robots-allowed static HTM URLs', () => {
    const html = `<html><body>
      <a href="/Home/GetObject?objectName=2026-HJ-12-17-090">House Journal 90</a>
      <a href="/Home/GetObject?objectName=2026-SJ-12-17-089">Senate Journal 89</a>
      <a href="/Home/GetObject?objectName=2025-HJ-01-08-001">Older Journal</a>
    </body></html>`;
    const links = parseMiJournalLinks(html, '2026-01-01');
    expect(links).toEqual([
      {
        url: 'https://legislature.mi.gov/documents/2025-2026/Journal/House/htm/2026-HJ-12-17-090.htm',
        chamber: 'House',
        date: '2026-12-17',
        journalNumber: '090',
        sessionFolder: '2025-2026',
      },
      {
        url: 'https://legislature.mi.gov/documents/2025-2026/Journal/Senate/htm/2026-SJ-12-17-089.htm',
        chamber: 'Senate',
        date: '2026-12-17',
        journalNumber: '089',
        sessionFolder: '2025-2026',
      },
    ]);
    expect(miJournalHtmUrl('2027-HJ-01-14-002')).toBe(
      'https://legislature.mi.gov/documents/2027-2028/Journal/House/htm/2027-HJ-01-14-002.htm',
    );
  });

  it('parses House and Senate journal roll calls and verifies tallies', () => {
    const houseHtml = `<html><body>
      <p>House Bill No. 4120, entitled A bill for synthetic drainage standards.</p>
      <p>The question being on the passage of the bill,</p>
      <p>The bill was passed, a majority of the members serving voting therefor, by yeas and nays, as follows:</p>
      <table>
        <tr><td>Roll Call No. 440</td><td>Yeas—2</td></tr>
        <tr><td>Alden</td><td>Bramwell</td></tr>
        <tr><td>Nays—1</td></tr>
        <tr><td>Corwin</td></tr>
      </table>
      <p>In The Chair: Alden</p>
    </body></html>`;

    const senateHtml = `<html><body>
      <p>Senate Bill No. 510, entitled A bill for synthetic transit safety.</p>
      <p>The question being on the passage of the bill,</p>
      <p>The bill was not passed, a majority of the members serving not voting therefor, as follows:</p>
      <p>Roll Call No. 314    Yeas\uFFFD1</p>
      <p>Davenport</p>
      <p>Nays\uFFFD2</p>
      <p>Ellery    Fairfax</p>
      <p>The Senate returned to orders of the day.</p>
    </body></html>`;

    const res = parseRollCalls(
      [
        {
          url: 'https://legislature.mi.gov/documents/2025-2026/Journal/House/htm/2026-HJ-12-17-090.htm',
          body: houseHtml,
        },
        {
          url: 'https://legislature.mi.gov/documents/2025-2026/Journal/Senate/htm/2026-SJ-12-17-089.htm',
          body: senateHtml,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      start_date: '2026-12-17',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      start_date: '2026-12-17',
      result: 'fail',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(6);
  });

  it('skips unofficial hosts and holds back tally mismatches', () => {
    const badHtml = `<html><body>
      <p>House Bill No. 4121. The question being on passage, the bill was passed:</p>
      <p>Roll Call No. 441  Yeas—5</p>
      <p>Alden</p>
      <p>Nays—0</p>
    </body></html>`;
    const res = parseRollCalls(
      [
        {
          url: 'https://example.invalid/2026-HJ-12-17-090.htm',
          body: badHtml,
        },
        {
          url: 'https://legislature.mi.gov/documents/2025-2026/Journal/House/htm/2026-HJ-12-17-090.htm',
          body: badHtml,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
