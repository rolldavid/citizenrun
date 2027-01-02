import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  MS_VOTES_HOST,
  MS_VOTES_PARSER_ID,
  msAllMeasuresUrl,
  msSessionFolder,
  parseMsAllMeasures,
  parseMsHistoryVotes,
  parseRollCalls,
} from './ms-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const ALL_MEASURES_XML = `<?xml version="1.0" encoding="ISO-8859-1"?>
<LASTACTION>
  <MSRGROUP>
    <MEASURE>HB 10</MEASURE>
    <ACTION>01/14 Passed</ACTION>
    <ACTIONLINK>../history/HB/HB0010.xml</ACTIONLINK>
  </MSRGROUP>
  <MSRGROUP>
    <MEASURE>HB 11</MEASURE>
    <ACTION>01/05 Referred</ACTION>
    <ACTIONLINK>../history/HB/HB0011.xml</ACTIONLINK>
  </MSRGROUP>
</LASTACTION>`;

const HISTORY_XML = `<?xml version="1.0" encoding="ISO-8859-1"?>
<HISTORY>
  <YEAR>2027</YEAR>
  <MEASURE><SHORT_MSRID>HB 10</SHORT_MSRID></MEASURE>
  <ACTION>
    <ACT_NUMBER>1</ACT_NUMBER>
    <ACT_DESC>01/14 (H) Passed As Amended</ACT_DESC>
    <ACT_VOTE>../../../../2027/pdf/votes/house/0010001.pdf</ACT_VOTE>
  </ACTION>
  <ACTION>
    <ACT_NUMBER>2</ACT_NUMBER>
    <ACT_DESC>01/16 (S) Passed</ACT_DESC>
    <ACT_VOTE>../../../../2027/pdf/votes/senate/0020005.pdf</ACT_VOTE>
  </ACTION>
</HISTORY>`;

const HOUSE_PDF_LINES = [
  'Mississippi House of Representatives',
  '2027 Regular Session',
  'H. B. No. 10 passed by the following vote:',
  'Yeas--Rivers, Mercer (110th), Butler-',
  'Washington. Total--3.',
  'Nays--Hale. Total--1.',
  'Absent or those not voting--Quinn. Total--1.',
  'DISCLAIMER',
  'All information provided on the Mississippi Legislative Website',
].join('\n');

const SENATE_PDF_LINES = [
  'Mississippi State Senate',
  '2027 Regular Session',
  'YEAS AND NAYS On H. B. No. 10. It passed by the following vote:',
  'Yeas--Stone, Vance. Total--2.',
  'Nays--None.',
  'Absent and those not voting----None.',
  'Voting Present--Brooks. Total--1.',
].join('\n');

const HISTORY_URL = `https://${MS_VOTES_HOST}/2027/pdf/history/HB/HB0010.xml`;
const HOUSE_PDF_URL = `https://${MS_VOTES_HOST}/2027/pdf/votes/house/0010001.pdf`;
const SENATE_PDF_URL = `https://${MS_VOTES_HOST}/2027/pdf/votes/senate/0020005.pdf`;

function msCtx() {
  const roster = syntheticRoster('ms', {
    'ms-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', district: '10' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '110' },
      {
        id: 'h3',
        name: 'Jordan Butler-Washington',
        familyName: 'Butler-Washington',
        district: '22',
      },
      { id: 'h4', name: 'Taylor Hale', familyName: 'Hale', district: '33' },
      { id: 'h5', name: 'Avery Quinn', familyName: 'Quinn', district: '44' },
    ],
    'ms-senate': [
      { id: 's1', name: 'Riley Stone', familyName: 'Stone', district: '1' },
      { id: 's2', name: 'Devon Vance', familyName: 'Vance', district: '2' },
      { id: 's3', name: 'Parker Brooks', familyName: 'Brooks', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-05', end: '2027-04-04' }],
    bills: new Map([['sess-2027|HB 10', 'ocd-bill/ms-hb-10']]),
  });
}

describe('ms-votes native parser', () => {
  it('derives session folders and filters XML measure and history vote links', () => {
    expect(msSessionFolder('2027')).toBe('2027');
    expect(msSessionFolder('20261E')).toBe('20261E');
    expect(msSessionFolder('bad-session')).toBeNull();

    const measures = parseMsAllMeasures(
      ALL_MEASURES_XML,
      msAllMeasuresUrl('2027'),
      2027,
      '2027-01-10',
    );
    expect(measures).toEqual([
      { billIdentifier: 'HB 10', historyUrl: HISTORY_URL, actionDate: '2027-01-14' },
    ]);

    const votes = parseMsHistoryVotes(HISTORY_XML, HISTORY_URL, '2027-01-15');
    expect(votes).toEqual([
      {
        votePdfUrl: SENATE_PDF_URL,
        date: '2027-01-16',
        chamber: 'senate',
        actionText: 'Passed',
        billIdentifier: 'HB 10',
      },
    ]);
  });

  it('parses House and Senate vote PDFs, joins wrapped hyphenated names, and verifies tallies', () => {
    const res = parseRollCalls(
      [
        { url: HISTORY_URL, body: HISTORY_XML },
        { url: HOUSE_PDF_URL, body: HOUSE_PDF_LINES },
        { url: SENATE_PDF_URL, body: SENATE_PDF_LINES },
      ],
      msCtx(),
    );
    expect(MS_VOTES_PARSER_ID).toBe('ms-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_personvote).toHaveLength(8);
    expect(
      res.rows.opencivicdata_personvote.find(
        (v) => v.voter_id === 'ocd-person/00000000-0000-4000-8000-000000000003',
      )?.option,
    ).toBe('yes');
    expect(
      res.rows.opencivicdata_personvote.find(
        (v) => v.voter_id === 'ocd-person/00000000-0000-4000-8000-000000000008',
      )?.option,
    ).toBe('other');
  });

  it('reports stated vs listed tally mismatches and rejects unofficial hosts', () => {
    const badPdf = HOUSE_PDF_LINES.replace('Total--3.', 'Total--4.');
    const res = parseRollCalls(
      [
        {
          url: 'https://mirror.example.com/2027/pdf/votes/house/0010001.pdf',
          body: HOUSE_PDF_LINES,
        },
        { url: HISTORY_URL, body: HISTORY_XML },
        { url: HOUSE_PDF_URL, body: badPdf },
      ],
      msCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError on PDFs missing chamber header or Total markers', () => {
    expect(() =>
      parseRollCalls(
        [
          { url: HISTORY_URL, body: HISTORY_XML },
          { url: HOUSE_PDF_URL, body: 'Random text with no chamber header' },
        ],
        msCtx(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
