import { describe, expect, it } from 'vitest';
import {
  akActionsByDateUrl,
  akBillDetailUrl,
  parseAkBillIdentifiers,
  parseAkRollCallJournalLinks,
  parseRollCalls,
} from './ak-journals.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [{ id: 'sess-ak-34', identifier: '34', start: '2025-01-21', end: '2026-05-20' }];

const ROSTER = syntheticRoster('ak', {
  'ak-house': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell', familyName: 'Bramwell' },
    { id: '3', name: 'Hannah Corwin', familyName: 'Corwin' },
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
  ],
  'ak-senate': [
    { id: '5', name: 'Nora Ellery', familyName: 'Ellery' },
    { id: '6', name: 'Owen Fairfax', familyName: 'Fairfax' },
  ],
});

describe('Alaska BASIS journal roll-call parser (ak-journals)', () => {
  it('extracts bill identifiers and roll-call journal page links', () => {
    expect(akActionsByDateUrl('34')).toBe('https://www.akleg.gov/basis/Bill/ActionsByDate/34');
    expect(akBillDetailUrl('34', 'HB 69')).toBe(
      'https://www.akleg.gov/basis/Bill/Detail/34?Root=HB69',
    );

    const listHtml = `<html><body>
      <a href="/basis/Bill/Detail/34?Root=HB69">HB 69</a>
      <a href="/basis/Bill/Detail/34?Root=SB12">SB 12</a>
    </body></html>`;
    expect(parseAkBillIdentifiers(listHtml)).toEqual(['HB 69', 'SB 12']);

    const billHtml = `<html><body><table>
      <tr><td>2/19/2025</td><td><a href="/basis/Journal/Pages/34?Chamber=H&amp;Bill=HB%20%2069&amp;Page=00214#0214">214</a></td><td>(H) PASSED Y21 N18 E1</td></tr>
      <tr><td>2/18/2025</td><td><a href="/basis/Journal/Pages/34?Chamber=H&amp;Bill=HB%20%2069&amp;Page=00200#0200">200</a></td><td>(H) REFERRED TO FIN</td></tr>
    </table></body></html>`;
    expect(
      parseAkRollCallJournalLinks(
        billHtml,
        'https://www.akleg.gov/basis/Bill/Detail/34?Root=HB69',
        '2025-02-01',
      ),
    ).toEqual([
      {
        url: 'https://www.akleg.gov/basis/Journal/Pages/34?Chamber=H&Bill=HB%20%2069&Page=00214',
        chamber: 'H',
        date: '2025-02-19',
        billIdentifier: 'HB 69',
      },
    ]);
  });

  it('parses House and Senate journal roll calls and verifies tallies', () => {
    const houseHtml = `<html><body><pre>
2025-02-19                     House Journal                      Page 214
HB 69
Final Passage of Synthetic Education Act

YEAS:  2   NAYS:  1   EXCUSED:  1   ABSENT:  0

Yeas:  Alden, Bramwell

Nays:  Corwin

Excused:  Davenport

And so, HB 69 passed the House.
    </pre></body></html>`;

    const senateHtml = `<html><body><pre>
2025-03-04                    Senate Journal                      Page 410
SB 12
Passage on Third Reading

YEAS:  1   NAYS:  1   EXCUSED:  0   ABSENT:  0

Yeas:  Ellery
Nays:  Fairfax

The bill failed to pass.
    </pre></body></html>`;

    const res = parseRollCalls(
      [
        {
          url: 'https://www.akleg.gov/basis/Journal/Pages/34?Chamber=H&Bill=HB69&Page=00214',
          body: houseHtml,
        },
        {
          url: 'https://www.akleg.gov/basis/Journal/Pages/34?Chamber=S&Bill=SB12&Page=00410',
          body: senateHtml,
        },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      start_date: '2025-02-19',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      start_date: '2025-03-04',
      result: 'fail',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(6);
  });

  it('holds back mismatched tallies and skips non-official hosts', () => {
    const badHtml = `<html><body><pre>
2025-02-20                     House Journal                      Page 220
HB 70
Passage

YEAS:  3   NAYS:  0   EXCUSED:  0   ABSENT:  0
Yeas:  Alden
    </pre></body></html>`;

    const res = parseRollCalls(
      [
        { url: 'https://example.invalid/basis/Journal/Pages/34?Chamber=H&Page=1', body: badHtml },
        {
          url: 'https://www.akleg.gov/basis/Journal/Pages/34?Chamber=H&Bill=HB70&Page=00220',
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
