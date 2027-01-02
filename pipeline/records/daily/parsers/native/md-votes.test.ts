import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  MD_INDEX_TABLE_URL,
  MD_VOTES_HOST,
  MD_VOTES_PARSER_ID,
  mdIndexTableBody,
  mdYearSessionCode,
  parseMdProceedingsLinks,
  parseMdVotePdfLinks,
  parseRollCalls,
} from './md-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const INDEX_TABLE_HTML = `<html><body>
  <table id="proceedindex"><tbody>
    <tr><td>January 14, 2027</td><td>January 14, 2027</td><td><a href="/mgawebsite/FloorActions/Media/house-1-?year=2027rs">1</a></td></tr>
    <tr><td>January 18, 2027</td><td>January 18, 2027</td><td><a href="/mgawebsite/FloorActions/Media/house-2-?year=2027rs">2</a></td></tr>
  </tbody></table>
</body></html>`;

const PROC_HTML = `<html><body>
  <a href="/2027RS/votes/house/0010.pdf">Vote 10</a>
  <a href="/2027RS/votes/house/0010.pdf">Duplicate</a>
  <a href="/pubs/help.pdf">Help</a>
</body></html>`;

const HOUSE_PDF = [
  'SEQ NO. 10\tCalendar Date: Jan 18, 2027 10:10 (AM)',
  'Presiding: Speaker\tLegislative Date: Jan 18, 2027',
  'Maryland House of Delegates',
  '2027 Regular Session',
  'HB 7',
  'Delegate Rivers\t(HLT)',
  'Synthetic Health Act',
  'On Third Reading',
  '2 Yeas\t1 Nays\t1 Not Voting\t0 Excused\t1 Absent',
  'Voting Yea - 2',
  'Rivers\tMercer*',
  'Voting Nay - 1',
  'Hale',
  'Not Voting - 1',
  'Quinn',
  'Excused from Voting - 0',
  'Excused (Absent) - 1',
  'Wells',
  '* Indicates Vote Change',
].join('\n');

const SENATE_PDF = [
  'SEQ NO. 5\tCalendar Date: Jan 20, 2027 11:00 (AM)',
  'Presiding: Mr. President\tLegislative Date: Jan 20, 2027',
  'Senate of Maryland',
  '2027 Regular Session',
  'HB 7',
  'On Third Reading',
  '2 Yeas\t1 Nays\t0 Not Voting\t0 Excused\t0 Absent',
  'Voting Yea - 2',
  'Stone\tVance',
  'Voting Nay - 1',
  'Brooks',
  'Not Voting - 0',
  'Excused from Voting - 0',
  'Excused (Absent) - 0',
].join('\n');

const HOUSE_PDF_URL = `https://${MD_VOTES_HOST}/2027RS/votes/house/0010.pdf`;
const SENATE_PDF_URL = `https://${MD_VOTES_HOST}/2027RS/votes/senate/0005.pdf`;

function mdCtx() {
  const roster = syntheticRoster('md', {
    'md-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', district: '1' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '2' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', district: '3' },
      { id: 'h4', name: 'Avery Quinn', familyName: 'Quinn', district: '4' },
      { id: 'h5', name: 'Parker Wells', familyName: 'Wells', district: '5' },
    ],
    'md-senate': [
      { id: 's1', name: 'Riley Stone', familyName: 'Stone', district: '1' },
      { id: 's2', name: 'Devon Vance', familyName: 'Vance', district: '2' },
      { id: 's3', name: 'Rowan Brooks', familyName: 'Brooks', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-13', end: '2027-04-12' }],
    bills: new Map([['sess-2027|HB 7', 'ocd-bill/md-hb-7']]),
  });
}

describe('md-votes native parser', () => {
  it('derives session codes and parses proceedings and PDF links', () => {
    expect(mdYearSessionCode('2027')).toBe('2027rs');
    expect(mdYearSessionCode('2026s1')).toBe('2026s1');
    expect(mdIndexTableBody('2027rs', 'House')).toBe('ys=2027rs&chamber=House');

    const procs = parseMdProceedingsLinks(INDEX_TABLE_HTML, MD_INDEX_TABLE_URL, '2027-01-15');
    expect(procs).toEqual([
      {
        url: `https://${MD_VOTES_HOST}/mgawebsite/FloorActions/Media/house-2-?year=2027rs`,
        date: '2027-01-18',
      },
    ]);
    expect(parseMdVotePdfLinks(PROC_HTML, procs[0]?.url ?? MD_INDEX_TABLE_URL)).toEqual([
      HOUSE_PDF_URL,
    ]);
  });

  it('parses House and Senate vote PDFs and verifies stated tallies', () => {
    const res = parseRollCalls(
      [
        { url: HOUSE_PDF_URL, body: HOUSE_PDF },
        { url: SENATE_PDF_URL, body: SENATE_PDF },
      ],
      mdCtx(),
    );
    expect(MD_VOTES_PARSER_ID).toBe('md-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_personvote).toHaveLength(8);
  });

  it('flags tally mismatches and skips unofficial hosts', () => {
    const bad = HOUSE_PDF.replace('2 Yeas', '4 Yeas');
    const res = parseRollCalls(
      [
        { url: 'https://mirror.example.com/2027RS/votes/house/0010.pdf', body: HOUSE_PDF },
        { url: HOUSE_PDF_URL, body: bad },
      ],
      mdCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError when chamber header or tally line is missing', () => {
    expect(() => parseRollCalls([{ url: HOUSE_PDF_URL, body: 'Unrelated PDF' }], mdCtx())).toThrow(
      OwnSiteFormatError,
    );
  });
});
